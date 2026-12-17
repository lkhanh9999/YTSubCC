import { mergeCaptionCues, parseTimedtextPayload } from '../core/subtitle-parser';
import { findActiveCueIndex, getPrioritizedChunkOffsets } from '../core/subtitle-sync';
import {
  DEFAULT_SETTINGS,
  PAGE_MSG_SOURCE,
  type BackgroundRequest,
  type BackgroundResponse,
  type ExtensionSettings,
  type IsolatedToMainMessage,
  type MainToIsolatedMessage,
  type TimedtextCapturedPayload,
  type TranslatedCue,
} from '../core/types';

const CHUNK_SIZE = 10;

let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let currentVideoId = '';
let generationToken = 0;
let cues: TranslatedCue[] = [];
let lastRenderedKey = '';
let statusMessage = '';
let syncTimerId: number | null = null;
let dragOffsetX = 0;
let hasCustomBottom = false;

let overlayEl: HTMLDivElement | null = null;
let subtitleBoxEl: HTMLDivElement | null = null;
let playerBtnEl: HTMLButtonElement | null = null;
let domCaptionObserver: MutationObserver | null = null;
const liveDomCache = new Map<string, string>();
let lastLiveEn = '';

function sendBgMessage(msg: BackgroundRequest): Promise<BackgroundResponse> {
  return chrome.runtime.sendMessage(msg);
}

function postToMain(msg: IsolatedToMainMessage): void {
  window.postMessage(msg, '*');
}

function extractVideoId(): string {
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get('v');
    if (v) return v;
    const shorts = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
    if (shorts) return shorts[1];
    const live = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]+)/);
    if (live) return live[1];
  } catch {
    // Bỏ qua
  }
  return '';
}

function getPlayerElement(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('#movie_player.html5-video-player') ??
    document.getElementById('movie_player') ??
    document.querySelector<HTMLElement>('.html5-video-player')
  );
}

function getVideoElement(): HTMLVideoElement | null {
  return (
    document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video') ??
    document.querySelector<HTMLVideoElement>('video.html5-main-video')
  );
}

async function loadSettings(): Promise<void> {
  const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  settings = { ...DEFAULT_SETTINGS, ...(stored as Partial<ExtensionSettings>) };
}

function applyStylesAndClasses(): void {
  const player = getPlayerElement();
  if (player) {
    const shouldHideNative = settings.enabled && settings.hideNativeCaptions;
    player.classList.toggle('visub-hide-native-cc', shouldHideNative);
  }

  if (playerBtnEl) {
    playerBtnEl.setAttribute('aria-pressed', String(settings.enabled));
    playerBtnEl.title = settings.enabled
      ? 'Tắt phụ đề Tiếng Việt (ViSub)'
      : 'Bật phụ đề Tiếng Việt (ViSub)';
  }

  if (overlayEl) {
    overlayEl.style.display = settings.enabled ? 'block' : 'none';
    if (!hasCustomBottom) {
      overlayEl.style.bottom = `${settings.bottomOffset}px`;
      overlayEl.classList.add('visub-auto-shift');
    }
  }

  if (subtitleBoxEl) {
    subtitleBoxEl.style.background = `rgba(12, 12, 14, ${settings.bgOpacity})`;
  }

  lastRenderedKey = '';
  renderCurrentSubtitle();
}

function injectPlayerButton(): boolean {
  const existing = document.getElementById('visub-player-toggle-btn') as HTMLButtonElement | null;
  if (existing && existing.isConnected) {
    playerBtnEl = existing;
    return false;
  }

  const player = getPlayerElement();
  if (!player) return false;

  const ccBtn = player.querySelector<HTMLElement>('.ytp-subtitles-button');
  const host =
    ccBtn?.parentElement ??
    player.querySelector<HTMLElement>('.ytp-right-controls-left') ??
    player.querySelector<HTMLElement>('.ytp-right-controls');

  if (!host) return false;

  const btn = document.createElement('button');
  btn.id = 'visub-player-toggle-btn';
  btn.type = 'button';
  btn.className = 'ytp-button visub-player-btn';
  btn.setAttribute('aria-label', 'Phụ đề Tiếng Việt ViSub');
  btn.setAttribute('aria-pressed', String(settings.enabled));

  const badge = document.createElement('span');
  badge.className = 'visub-player-btn-badge';
  badge.textContent = 'VI';
  btn.appendChild(badge);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const nextEnabled = !settings.enabled;
    settings.enabled = nextEnabled;
    void chrome.storage.sync.set({ enabled: nextEnabled });
    applyStylesAndClasses();
  });

  if (ccBtn && ccBtn.parentElement === host) {
    host.insertBefore(btn, ccBtn);
  } else {
    host.prepend(btn);
  }

  playerBtnEl = btn;
  return true;
}

