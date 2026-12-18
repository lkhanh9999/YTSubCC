import { describe, expect, it } from 'vitest';
import {
  classifySpeakerPace,
  computePaceMultiplier,
  SpeechRateTracker,
} from '../src/core/speech-rate-tracker';
import type { TranslatedCue } from '../src/core/types';

describe('speech-rate-tracker', () => {
  it('nhận diện chính xác người nói nhanh và người nói chậm', () => {
    const tracker = new SpeechRateTracker();

    const fastCues: TranslatedCue[] = [
      {
        id: 0,
        startMs: 0,
        endMs: 2500,
        enText: 'Today we are testing ten brand new smartphones side by side right now',
        viText: 'Hôm nay chúng ta thử nghiệm mười chiếc điện thoại mới ngay bây giờ',
      },
      {
        id: 1,
        startMs: 2500,
        endMs: 5000,
        enText: 'And you will not believe how fast this new processor actually runs in benchmarks',
        viText: 'Và bạn sẽ không tin con chip mới này chạy nhanh đến mức nào đâu',
      },
    ];

    const fastWpm = tracker.updateFromCueWindow(fastCues, 0);
    expect(fastWpm).toBeGreaterThan(200);
    expect(computePaceMultiplier(fastWpm)).toBeGreaterThan(1.15);
    expect(classifySpeakerPace(fastWpm)).toMatch(/Nhanh|Rất nhanh/);

    tracker.resetWindowOnSeek();
    const slowCues: TranslatedCue[] = [
      {
        id: 0,
        startMs: 0,
        endMs: 4000,
        enText: 'Welcome back to our calm documentary',
        viText: 'Chào mừng trở lại với bộ phim tài liệu nhẹ nhàng của chúng tôi',
      },
    ];

    const slowWpm = tracker.updateFromCueWindow(slowCues, 0);
    expect(slowWpm).toBeLessThan(120);
    expect(computePaceMultiplier(slowWpm)).toBeLessThan(1.0);
    expect(classifySpeakerPace(slowWpm)).toBe('Chậm');
  });

  it('tự động hiệu chuẩn hệ số giọng đọc sau khi phát thực tế', () => {
    const tracker = new SpeechRateTracker();
    const before = tracker.getStatus().calibration;

    // 29 ký tự ước tính ~2685ms ở 1.0x; giả lập giọng đọc chậm mất 3400ms ở 1.15x -> tăng hệ số bù
    tracker.recordActualPlayback('Đây là một câu kiểm tra ngắn.', 3400, 1.15);
    const after = tracker.getStatus().calibration;

    expect(after).toBeGreaterThan(before);
  });
});
