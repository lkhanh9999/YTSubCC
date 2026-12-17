import type { TranslatedCue } from './types';

/**
 * Tìm kiếm nhị phân O(log n) chỉ số phụ đề đang hoạt động tại thời điểm timeMs.
 */
export function findActiveCueIndex(cues: readonly TranslatedCue[], timeMs: number): number {
  if (cues.length === 0 || timeMs < 0) {
    return -1;
  }

  let low = 0;
  let high = cues.length - 1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const cue = cues[mid];

    if (timeMs < cue.startMs) {
      high = mid - 1;
    } else if (timeMs >= cue.endMs) {
      low = mid + 1;
    } else {
      return mid;
    }
  }

  return -1;
}

/**
 * Trả về danh sách vị trí bắt đầu các batch dịch theo thứ tự ưu tiên:
 * từ vị trí người dùng đang xem trở về cuối video, rồi mới quay lại phần đầu.
 */
export function getPrioritizedChunkOffsets(
  totalCues: number,
  chunkSize: number,
  currentCueIndex: number,
): number[] {
  if (totalCues <= 0 || chunkSize <= 0) {
    return [];
  }

  const allOffsets: number[] = [];
  for (let offset = 0; offset < totalCues; offset += chunkSize) {
    allOffsets.push(offset);
  }

  const safeIdx = Math.max(0, Math.min(currentCueIndex, totalCues - 1));
  const currentChunkPos = Math.floor(safeIdx / chunkSize);

  return [
    ...allOffsets.slice(currentChunkPos),
    ...allOffsets.slice(0, currentChunkPos),
  ];
}