function injectOverlay(): boolean {
  const player = getPlayerElement();
  if (!player) return false;

  const existing = document.getElementById('visub-overlay-container') as HTMLDivElement | null;
  if (existing && existing.isConnected && existing.parentElement === player) {
    overlayEl = existing;
    subtitleBoxEl = document.getElementById('visub-subtitle-box') as HTMLDivElement | null;
    return false;
  }

  existing?.remove();

  const container = document.createElement('div');
  container.id = 'visub-overlay-container';
  container.className = 'visub-auto-shift';

  const box = document.createElement('div');
  box.id = 'visub-subtitle-box';
  container.appendChild(box);

  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let initialOffsetX = 0;
  let initialBottom = settings.bottomOffset;

  container.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    isDragging = true;
    startX = e.clientX;
    startY = e.clientY;
    initialOffsetX = dragOffsetX;
    initialBottom = parseFloat(container.style.bottom || String(settings.bottomOffset));
    e.stopPropagation();
  });

  window.addEventListener('mousemove', (e: MouseEvent) => {
    if (!isDragging || !overlayEl) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    dragOffsetX = initialOffsetX + dx;
    const nextBottom = Math.max(12, Math.round(initialBottom - dy));
    hasCustomBottom = true;
    overlayEl.classList.remove('visub-auto-shift');
    overlayEl.style.bottom = `${nextBottom}px`;
    overlayEl.style.transform = `translateX(calc(-50% + ${dragOffsetX}px))`;
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
  });

  container.addEventListener('dblclick', (e: MouseEvent) => {
    e.stopPropagation();
    dragOffsetX = 0;
    hasCustomBottom = false;
    container.classList.add('visub-auto-shift');
    container.style.bottom = `${settings.bottomOffset}px`;
    container.style.transform = 'translateX(-50%)';
  });

  player.appendChild(container);
  overlayEl = container;
  subtitleBoxEl = box;
  return true;
}

function renderLines(viText: string, enText: string, status?: string): void {
  if (!subtitleBoxEl) return;

  const key = `${viText}||${enText}||${status ?? ''}||${settings.displayMode}||${settings.fontSize}`;
  if (key === lastRenderedKey) return;
  lastRenderedKey = key;

  subtitleBoxEl.replaceChildren();

  if (status) {
    const pill = document.createElement('div');
    pill.className = 'visub-status-pill';
    pill.textContent = status;
    subtitleBoxEl.appendChild(pill);
    return;
  }

  if (!viText && !enText) {
    return;
  }

  if (viText) {
    const viEl = document.createElement('div');
    viEl.className = 'visub-vi-line';
    viEl.style.fontSize = `${settings.fontSize}px`;
    viEl.textContent = viText;
    subtitleBoxEl.appendChild(viEl);
  }

  if (settings.displayMode === 'bilingual' && enText) {
    const enEl = document.createElement('div');
    enEl.className = 'visub-en-line';
    enEl.style.fontSize = `${Math.max(13, Math.round(settings.fontSize * 0.76))}px`;
    enEl.textContent = enText;
    subtitleBoxEl.appendChild(enEl);
  }
}

