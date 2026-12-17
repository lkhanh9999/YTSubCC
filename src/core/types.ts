export type TranslationProvider = 'google' | 'gemini' | 'openai';
export type DisplayMode = 'bilingual' | 'vi-only';

export interface ExtensionSettings {
  enabled: boolean;
  displayMode: DisplayMode;
  hideNativeCaptions: boolean;
  fontSize: number;
  bgOpacity: number;
  bottomOffset: number;
  provider: TranslationProvider;
  apiKey: string;
  model: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  displayMode: 'bilingual',
  hideNativeCaptions: true,
  fontSize: 21,
  bgOpacity: 0.72,
  bottomOffset: 56,
  provider: 'google',
  apiKey: '',
  model: '',
};

export interface RawCaptionCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface MergedCue {
  id: number;
  startMs: number;
  endMs: number;
  enText: string;
}

export interface TranslatedCue extends MergedCue {
  viText: string;
}

export interface CachedVideoSubtitles {
  videoId: string;
  updatedAt: number;
  cues: TranslatedCue[];
}

export const PAGE_MSG_SOURCE = 'VISUB_YT_EXT' as const;

export interface TimedtextCapturedPayload {
  videoId: string;
  lang: string;
  kind: string;
  fmt: string;
  body: string;
  url: string;
}

export interface TrackStatusPayload {
  videoId: string;
  hasEnglishTrack: boolean;
  trackLang?: string;
}

export type MainToIsolatedMessage =
  | {
      source: typeof PAGE_MSG_SOURCE;
      type: 'TIMEDTEXT_CAPTURED';
      payload: TimedtextCapturedPayload;
    }
  | {
      source: typeof PAGE_MSG_SOURCE;
      type: 'TRACK_STATUS';
      payload: TrackStatusPayload;
    };

export type IsolatedToMainMessage = {
  source: typeof PAGE_MSG_SOURCE;
  type: 'REQUEST_TRACK_FETCH';
  payload: { videoId: string };
};

export type BackgroundRequest =
  | {
      type: 'TRANSLATE_BATCH';
      texts: string[];
      settings: Pick<ExtensionSettings, 'provider' | 'apiKey' | 'model'>;
    }
  | {
      type: 'GET_CACHED_VIDEO';
      videoId: string;
    }
  | {
      type: 'SET_CACHED_VIDEO';
      videoId: string;
      cues: TranslatedCue[];
    }
  | {
      type: 'CLEAR_CACHE';
    };

export type BackgroundResponse =
  | {
      ok: true;
      translations?: string[];
      usedFallback?: boolean;
      warning?: string;
      cues?: TranslatedCue[] | null;
    }
  | {
      ok: false;
      error: string;
    };
