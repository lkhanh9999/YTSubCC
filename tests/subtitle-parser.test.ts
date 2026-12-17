import { describe, expect, it } from 'vitest';
import {
  mergeCaptionCues,
  parseTimedtextPayload,
  parseYouTubeJson3,
  parseYouTubeXmlOrVtt,
} from '../src/core/subtitle-parser';

describe('subtitle-parser', () => {
  it('phân tích chuẩn YouTube json3 và giải mã ký tự', () => {
    const sample = {
      events: [
        { tStartMs: 1000, dDurationMs: 1500, segs: [{ utf8: 'Hello ' }, { utf8: 'world!' }] },
        { tStartMs: 2500, dDurationMs: 1200, segs: [{ utf8: 'It&amp;#39;s a\ntest.' }] },
        { tStartMs: 4000, dDurationMs: 800, segs: [{ utf8: '   ' }] },
      ],
    };

    const parsed = parseYouTubeJson3(sample);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ startMs: 1000, endMs: 2500, text: 'Hello world!' });
    expect(parsed[1].text).toBe("It's a test.");
  });

  it('phân tích được WebVTT và XML srv1', () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.500
First line here

00:00:04.000 --> 00:00:06.000
Second line`;

    const cues = parseYouTubeXmlOrVtt(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 1000, endMs: 3500, text: 'First line here' });

    const xml = `<transcript><text start="1.5" dur="2.0">Hello &amp; welcome</text></transcript>`;
    const xmlCues = parseTimedtextPayload(xml);
    expect(xmlCues).toHaveLength(1);
    expect(xmlCues[0]).toEqual({ startMs: 1500, endMs: 3500, text: 'Hello & welcome' });
  });

  it('gộp các mảnh ASR ngắn thành câu hoàn chỉnh', () => {
    const merged = mergeCaptionCues([
      { startMs: 1000, endMs: 1800, text: 'In this video' },
      { startMs: 1800, endMs: 2600, text: 'we will build' },
      { startMs: 2600, endMs: 3600, text: 'a real app.' },
      { startMs: 3800, endMs: 4800, text: 'Let us begin!' },
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0].enText).toBe('In this video we will build a real app.');
    expect(merged[0].startMs).toBe(1000);
    expect(merged[0].endMs).toBe(3600);
    expect(merged[1].enText).toBe('Let us begin!');
  });
});
