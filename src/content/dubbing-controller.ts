import { SpeechRateTracker } from '../core/speech-rate-tracker';
import { findActiveCueIndex } from '../core/subtitle-sync';
import {
  computeAdaptiveRate,
  pickBestVietnameseVoice,
  sanitizeTextForDubbing,
  splitTextForTts,
} from '../core/tts-utils';
import type {
  BackgroundRequest,
  BackgroundResponse,
  DubEngine,
  ExtensionSettings,
  PaceStatus,
  TranslatedCue,
} from '../core/types';

type SendBgFn = (msg: BackgroundRequest) => Promise<BackgroundResponse>;

export class DubbingController {
  private readonly sendBg: SendBgFn;
  private readonly paceTracker = new SpeechRateTracker();
  private isSpeaking = false;
  private lastSpokenCueIndex = -1;
  private speakToken = 0;
  private activeAudio: HTMLAudioElement | null = null;
  private watchdogTimer: number | null = null;

  private isDucked = false;
  private savedVideoVolume: number | null = null;
  private activeVideoEl: HTMLVideoElement | null = null;

  private readonly audioCache = new Map<string, Promise<string | null>>();
  private cachedVoice: SpeechSynthesisVoice | null = null;

  constructor(sendBg: SendBgFn) {
    this.sendBg = sendBg;
    this.initWebSpeechVoices();
  }

  private initWebSpeechVoices(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const refresh = () => {
      const voices = window.speechSynthesis.getVoices();
      this.cachedVoice = pickBestVietnameseVoice(voices);
    };
    refresh();
    window.speechSynthesis.addEventListener('voiceschanged', refresh);
  }

  public getPaceStatus(settings: ExtensionSettings): PaceStatus {
    const status = this.paceTracker.getStatus();
    if (!settings.dubEnabled) {
      return {
        ...status,
        lastAppliedRate: settings.dubRate,
      };
    }
    return status;
  }

  public resetForNewVideo(): void {
    this.stop();
    this.lastSpokenCueIndex = -1;
    this.audioCache.clear();
    this.paceTracker.resetForNewVideo();
  }