function renderCurrentSubtitle(): void {
  if (!settings.enabled || !subtitleBoxEl) return;

  if (statusMessage && cues.length === 0) {
    renderLines('', '', statusMessage);
    return;
  }

  const video = getVideoElement();
  if (!video || cues.length === 0) {
    renderLines('', '');
    return;
  }

  const timeMs = Math.round(video.currentTime * 1000);
  const idx = findActiveCueIndex(cues, timeMs);
  if (idx === -1) {
    renderLines('', '');
    return;
  }

  const active = cues[idx];
  const viDisplay = active.viText || (statusMessage ? '...' : '');
  renderLines(viDisplay, active.enText);
}

async function translateAllCuesProgressively(videoId: string, token: number): Promise<void> {
  if (cues.length === 0) return;

  const video = getVideoElement();
  const currentTimeMs = video ? Math.round(video.currentTime * 1000) : 0;
  const activeIdx = Math.max(0, findActiveCueIndex(cues, currentTimeMs));
  const offsets = getPrioritizedChunkOffsets(cues.length, CHUNK_SIZE, activeIdx);

  statusMessage = 'Đang dịch phụ đề sang Tiếng Việt...';
  renderCurrentSubtitle();

  let lastError = '';

  for (const offset of offsets) {
    if (token !== generationToken || videoId !== currentVideoId) {
      return;
    }

    const slice = cues.slice(offset, offset + CHUNK_SIZE);
    const needTranslate = slice.some((c) => !c.viText);
    if (!needTranslate) continue;

    try {
      const response = await sendBgMessage({
        type: 'TRANSLATE_BATCH',
        texts: slice.map((c) => c.enText),
        settings: {
          provider: settings.provider,
          apiKey: settings.apiKey,
          model: settings.model,
        },
      });

      if (token !== generationToken || videoId !== currentVideoId) {
        return;
      }

      if (response.ok && response.translations) {
        for (let i = 0; i < slice.length; i++) {
          const translated = response.translations[i];
          if (translated) {
            cues[offset + i].viText = translated;
          }
        }
        statusMessage = '';
        lastRenderedKey = '';
        renderCurrentSubtitle();
      } else if (!response.ok) {
        lastError = response.error;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Lỗi kết nối dịch';
    }
  }

  statusMessage = lastError && cues.every((c) => !c.viText) ? `Lỗi dịch: ${lastError}` : '';
  if (token === generationToken && videoId === currentVideoId) {
    const completed = cues.every((c) => Boolean(c.viText));
    if (completed) {
      void sendBgMessage({
        type: 'SET_CACHED_VIDEO',
        videoId,
        cues,
      });
    }
  }
}

async function handleCapturedTimedtext(payload: TimedtextCapturedPayload): Promise<void> {
  if (payload.videoId !== currentVideoId) return;
  if (cues.length > 0) return;

  const raw = parseTimedtextPayload(payload.body, payload.fmt);
  if (raw.length === 0) return;

  const merged = mergeCaptionCues(raw);
  cues = merged.map((m) => ({ ...m, viText: '' }));
  lastRenderedKey = '';
  renderCurrentSubtitle();

  await translateAllCuesProgressively(payload.videoId, generationToken);
}

function setupLiveDomFallbackObserver(): void {
  if (domCaptionObserver) {
    domCaptionObserver.disconnect();
    domCaptionObserver = null;
  }

  const player = getPlayerElement();
  if (!player) return;

  domCaptionObserver = new MutationObserver(() => {
    if (!settings.enabled || cues.length > 0) return;

    const segments = player.querySelectorAll<HTMLElement>('.ytp-caption-segment');
    if (segments.length === 0) return;

    const enText = Array.from(segments)
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!enText || enText === lastLiveEn) return;
    lastLiveEn = enText;

    const cached = liveDomCache.get(enText);
    if (cached) {
      renderLines(cached, enText);
      return;
    }

    const token = generationToken;
    void sendBgMessage({
      type: 'TRANSLATE_BATCH',
      texts: [enText],
      settings: {
        provider: settings.provider,
        apiKey: settings.apiKey,
        model: settings.model,
      },
    }).then((res) => {
      if (token !== generationToken || cues.length > 0) return;
      if (res.ok && res.translations?.[0]) {
        const vi = res.translations[0];
        liveDomCache.set(enText, vi);
        if (lastLiveEn === enText) {
          renderLines(vi, enText);
        }
      }
    });
  });

  domCaptionObserver.observe(player, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

function startSyncLoop(): void {
  if (syncTimerId !== null) {
    window.clearInterval(syncTimerId);
  }
  syncTimerId = window.setInterval(() => {
    const btnCreated = injectPlayerButton();
    const overlayCreated = injectOverlay();
    if (btnCreated || overlayCreated) {
      applyStylesAndClasses();
    }
    renderCurrentSubtitle();
  }, 150);
}

async function initForCurrentVideo(): Promise<void> {
  const nextVideoId = extractVideoId();
  if (!nextVideoId) {
    currentVideoId = '';
    cues = [];
    statusMessage = '';
    lastRenderedKey = '';
    renderLines('', '');
    return;
  }

  if (nextVideoId === currentVideoId && cues.length > 0) {
    return;
  }

  currentVideoId = nextVideoId;
  generationToken += 1;
  const token = generationToken;
  cues = [];
  lastLiveEn = '';
  liveDomCache.clear();
  statusMessage = settings.enabled ? 'Đang lấy phụ đề tiếng Anh...' : '';
  lastRenderedKey = '';

  injectPlayerButton();
  injectOverlay();
  applyStylesAndClasses();
  setupLiveDomFallbackObserver();

  try {
    const cacheRes = await sendBgMessage({
      type: 'GET_CACHED_VIDEO',
      videoId: nextVideoId,
    });
    if (token !== generationToken) return;
    if (cacheRes.ok && cacheRes.cues && cacheRes.cues.length > 0) {
      cues = cacheRes.cues;
      statusMessage = '';
      lastRenderedKey = '';
      renderCurrentSubtitle();
      return;
    }
  } catch {
    // Bỏ qua lỗi đọc cache
  }

  postToMain({
    source: PAGE_MSG_SOURCE,
    type: 'REQUEST_TRACK_FETCH',
    payload: { videoId: nextVideoId },
  });

  window.setTimeout(() => {
    if (token === generationToken && cues.length === 0 && statusMessage) {
      statusMessage = '';
      renderCurrentSubtitle();
    }
  }, 6000);
}

window.addEventListener('message', (event: MessageEvent<MainToIsolatedMessage>) => {
  if (event.source !== window || event.data?.source !== PAGE_MSG_SOURCE) {
    return;
  }

  if (event.data.type === 'TIMEDTEXT_CAPTURED') {
    void handleCapturedTimedtext(event.data.payload);
  } else if (event.data.type === 'TRACK_STATUS') {
    const { videoId, hasEnglishTrack } = event.data.payload;
    if (videoId === currentVideoId && !hasEnglishTrack && cues.length === 0) {
      statusMessage = 'Video này không có phụ đề tiếng Anh';
      renderCurrentSubtitle();
      window.setTimeout(() => {
        if (cues.length === 0) {
          statusMessage = '';
          renderCurrentSubtitle();
        }
      }, 3000);
    }
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'sync') return;
  const updated: Partial<ExtensionSettings> = {};
  for (const [k, change] of Object.entries(changes)) {
    (updated as Record<string, unknown>)[k] = change.newValue;
  }
  const providerChanged = 'provider' in updated || 'apiKey' in updated || 'model' in updated;
  settings = { ...settings, ...updated };
  applyStylesAndClasses();

  if (providerChanged && currentVideoId && cues.length > 0) {
    cues = cues.map((c) => ({ ...c, viText: '' }));
    generationToken += 1;
    void translateAllCuesProgressively(currentVideoId, generationToken);
  }
});

async function bootstrap(): Promise<void> {
  await loadSettings();
  startSyncLoop();
  await initForCurrentVideo();

  window.addEventListener('yt-navigate-finish', () => {
    void initForCurrentVideo();
  });

  let lastHref = window.location.href;
  window.setInterval(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      void initForCurrentVideo();
    }
  }, 600);
}

void bootstrap();
