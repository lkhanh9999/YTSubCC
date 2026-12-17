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

    // Chỉ lấy track gốc tiếng Anh (bỏ qua nếu đã bị dịch tlang khác)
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
    // Ưu tiên lưu phụ đề thủ công thay vì asr nếu có cả hai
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
        if (typeof this.responseText === 'string' && this.responseText.length > 0) {
          handleCapturedTimedtext(urlStr, this.responseText);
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

  // Ưu tiên phụ đề thủ công tiếng Anh
  const manual = englishTracks.find((t) => t.kind !== 'asr');
  return manual ?? englishTracks[0];
}

function triggerYouTubeCaptionLoad(videoId: string): void {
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
  if (!player) return;

  const playerResponse = player.getPlayerResponse?.();
  const tracks = playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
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
    const trackOption: Record<string, string> = {
      languageCode: enTrack.languageCode ?? 'en',
    };
    if (enTrack.vssId) trackOption.vssId = enTrack.vssId;
    if (enTrack.kind) trackOption.kind = enTrack.kind;

    player.setOption?.('captions', 'track', trackOption);

    // Nếu sau 1.5s vẫn chưa bắt được (do player chưa reload track), thử toggle lại 1 lần
    window.setTimeout(() => {
      if (!capturedByVideoId.has(videoId)) {
        player.setOption?.('captions', 'track', {});
        window.setTimeout(() => {
          player.setOption?.('captions', 'track', trackOption);
        }, 120);
      }
    }, 1500);
  } catch {
    // Fallback sang baseUrl trực tiếp nếu player chặn API
    if (enTrack.baseUrl) {
      const targetUrl = enTrack.baseUrl.includes('fmt=')
        ? enTrack.baseUrl
        : `${enTrack.baseUrl}&fmt=json3`;
      void window.fetch(targetUrl).catch(() => undefined);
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
