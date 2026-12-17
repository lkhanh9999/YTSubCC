import { translateBatch } from '../core/translator';
import type {
  BackgroundRequest,
  BackgroundResponse,
  CachedVideoSubtitles,
  TranslatedCue,
} from '../core/types';

const CACHE_PREFIX = 'visub_cache_';
const MAX_CACHED_VIDEOS = 25;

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

  // Dọn dẹp cache cũ theo LRU để không đầy storage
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
