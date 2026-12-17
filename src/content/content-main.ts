import {
  PAGE_MSG_SOURCE,
  type IsolatedToMainMessage,
  type MainToIsolatedMessage,
  type TimedtextCapturedPayload,
} from '../core/types';

interface CaptionTrack {
  baseUrl?: string;
  vssId?: string;
  languageCode?: string;
  kind?: string;
}

interface PlayerResponse {
  videoDetails?: { videoId?: string };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: CaptionTrack[];
    };
  };
}

interface YouTubeMoviePlayer extends HTMLElement {
  getPlayerResponse?: () => PlayerResponse | undefined;
  loadModule?: (name: string) => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  getOption?: (module: string, option: string) => unknown;
}

const capturedByVideoId = new Map<string, TimedtextCapturedPayload>();
const xhrUrls = new WeakMap<XMLHttpRequest, string>();

function postToIsolated(msg: MainToIsolatedMessage): void {
  window.postMessage(msg, '*');
}

function getCurrentVideoIdFromUrl(): string {
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get('v');
    if (v) return v;
    const shortsMatch = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]+)/);
    if (shortsMatch) return shortsMatch[1];
    const liveMatch = url.pathname.match(/^\/live\/([a-zA-Z0-9_-]+)/);
    if (liveMatch) return liveMatch[1];
  } catch {
    // Bỏ qua lỗi URL
  }
  return '';
}

function handleCapturedTimedtext(requestUrl: string, body: string): void {
  if (!body || !requestUrl.includes('/api/timedtext')) return;

  try {
    const parsedUrl = new URL(requestUrl, window.location.origin);
    const lang = parsedUrl.searchParams.get('lang') ?? '';
    const tlang = parsedUrl.searchParams.get('tlang') ?? '';
    const kind = parsedUrl.searchParams.get('kind') ?? '';
    const fmt = parsedUrl.searchParams.get('fmt') ?? '';
    const videoId = parsedUrl.searchParams.get('v') || getCurrentVideoIdFromUrl();

    if (!videoId || tlang || !lang.toLowerCase().startsWith('en')) {
      return;
    }

    const payload: TimedtextCapturedPayload = {
      videoId,
      lang,
      kind,
      fmt,
      body,
      url: parsedUrl.toString(),
    };

    const existing = capturedByVideoId.get(videoId);
    if (!existing || existing.kind === 'asr' || kind !== 'asr') {
      capturedByVideoId.set(videoId, payload);
    }

    postToIsolated({
      source: PAGE_MSG_SOURCE,
      type: 'TIMEDTEXT_CAPTURED',
      payload,
    });
  } catch {
    // Không làm gián đoạn trình phát YouTube
  }
}

function readXhrBodySafely(xhr: XMLHttpRequest): string {
  try {
    if (xhr.responseType === '' || xhr.responseType === 'text') {
      return xhr.responseText ?? '';
    }
    if (xhr.responseType === 'json' && xhr.response) {
      return JSON.stringify(xhr.response);
    }
    if (xhr.responseType === 'arraybuffer' && xhr.response instanceof ArrayBuffer) {
      return new TextDecoder().decode(xhr.response);
    }
  } catch {
    // Bỏ qua
  }
  return '';
}

function installNetworkHooks(): void {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const response = await originalFetch(input, init);
    if (url.includes('/api/timedtext')) {
      try {
        const cloned = response.clone();
        const text = await cloned.text();
        handleCapturedTimedtext(url, text);
      } catch {
        // Bỏ qua lỗi clone
      }
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    asyncFlag?: boolean,
    username?: string | null,
    password?: string | null,
  ): void {
    const urlStr = typeof url === 'string' ? url : url.toString();
    xhrUrls.set(this, urlStr);
    if (asyncFlag === undefined) {
      originalOpen.call(this, method, urlStr, true);
    } else {
      originalOpen.call(this, method, urlStr, asyncFlag, username ?? null, password ?? null);
    }
  };

  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null): void {
    const urlStr = xhrUrls.get(this);
    if (urlStr && urlStr.includes('/api/timedtext')) {
      this.addEventListener('load', () => {
        const text = readXhrBodySafely(this);
        if (text.length > 0) {
          handleCapturedTimedtext(urlStr, text);
        }
      });
    }
    originalSend.call(this, body ?? null);
  };
}

function pickEnglishTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const englishTracks = tracks.filter((t) =>
    (t.languageCode ?? '').toLowerCase().startsWith('en'),
  );
  if (englishTracks.length === 0) return null;

  const manual = englishTracks.find((t) => t.kind !== 'asr');
  return manual ?? englishTracks[0];
}

function triggerYouTubeCaptionLoad(videoId: string, attempt = 0): void {
  if (getCurrentVideoIdFromUrl() !== videoId) return;

  const existing = capturedByVideoId.get(videoId);
  if (existing) {
    postToIsolated({
      source: PAGE_MSG_SOURCE,
      type: 'TIMEDTEXT_CAPTURED',
      payload: existing,
    });
    return;
  }

  const player = document.getElementById('movie_player') as YouTubeMoviePlayer | null;
  const playerResponse = player?.getPlayerResponse?.();

  // Nếu YouTube SPA chưa cập nhật playerResponse sang videoId mới, đợi thử lại
  if (!player || playerResponse?.videoDetails?.videoId !== videoId) {
    if (attempt < 8) {
      window.setTimeout(() => triggerYouTubeCaptionLoad(videoId, attempt + 1), 400);
    }
    return;
  }

  let tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  if (tracks.length === 0) {
    try {
      player.loadModule?.('captions');
      const optTracks = player.getOption?.('captions', 'tracklist');
      if (Array.isArray(optTracks)) {
        tracks = optTracks as CaptionTrack[];
      }
    } catch {
      // Bỏ qua
    }
  }

  const enTrack = pickEnglishTrack(tracks);
  postToIsolated({
    source: PAGE_MSG_SOURCE,
    type: 'TRACK_STATUS',
    payload: {
      videoId,
      hasEnglishTrack: Boolean(enTrack),
      trackLang: enTrack?.languageCode,
    },
  });

  if (!enTrack) return;

  try {
    player.loadModule?.('captions');

    // Bật CC của YouTube nếu đang tắt để trình phát tự sinh pot token & tải timedtext
    const ccBtn = player.querySelector<HTMLButtonElement>('.ytp-subtitles-button');
    if (ccBtn && ccBtn.getAttribute('aria-pressed') !== 'true') {
      ccBtn.click();
    }

    const trackOption: Record<string, string> = {
      languageCode: enTrack.languageCode ?? 'en',
    };
    if (enTrack.vssId) trackOption.vssId = enTrack.vssId;
    if (enTrack.kind) trackOption.kind = enTrack.kind;

    window.setTimeout(() => {
      if (capturedByVideoId.has(videoId) || getCurrentVideoIdFromUrl() !== videoId) return;
      player.setOption?.('captions', 'track', trackOption);
    }, 150);

    // Fallback: thử fetch trực tiếp baseUrl nếu sau 1.8s chưa bắt được request từ player
    window.setTimeout(() => {
      if (capturedByVideoId.has(videoId) || getCurrentVideoIdFromUrl() !== videoId) return;
      if (enTrack.baseUrl) {
        const targetUrl = enTrack.baseUrl.includes('fmt=')
          ? enTrack.baseUrl
          : `${enTrack.baseUrl}&fmt=json3`;
        void window.fetch(targetUrl, { credentials: 'include' }).catch(() => undefined);
      }
    }, 1800);
  } catch {
    if (enTrack.baseUrl) {
      const targetUrl = enTrack.baseUrl.includes('fmt=')
        ? enTrack.baseUrl
        : `${enTrack.baseUrl}&fmt=json3`;
      void window.fetch(targetUrl, { credentials: 'include' }).catch(() => undefined);
    }
  }
}

installNetworkHooks();

window.addEventListener('message', (event: MessageEvent<IsolatedToMainMessage>) => {
  if (event.source !== window || event.data?.source !== PAGE_MSG_SOURCE) {
    return;
  }
  if (event.data.type === 'REQUEST_TRACK_FETCH') {
    triggerYouTubeCaptionLoad(event.data.payload.videoId);
  }
});
