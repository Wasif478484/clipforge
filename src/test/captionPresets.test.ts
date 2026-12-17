import { describe, expect, it } from 'vitest';
import { CAPTION_PRESETS, activeWordIndex, captionWords, wordTimeSlice } from '../lib/captions';

describe('caption preset metadata', () => {
  it('covers every preset with display metadata and style tokens', () => {
    expect(Object.keys(CAPTION_PRESETS).sort()).toEqual(['highlight', 'outline', 'pill', 'plain', 'pop']);
    for (const meta of Object.values(CAPTION_PRESETS)) {
      expect(meta.label).toBeTruthy();
      expect(meta.description).toBeTruthy();
      expect(meta.style.weight).toBeGreaterThan(0);
    }
    expect(CAPTION_PRESETS.highlight.label).toBe('Highlight Word');
    expect(CAPTION_PRESETS.pop.label).toBe('Pop Bounce');
    expect(CAPTION_PRESETS.pill.label).toBe('Dark Pill');
    expect(CAPTION_PRESETS.outline.label).toBe('Bold Outline');
  });

  it('carries the viral word-emphasis and layout tokens', () => {
    expect(CAPTION_PRESETS.highlight.style.accentWord).toBe('color');
    expect(CAPTION_PRESETS.pop.style.accentWord).toBe('bounce');
    expect(CAPTION_PRESETS.pill.style.bg).toBe('pill');
    expect(CAPTION_PRESETS.outline.style.stroke).toBe('outline');
    expect(CAPTION_PRESETS.outline.style.bg).toBe('none');
    expect(CAPTION_PRESETS.plain.style.bg).toBe('box');
    expect(CAPTION_PRESETS.plain.style.accentWord).toBe('none');
  });
});

describe('caption word slicing', () => {
  it('splits words on whitespace and newlines', () => {
    expect(captionWords('hello  world\nagain')).toEqual(['hello', 'world', 'again']);
    expect(captionWords('   ')).toEqual([]);
  });

  it('slices words proportionally across the caption duration', () => {
    expect(wordTimeSlice(0, 3, 2, 1.5)).toEqual({ start: 2, end: 2.5 });
    expect(wordTimeSlice(1, 3, 2, 1.5)).toEqual({ start: 2.5, end: 3 });
    expect(wordTimeSlice(2, 3, 2, 1.5)).toEqual({ start: 3, end: 3.5 });
  });

  it('clamps out-of-range slices and handles empty text', () => {
    expect(wordTimeSlice(9, 3, 0, 3)).toEqual({ start: 2, end: 3 });
    expect(wordTimeSlice(-1, 3, 0, 3)).toEqual({ start: 0, end: 1 });
    expect(wordTimeSlice(0, 0, 5, 2)).toEqual({ start: 5, end: 5 });
    expect(wordTimeSlice(0, 2, 5, NaN)).toEqual({ start: 5, end: 5 });
  });

  it('maps a time to the active word and clamps at the edges', () => {
    expect(activeWordIndex(3, 2, 1.5, 2.0)).toBe(0);
    expect(activeWordIndex(3, 2, 1.5, 2.6)).toBe(1);
    expect(activeWordIndex(3, 2, 1.5, 3.49)).toBe(2);
    expect(activeWordIndex(3, 2, 1.5, 3.5)).toBe(2);
    expect(activeWordIndex(3, 2, 1.5, 0)).toBe(0);
    expect(activeWordIndex(0, 2, 1.5, 2.6)).toBe(0);
    expect(activeWordIndex(3, 2, 0, 2.6)).toBe(0);
    expect(activeWordIndex(3, 2, 1.5, NaN)).toBe(0);
  });
});
