import type { MergedCue, RawCaptionCue } from './types';

interface Json3Segment {
  utf8?: string;
}

interface Json3Event {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Json3Segment[];
}

interface Json3Payload {
  events?: Json3Event[];
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&(amp|lt|gt|quot|apos|nbsp);|&#39;|&#x27;/g, (match) => ENTITY_MAP[match] ?? match)
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

export function normalizeText(text: string): string {
  return decodeHtmlEntities(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseYouTubeJson3(raw: unknown): RawCaptionCue[] {
  if (!raw || typeof raw !== 'object') {
    return [];
  }

  const payload = raw as Json3Payload;
  if (!Array.isArray(payload.events)) {
    return [];
  }

  const temp: RawCaptionCue[] = [];

  for (const ev of payload.events) {
    if (typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) {
      continue;
    }

    const joined = ev.segs.map((s) => s.utf8 ?? '').join('');
    const text = normalizeText(joined);
    if (!text) {
      continue;
    }

    const startMs = Math.max(0, Math.round(ev.tStartMs));
    const durMs = typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0 ? Math.round(ev.dDurationMs) : 3000;

    temp.push({
      startMs,
      endMs: startMs + durMs,
      text,
    });
  }

  return normalizeCueTimings(temp);
}

function parseTimestampToMs(ts: string): number {
  const parts = ts.trim().split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2].replace(',', '.'));
    return Math.round((h * 3600 + m * 60 + s) * 1000);
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1].replace(',', '.'));
    return Math.round((m * 60 + s) * 1000);
  }
  return 0;
}

export function parseYouTubeXmlOrVtt(body: string): RawCaptionCue[] {
  const trimmed = body.trim();
  if (!trimmed) {
    return [];
  }

  const cues: RawCaptionCue[] = [];

  // Định dạng WebVTT
  if (trimmed.startsWith('WEBVTT')) {
    const blocks = trimmed.split(/\r?\n\r?\n+/);
    for (const block of blocks) {
      const lines = block.split(/\r?\n/).map((l) => l.trim());
      const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeLineIdx === -1) continue;

      const [startStr, endStrRaw] = lines[timeLineIdx].split('-->');
      const endStr = endStrRaw.trim().split(/\s+/)[0];
      const startMs = parseTimestampToMs(startStr);
      const endMs = Math.max(startMs + 500, parseTimestampToMs(endStr));
      const text = normalizeText(lines.slice(timeLineIdx + 1).join(' '));
      if (text) {
        cues.push({ startMs, endMs, text });
      }
    }
    return normalizeCueTimings(cues);
  }

  // Định dạng XML <text start="..." dur="...">
  const textTagRegex = /<text\s+[^>]*start="([\d.]+)"(?:[^>]*dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = textTagRegex.exec(trimmed)) !== null) {
    const startMs = Math.round(Number(match[1]) * 1000);
    const durMs = match[2] ? Math.round(Number(match[2]) * 1000) : 3000;
    const text = normalizeText(match[3]);
    if (text) {
      cues.push({ startMs, endMs: startMs + Math.max(400, durMs), text });
    }
  }

  if (cues.length > 0) {
    return normalizeCueTimings(cues);
  }

  // Định dạng srv3 XML <p t="..." d="...">
  const pTagRegex = /<p\s+[^>]*t="(\d+)"(?:[^>]*d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
  while ((match = pTagRegex.exec(trimmed)) !== null) {
    const startMs = Number(match[1]);
    const durMs = match[2] ? Number(match[2]) : 3000;
    const text = normalizeText(match[3]);
    if (text) {
      cues.push({ startMs, endMs: startMs + Math.max(400, durMs), text });
    }
  }

  return normalizeCueTimings(cues);
}

export function parseTimedtextPayload(body: string, fmt?: string): RawCaptionCue[] {
  const trimmed = body.trim();
  if (!trimmed) {
    return [];
  }

  if (fmt === 'json3' || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return parseYouTubeJson3(parsed);
    } catch {
      return [];
    }
  }

  return parseYouTubeXmlOrVtt(trimmed);
}

function normalizeCueTimings(cues: RawCaptionCue[]): RawCaptionCue[] {
  if (cues.length === 0) return [];

  const sorted = [...cues].sort((a, b) => a.startMs - b.startMs);
  const result: RawCaptionCue[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const curr = { ...sorted[i] };
    // Loại bỏ cue trùng lặp y hệt ngay kề nhau (thường gặp ở ASR cuộn dòng)
    const prev = result[result.length - 1];
    if (prev && prev.text === curr.text && curr.startMs - prev.startMs < 1500) {
      prev.endMs = Math.max(prev.endMs, curr.endMs);
      continue;
    }

    if (prev && prev.endMs > curr.startMs) {
      prev.endMs = Math.max(prev.startMs + 250, curr.startMs);
    }

    result.push(curr);
  }

  return result;
}

/**
 * Ghép các mảnh phụ đề ngắn (đặc biệt là phụ đề tự động ASR) thành câu/mệnh đề
 * hoàn chỉnh để dịch Tiếng Việt tự nhiên và chính xác hơn.
 */
export function mergeCaptionCues(rawCues: RawCaptionCue[]): MergedCue[] {
  if (rawCues.length === 0) return [];

  const merged: MergedCue[] = [];
  let bufferText = '';
  let bufferStartMs = rawCues[0].startMs;
  let bufferEndMs = rawCues[0].endMs;

  const flush = () => {
    const cleaned = bufferText.trim();
    if (cleaned) {
      merged.push({
        id: merged.length,
        startMs: bufferStartMs,
        endMs: Math.max(bufferStartMs + 500, bufferEndMs),
        enText: cleaned,
      });
    }
    bufferText = '';
  };

  for (let i = 0; i < rawCues.length; i++) {
    const cue = rawCues[i];
    if (!bufferText) {
      bufferStartMs = cue.startMs;
      bufferEndMs = cue.endMs;
      bufferText = cue.text;
    } else {
      bufferText = `${bufferText} ${cue.text}`;
      bufferEndMs = Math.max(bufferEndMs, cue.endMs);
    }

    const next = rawCues[i + 1];
    const gapToNext = next ? next.startMs - bufferEndMs : Infinity;
    const totalDuration = bufferEndMs - bufferStartMs;
    const endsWithSentence = /[.!?…]["')\]]*$/.test(bufferText);
    const endsWithClause = /[,;:—–-]$/.test(bufferText);

    const shouldFlush =
      !next ||
      endsWithSentence ||
      gapToNext > 700 ||
      bufferText.length >= 95 ||
      (endsWithClause && bufferText.length >= 55) ||
      totalDuration >= 5500;

    if (shouldFlush) {
      if (next && bufferEndMs > next.startMs) {
        bufferEndMs = Math.max(bufferStartMs + 400, next.startMs);
      }
      flush();
    }
  }

  return merged;
}
