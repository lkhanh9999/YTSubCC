import type { PaceStatus, TranslatedCue } from './types';

const BASELINE_ENGLISH_WPM = 150;

export function countSpokenWords(enText: string): number {
  const cleaned = enText
    .replace(/(\[\s*music\s*\]|\(\s*music\s*\)|[♪♫]|>{2,}|<{2,})/gi, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .trim();

  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function estimateCueWpm(cue: Pick<TranslatedCue, 'startMs' | 'endMs' | 'enText'>): number | null {
  const durationMs = cue.endMs - cue.startMs;
  if (durationMs < 500 || durationMs > 9500) {
    return null;
  }

  const words = countSpokenWords(cue.enText);
  if (words < 3) {
    return null;
  }

  const rawWpm = (words / durationMs) * 60000;
  return Math.max(75, Math.min(290, Math.round(rawWpm)));
}

export function classifySpeakerPace(wpm: number): string {
  if (wpm < 125) return 'Chậm';
  if (wpm <= 170) return 'Vừa';
  if (wpm <= 215) return 'Nhanh';
  return 'Rất nhanh';
}

export function computePaceMultiplier(wpm: number): number {
  const ratio = wpm / BASELINE_ENGLISH_WPM;
  // Nội suy mượt để bám theo nhịp người nói mà không bị biến thiên gắt
  const dampened = 1 + (ratio - 1) * 0.65;
  return Number(Math.max(0.85, Math.min(1.38, dampened)).toFixed(2));
}

export class SpeechRateTracker {
  private emaWpm = BASELINE_ENGLISH_WPM;
  private hasSample = false;
  private engineCalibration = 1.0;
  private lastAppliedRate = 1.15;

  public resetForNewVideo(): void {
    this.emaWpm = BASELINE_ENGLISH_WPM;
    this.hasSample = false;
    this.engineCalibration = 1.0;
  }

  public resetWindowOnSeek(): void {
    // Khi tua sang đoạn khác, reset WPM để bắt nhịp ngay người nói ở đoạn mới
    // nhưng giữ nguyên hệ số hiệu chuẩn giọng đọc đã học được
    this.emaWpm = BASELINE_ENGLISH_WPM;
    this.hasSample = false;
  }

  public updateFromCueWindow(cues: readonly TranslatedCue[], activeIdx: number): number {
    if (cues.length === 0 || activeIdx < 0) {
      return this.emaWpm;
    }

    const from = Math.max(0, activeIdx - 2);
    const to = Math.min(cues.length - 1, activeIdx + 2);

    let weightedSum = 0;
    let totalWeight = 0;

    for (let i = from; i <= to; i++) {
      const wpm = estimateCueWpm(cues[i]);
      if (wpm === null) continue;
      // Ưu tiên trọng số cao hơn cho câu hiện tại và câu sắp nói tới
      const weight = i === activeIdx ? 2.0 : i > activeIdx ? 1.5 : 1.0;
      weightedSum += wpm * weight;
      totalWeight += weight;
    }

    if (totalWeight > 0) {
      const windowWpm = weightedSum / totalWeight;
      if (!this.hasSample) {
        this.emaWpm = windowWpm;
        this.hasSample = true;
      } else {
        this.emaWpm = this.emaWpm * 0.65 + windowWpm * 0.35;
      }
    }

    return Math.round(this.emaWpm);
  }

  public recordActualPlayback(text: string, actualDurationMs: number, usedRate: number): void {
    const chars = text.trim().length;
    if (chars < 18 || actualDurationMs < 600 || actualDurationMs > 12000 || usedRate <= 0) {
      return;
    }

    const expectedMsAt1x = (chars / 10.8) * 1000;
    const actualMsAt1x = actualDurationMs * usedRate;
    const observedRatio = actualMsAt1x / expectedMsAt1x;
    const clampedRatio = Math.max(0.82, Math.min(1.32, observedRatio));

    this.engineCalibration = Number(
      (this.engineCalibration * 0.75 + clampedRatio * 0.25).toFixed(3),
    );
  }

  public getEffectiveBaseRate(userBaseRate: number, autoMatchEnabled: boolean): number {
    if (!autoMatchEnabled) {
      return userBaseRate;
    }
    const paceMult = computePaceMultiplier(this.emaWpm);
    const adjusted = userBaseRate * paceMult * this.engineCalibration;
    return Number(Math.max(0.8, Math.min(2.05, adjusted)).toFixed(2));
  }

  public setLastAppliedRate(rate: number): void {
    this.lastAppliedRate = rate;
  }

  public getStatus(): PaceStatus {
    const roundedWpm = Math.round(this.emaWpm);
    return {
      wpm: roundedWpm,
      label: classifySpeakerPace(roundedWpm),
      multiplier: computePaceMultiplier(roundedWpm),
      calibration: Number(this.engineCalibration.toFixed(2)),
      lastAppliedRate: Number(this.lastAppliedRate.toFixed(2)),
    };
  }
}