  public stop(): void {
    this.speakToken += 1;
    this.isSpeaking = false;

    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }

    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.src = '';
      } catch {
        // Bỏ qua
      }
      this.activeAudio = null;
    }

    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Bỏ qua
      }
    }

    this.restoreVideoVolume();
  }

  public onSeek(): void {
    this.stop();
    this.lastSpokenCueIndex = -1;
    this.paceTracker.resetWindowOnSeek();
  }

  private applyDucking(video: HTMLVideoElement, settings: ExtensionSettings): void {
    this.activeVideoEl = video;
    if (!settings.duckOriginalAudio) {
      this.restoreVideoVolume();
      return;
    }

    if (!this.isDucked) {
      this.savedVideoVolume = video.volume;
      this.isDucked = true;
    }

    const target = Math.max(0, Math.min(1, settings.originalDuckVolume));
    if (video.volume > target) {
      video.volume = target;
    }
  }

  private restoreVideoVolume(): void {
    if (this.isDucked && this.activeVideoEl && this.savedVideoVolume !== null) {
      try {
        this.activeVideoEl.volume = this.savedVideoVolume;
      } catch {
        // Bỏ qua
      }
    }
    this.isDucked = false;
    this.savedVideoVolume = null;
  }

  private getAudioDataUrl(
    chunk: string,
    engine: DubEngine,
    apiKey: string,
    voice: string,
  ): Promise<string | null> {
    const cacheKey = `${engine}::${voice}::${chunk}`;
    const existing = this.audioCache.get(cacheKey);
    if (existing) return existing;

    const req = this.sendBg({
      type: 'SYNTHESIZE_TTS',
      text: chunk,
      engine,
      apiKey,
      voice,
    })
      .then((res) => {
        if (res.ok && res.audioBase64) {
          return `data:${res.mimeType ?? 'audio/mpeg'};base64,${res.audioBase64}`;
        }
        return null;
      })
      .catch(() => null);

    if (this.audioCache.size > 80) {
      const firstKey = this.audioCache.keys().next().value;
      if (firstKey) this.audioCache.delete(firstKey);
    }

    this.audioCache.set(cacheKey, req);
    return req;
  }

  private prefetchAhead(
    cues: readonly TranslatedCue[],
    fromIdx: number,
    settings: ExtensionSettings,
  ): void {
    if (settings.dubEngine === 'webspeech') return;

    for (let i = fromIdx + 1; i <= Math.min(cues.length - 1, fromIdx + 3); i++) {
      const text = sanitizeTextForDubbing(cues[i].viText, cues[i].enText);
      if (!text) continue;
      for (const chunk of splitTextForTts(text)) {
        void this.getAudioDataUrl(
          chunk,
          settings.dubEngine,
          settings.apiKey,
          settings.openaiTtsVoice,
        );
      }
    }
  }

  private computeCurrentRate(
    video: HTMLVideoElement,
    cue: TranslatedCue,
    text: string,
    settings: ExtensionSettings,
  ): number {
    const nowMs = Math.round(video.currentTime * 1000);
    const playbackSpeed = Math.max(0.5, video.playbackRate || 1);
    const remainingMs = Math.max(600, (cue.endMs - nowMs) / playbackSpeed);

    const speakerAwareBase = this.paceTracker.getEffectiveBaseRate(
      settings.dubRate,
      settings.autoMatchSpeakerPace,
    );
    const effectiveBase = speakerAwareBase * Math.max(1, playbackSpeed);
    const rate = computeAdaptiveRate(effectiveBase, text, remainingMs, 0.75, 1.95);
    this.paceTracker.setLastAppliedRate(rate);
    return rate;
  }

  private playAudioChunk(dataUrl: string, rate: number, volume: number, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.speakToken) {
        resolve();
        return;
      }

      const audio = new Audio(dataUrl);
      audio.playbackRate = rate;
      audio.volume = Math.max(0, Math.min(1, volume));
      this.activeAudio = audio;

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.watchdogTimer !== null) {
          window.clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        resolve();
      };

      audio.addEventListener('ended', done, { once: true });
      audio.addEventListener('error', done, { once: true });

      this.watchdogTimer = window.setTimeout(done, 15000);

      void audio.play().catch(() => {
        done();
      });
    });
  }

  private speakWebSpeechChunk(text: string, rate: number, volume: number, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.speakToken || !('speechSynthesis' in window)) {
        resolve();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'vi-VN';
      utterance.rate = rate;
      utterance.volume = Math.max(0, Math.min(1, volume));

      if (!this.cachedVoice) {
        this.cachedVoice = pickBestVietnameseVoice(window.speechSynthesis.getVoices());
      }
      if (this.cachedVoice) {
        utterance.voice = this.cachedVoice;
      }

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (this.watchdogTimer !== null) {
          window.clearTimeout(this.watchdogTimer);
          this.watchdogTimer = null;
        }
        resolve();
      };

      utterance.onend = done;
      utterance.onerror = done;
      this.watchdogTimer = window.setTimeout(done, 15000);

      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        done();
      }
    });
  }

  private async speakCue(
    cue: TranslatedCue,
    cueIdx: number,
    video: HTMLVideoElement,
    settings: ExtensionSettings,
    cues: readonly TranslatedCue[],
  ): Promise<void> {
    const token = ++this.speakToken;
    this.isSpeaking = true;
    this.lastSpokenCueIndex = cueIdx;

    const text = sanitizeTextForDubbing(cue.viText, cue.enText);
    if (!text) {
      this.isSpeaking = false;
      if (this.isDucked) {
        this.restoreVideoVolume();
      }
      return;
    }

    this.paceTracker.updateFromCueWindow(cues, cueIdx);
    this.applyDucking(video, settings);
    this.prefetchAhead(cues, cueIdx, settings);

    const chunks = splitTextForTts(text);
    const speakStartAt = performance.now();
    let lastRateUsed = settings.dubRate;

    for (const chunk of chunks) {
      if (token !== this.speakToken) break;

      if (settings.dubEngine === 'webspeech') {
        lastRateUsed = this.computeCurrentRate(video, cue, text, settings);
        await this.speakWebSpeechChunk(chunk, lastRateUsed, settings.dubVolume, token);
      } else {
        const dataUrl = await this.getAudioDataUrl(
          chunk,
          settings.dubEngine,
          settings.apiKey,
          settings.openaiTtsVoice,
        );
        if (token !== this.speakToken) break;

        lastRateUsed = this.computeCurrentRate(video, cue, text, settings);
        if (dataUrl) {
          await this.playAudioChunk(dataUrl, lastRateUsed, settings.dubVolume, token);
        } else {
          await this.speakWebSpeechChunk(chunk, lastRateUsed, settings.dubVolume, token);
        }
      }
    }

    if (token === this.speakToken) {
      const actualElapsedMs = performance.now() - speakStartAt;
      if (settings.autoMatchSpeakerPace && chunks.length === 1) {
        this.paceTracker.recordActualPlayback(text, actualElapsedMs, lastRateUsed);
      }

      this.isSpeaking = false;

      const nowMs = Math.round(video.currentTime * 1000);
      const nextIdx = findActiveCueIndex(cues, nowMs);
      if (
        video.paused ||
        !settings.dubEnabled ||
        nextIdx === -1 ||
        nextIdx === this.lastSpokenCueIndex ||
        !sanitizeTextForDubbing(cues[nextIdx]?.viText ?? '', cues[nextIdx]?.enText)
      ) {
        this.restoreVideoVolume();
      } else {
        this.sync(video, cues, settings);
      }
    }
  }

  public sync(
    video: HTMLVideoElement | null,
    cues: readonly TranslatedCue[],
    settings: ExtensionSettings,
  ): void {
    if (!settings.dubEnabled || !video || video.paused || video.ended) {
      if (this.isSpeaking || this.isDucked) {
        this.stop();
      }
      return;
    }

    if (cues.length === 0) {
      return;
    }

    const timeMs = Math.round(video.currentTime * 1000);
    const activeIdx = findActiveCueIndex(cues, timeMs);

    if (this.isSpeaking) {
      const prevCue = this.lastSpokenCueIndex >= 0 ? cues[this.lastSpokenCueIndex] : undefined;
      if (
        prevCue &&
        activeIdx > this.lastSpokenCueIndex &&
        timeMs > prevCue.endMs + 650
      ) {
        this.stop();
      } else {
        return;
      }
    }

    if (activeIdx === -1 || activeIdx === this.lastSpokenCueIndex) {
      if (this.isDucked) {
        this.restoreVideoVolume();
      }
      return;
    }

    const activeCue = cues[activeIdx];
    if (!activeCue.viText.trim()) {
      return;
    }

    const speakable = sanitizeTextForDubbing(activeCue.viText, activeCue.enText);
    if (!speakable) {
      this.lastSpokenCueIndex = activeIdx;
      if (this.isDucked) {
        this.restoreVideoVolume();
      }
      return;
    }

    void this.speakCue(activeCue, activeIdx, video, settings, cues);
  }
}
