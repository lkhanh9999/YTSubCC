import { describe, expect, it, vi } from 'vitest';
import { translateBatchWithGoogle, type FetchLike } from '../src/core/translator';

describe('translator', () => {
  it('dịch danh sách câu và tự động chia nhỏ đệ quy nếu Google trả lệch số dòng', async () => {
    const mockFetch = vi.fn<FetchLike>(async (url) => {
      const q = decodeURIComponent(new URL(url).searchParams.get('q') ?? '');
      const lines = q.split('\n');

      // Giả lập lần gọi batch 2 câu bị trả về chỉ 1 dòng -> buộc phải tự tách đệ quy
      const responseText =
        lines.length === 2
          ? 'Xin chào tạm biệt'
          : lines[0] === 'Hello'
            ? 'Xin chào'
            : 'Tạm biệt';

      return new Response(JSON.stringify([[[responseText, q]]]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const result = await translateBatchWithGoogle(['Hello', 'Goodbye'], mockFetch);
    expect(result).toEqual(['Xin chào', 'Tạm biệt']);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});
