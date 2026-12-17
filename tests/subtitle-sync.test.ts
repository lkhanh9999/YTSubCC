import { describe, expect, it } from 'vitest';
import { findActiveCueIndex, getPrioritizedChunkOffsets } from '../src/core/subtitle-sync';
import type { TranslatedCue } from '../src/core/types';

const sampleCues: TranslatedCue[] = [
  { id: 0, startMs: 1000, endMs: 3000, enText: 'One', viText: 'Một' },
  { id: 1, startMs: 3500, endMs: 6000, enText: 'Two', viText: 'Hai' },
  { id: 2, startMs: 7000, endMs: 9000, enText: 'Three', viText: 'Ba' },
];

describe('subtitle-sync', () => {
  it('tìm chính xác cue tại thời điểm bất kỳ bằng binary search', () => {
    expect(findActiveCueIndex(sampleCues, 500)).toBe(-1);
    expect(findActiveCueIndex(sampleCues, 1000)).toBe(0);
    expect(findActiveCueIndex(sampleCues, 2999)).toBe(0);
    expect(findActiveCueIndex(sampleCues, 3100)).toBe(-1);
    expect(findActiveCueIndex(sampleCues, 4500)).toBe(1);
    expect(findActiveCueIndex(sampleCues, 8999)).toBe(2);
    expect(findActiveCueIndex(sampleCues, 9000)).toBe(-1);
  });

  it('ưu tiên thứ tự dịch từ đoạn đang xem rồi mới quay về đầu', () => {
    const order = getPrioritizedChunkOffsets(100, 20, 45);
    expect(order).toEqual([40, 60, 80, 0, 20]);
  });
});
