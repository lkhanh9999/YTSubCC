import { translateBatch } from '../core/translator';
import type {
  BackgroundRequest,
  BackgroundResponse,
  CachedVideoSubtitles,
  DubEngine,
  TranslatedCue,
} from '../core/types';

const CACHE_PREFIX = 'visub_cache_';
const MAX_CACHED_VIDEOS = 25;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function fetchGoogleTtsAudio(text: string): Promise<{ audioBase64: string; mimeType: string }> {
  const url =
    'https://translate.google.com/translate_tts' +
    `?ie=UTF-8&client=tw-ob&tl=vi&q=${encodeURIComponent(text)}`;

  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Google TTS HTTP ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new Error('Google TTS trả về audio rỗng');
  }
  return {
    audioBase64: arrayBufferToBase64(buf),
    mimeType: 'audio/mpeg',
  };
}

async function fetchOpenAiTtsAudio(
  text: string,
  apiKey: string,
  voice: string,
): Promise<{ audioBase64: string; mimeType: string }> {
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: 'tts-1',
      voice: voice.trim() || 'nova',
      input: text,
      response_format: 'mp3',
    }),
  });

  if (!res.ok) {
    throw new Error(`OpenAI TTS HTTP ${res.status}`);
  }

  const buf = await res.arrayBuffer();
  return {
    audioBase64: arrayBufferToBase64(buf),
    mimeType: 'audio/mpeg',
  };
}

async function synthesizeTts(
  text: string,
  engine: DubEngine,
  apiKey: string,
  voice: string,
): Promise<{ audioBase64: string; mimeType: string }> {
  if (engine === 'openai-tts' && apiKey.trim()) {
    try {
      return await fetchOpenAiTtsAudio(text, apiKey, voice);
    } catch {
      return fetchGoogleTtsAudio(text);
    }
  }
  return fetchGoogleTtsAudio(text);
}

async function getCachedVideo(videoId: string): Promise<TranslatedCue[] | null> {
  const key = `${CACHE_PREFIX}${videoId}`;
  const stored = await chrome.storage.local.get(key);
  const entry = stored[key] as CachedVideoSubtitles | undefined;
  if (!entry || !Array.isArray(entry.cues) || entry.cues.length === 0) {
    return null;
  }
  return entry.cues;
}

async function setCachedVideo(videoId: string, cues: TranslatedCue[]): Promise<void> {
  const key = `${CACHE_PREFIX}${videoId}`;
  const entry: CachedVideoSubtitles = {
    videoId,
    updatedAt: Date.now(),
    cues,
  };
  await chrome.storage.local.set({ [key]: entry });

  const all = await chrome.storage.local.get(null);
  const cacheEntries: Array<{ key: string; updatedAt: number }> = [];

  for (const [k, v] of Object.entries(all)) {
    if (k.startsWith(CACHE_PREFIX) && v && typeof v === 'object' && 'updatedAt' in v) {
      cacheEntries.push({
        key: k,
        updatedAt: Number((v as CachedVideoSubtitles).updatedAt) || 0,
      });
    }
  }

  if (cacheEntries.length > MAX_CACHED_VIDEOS) {
    cacheEntries.sort((a, b) => a.updatedAt - b.updatedAt);
    const toRemove = cacheEntries.slice(0, cacheEntries.length - MAX_CACHED_VIDEOS).map((e) => e.key);
    await chrome.storage.local.remove(toRemove);
  }
}

async function clearVideoCache(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(CACHE_PREFIX));
  if (keys.length > 0) {
    await chrome.storage.local.remove(keys);
  }
}

async function handleMessage(msg: BackgroundRequest): Promise<BackgroundResponse> {
  switch (msg.type) {
    case 'TRANSLATE_BATCH': {
      const result = await translateBatch(
        msg.texts,
        msg.settings.provider,
        msg.settings.apiKey,
        msg.settings.model,
      );
      return {
        ok: true,
        translations: result.translations,
        usedFallback: result.usedFallback,
        warning: result.warning,
      };
    }
    case 'SYNTHESIZE_TTS': {
      const audio = await synthesizeTts(msg.text, msg.engine, msg.apiKey, msg.voice);
      return {
        ok: true,
        audioBase64: audio.audioBase64,
        mimeType: audio.mimeType,
      };
    }
    case 'GET_CACHED_VIDEO': {
      const cues = await getCachedVideo(msg.videoId);
      return { ok: true, cues };
    }
    case 'SET_CACHED_VIDEO': {
      await setCachedVideo(msg.videoId, msg.cues);
      return { ok: true };
    }
    case 'CLEAR_CACHE': {
      await clearVideoCache();
      return { ok: true };
    }
  }
}

chrome.runtime.onMessage.addListener(
  (message: BackgroundRequest, _sender, sendResponse: (res: BackgroundResponse) => void) => {
    handleMessage(message)
      .then((res) => sendResponse(res))
      .catch((err: unknown) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Lỗi không xác định ở background',
        });
      });
    return true;
  },
);
