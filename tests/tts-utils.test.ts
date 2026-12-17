import { describe, expect, it } from 'vitest';
import {
  computeAdaptiveRate,
  pickBestVietnameseVoice,
  splitTextForTts,
} from '../src/core/tts-utils';

describe('tts-utils', () => {
  it('tách câu dài tại dấu câu hoặc khoảng trắng không vượt quá giới hạn', () => {
    const longSentence =
      'Đây là một câu tiếng Việt rất dài dùng để kiểm thử khả năng tách đoạn thông minh, giúp hệ thống đọc trôi chảy, không bị cắt ngang giữa từ và luôn nằm dưới ngưỡng giới hạn ký tự của máy chủ đọc.';

    const parts = splitTextForTts(longSentence, 90);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(90);
    }
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(longSentence);
  });

  it('tính tốc độ đọc thích ứng nằm trong khoảng an toàn', () => {
    const fast = computeAdaptiveRate(1.1, 'Một câu rất dài cần đọc nhanh hơn một chút cho kịp', 1800);
    expect(fast).toBeGreaterThanOrEqual(1.1);
    expect(fast).toBeLessThanOrEqual(1.45);

    const normal = computeAdaptiveRate(1.1, 'Ngắn gọn.', 3000);
    expect(normal).toBe(1.1);
  });

  it('ưu tiên chọn giọng Tiếng Việt tự nhiên nhất', () => {
    const chosen = pickBestVietnameseVoice([
      { lang: 'en-US', name: 'Google US English' },
      { lang: 'vi-VN', name: 'Microsoft An', localService: true },
      { lang: 'vi-VN', name: 'Microsoft HoaiMy Online (Natural)', localService: false },
    ]);

    expect(chosen?.name).toContain('HoaiMy');
  });
});
