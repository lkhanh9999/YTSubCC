export interface VoiceDescriptor {
  lang: string;
  name: string;
  localService?: boolean;
}

/**
 * Loại bỏ các ký hiệu không phải lời nói như [Music], (music), ♪, Âm nhạc, >>, <<
 * trước khi đưa vào bộ đọc lồng tiếng.
 */
export function sanitizeTextForDubbing(viText: string, enText?: string): string {
  if (!viText.trim()) return '';

  if (enText) {
    const enStripped = enText.replace(
      /(\[\s*music\s*\]|\(\s*music\s*\)|[♪♫]|>{2,}|<{2,}|^[><]+(?=\s|$))/gi,
      '',
    );
    if (!/[\p{L}\p{N}]/u.test(enStripped)) {
      return '';
    }
  }

  const cleaned = viText
    .replace(
      /(\[\s*(?:music|âm\s*nhạc|nhạc|tiếng\s*nhạc)\s*\]|\(\s*(?:music|âm\s*nhạc|nhạc|tiếng\s*nhạc)\s*\)|[♪♫]|>{2,}|<{2,}|^[><]+(?=\s|$))/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const bare = cleaned
    .replace(/^[\s.,:;!?[\]()'"-]+|[\s.,:;!?[\]()'"-]+$/g, '')
    .toLowerCase();

  if (bare === 'âm nhạc' || bare === 'nhạc' || bare === 'tiếng nhạc' || bare === 'music') {
    return '';
  }

  return cleaned;
}

/**
 * Tách câu Tiếng Việt dài thành các đoạn <= maxLen ký tự tại dấu câu/khoảng trắng
 * để tương thích giới hạn 200 ký tự của Google Translate TTS.
 */
export function splitTextForTts(text: string, maxLen = 180): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  let remaining = cleaned;

  while (remaining.length > maxLen) {
    const windowSlice = remaining.slice(0, maxLen);
    let splitAt = -1;

    for (const sep of ['. ', '! ', '? ', '; ', ', ', ' ']) {
      const idx = windowSlice.lastIndexOf(sep);
      if (idx > Math.floor(maxLen * 0.35)) {
        splitAt = idx + (sep === ' ' ? 0 : 1);
        break;
      }
    }

    if (splitAt <= 0) {
      splitAt = maxLen;
    }

    const piece = remaining.slice(0, splitAt).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

/**
 * Điều chỉnh nhẹ tốc độ đọc để câu Tiếng Việt khớp với khoảng thời gian cue
 * mà không bị quá nhanh hoặc quá chói tai.
 */
export function computeAdaptiveRate(
  baseRate: number,
  text: string,
  durationMs: number,
): number {
  const safeBase = Math.max(0.75, Math.min(1.8, baseRate));
  const charCount = text.trim().length;
  if (charCount === 0 || durationMs <= 0) return safeBase;

  // Trung bình tiếng Việt đọc rõ ràng khoảng ~14.5 ký tự/giây ở tốc độ 1.0x
  const estimatedMsAt1x = (charCount / 14.5) * 1000;
  const targetDurationMs = Math.max(900, durationMs - 150);
  const neededRate = estimatedMsAt1x / targetDurationMs;

  const blended = Math.max(safeBase, Math.min(neededRate, safeBase + 0.35));
  return Number(Math.max(0.8, Math.min(1.75, blended)).toFixed(2));
}

/**
 * Chọn giọng Tiếng Việt tốt nhất từ danh sách Web Speech API của trình duyệt.
 */
export function pickBestVietnameseVoice<T extends VoiceDescriptor>(voices: readonly T[]): T | null {
  const viVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('vi'));
  if (viVoices.length === 0) return null;

  const scoreVoice = (v: T): number => {
    const name = v.name.toLowerCase();
    let score = 0;
    if (name.includes('natural') || name.includes('online')) score += 40;
    if (name.includes('google')) score += 30;
    if (name.includes('hoaimy') || name.includes('namminh')) score += 25;
    if (name.includes('microsoft')) score += 15;
    if (v.localService === false) score += 5;
    return score;
  };

  return [...viVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}
