import { describe, expect, it } from 'vitest';
import { whisperChunksToCaptions } from '../lib/transcribe';

const clip = { start: 2, duration: 10, trimStart: 1, speed: 1 };

describe('whisperChunksToCaptions edge cases', () => {
  it('stretches the mapping when a clip is slowed down', () => {
    const [caption] = whisperChunksToCaptions([{ text: 'slow', timestamp: [1, 3] }], '', { ...clip, speed: 0.5 });
    expect(caption.start).toBeCloseTo(2);
    expect(caption.duration).toBeCloseTo(4); // 2s of source at 0.5x
  });

  it('sorts captions by timeline start even when chunks arrive unordered', () => {
    const chunks = [
      { text: 'second', timestamp: [5, 6] as [number, number] },
      { text: 'first', timestamp: [2, 3] as [number, number] },
    ];
    const captions = whisperChunksToCaptions(chunks, '', { start: 0, duration: 10, trimStart: 0, speed: 1 });
    expect(captions.map((c) => c.text)).toEqual(['first', 'second']);
  });

  it('keeps chunks that start past the clip end inside the clip bounds', () => {
    const [caption] = whisperChunksToCaptions([{ text: 'late', timestamp: [50, 60] }], '', clip);
    expect(caption.start).toBeGreaterThanOrEqual(clip.start);
    expect(caption.start + caption.duration).toBeLessThanOrEqual(clip.start + clip.duration + 0.001);
  });

  it('stretches zero-length timestamps to the readable minimum', () => {
    const [caption] = whisperChunksToCaptions([{ text: 'blip', timestamp: [2, 2] }], '', clip);
    expect(caption.duration).toBeCloseTo(0.4);
  });

  it('handles an open-ended chunk that starts before the trim-in', () => {
    const [caption] = whisperChunksToCaptions([{ text: 'open', timestamp: [0, null] }], '', clip);
    expect(caption.start).toBe(2);
    expect(caption.start + caption.duration).toBeCloseTo(12);
  });

  it('never divides by zero for a degenerate zero speed', () => {
    const [caption] = whisperChunksToCaptions([{ text: 'zero', timestamp: [1, 2] }], '', { ...clip, speed: 0 });
    expect(Number.isFinite(caption.start)).toBe(true);
    expect(Number.isFinite(caption.duration)).toBe(true);
    expect(caption.duration).toBeGreaterThan(0);
  });
});
