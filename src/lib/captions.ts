import type { Caption, CaptionPreset } from '../types';

/** Style tokens the frame renderer reads to draw a caption preset. */
export interface CaptionPresetStyle {
  /** Base glyph fill: theme text color or the accent. */
  fill: 'text' | 'accent';
  /** Background treatment behind the caption block. */
  bg: 'box' | 'pill' | 'none';
  /** Glyph outline; 'outline' is the thick sticker stroke. */
  stroke: 'none' | 'outline';
  weight: number;
  uppercase: boolean;
  /** Emphasis on the word being spoken: recolor, scale bounce, or none. */
  accentWord: 'color' | 'bounce' | 'none';
}

export interface CaptionPresetMeta {
  id: CaptionPreset;
  label: string;
  description: string;
  style: CaptionPresetStyle;
}

export const CAPTION_PRESETS: Record<CaptionPreset, CaptionPresetMeta> = {
  plain: {
    id: 'plain',
    label: 'Plain',
    description: 'White text on a dark box.',
    style: { fill: 'text', bg: 'box', stroke: 'none', weight: 700, uppercase: false, accentWord: 'none' },
  },
  highlight: {
    id: 'highlight',
    label: 'Highlight Word',
    description: 'The word being spoken lights up in the accent color.',
    style: { fill: 'text', bg: 'box', stroke: 'none', weight: 800, uppercase: false, accentWord: 'color' },
  },
  pop: {
    id: 'pop',
    label: 'Pop Bounce',
    description: 'Each word pops in with a scale bounce.',
    style: { fill: 'text', bg: 'box', stroke: 'none', weight: 800, uppercase: false, accentWord: 'bounce' },
  },
  pill: {
    id: 'pill',
    label: 'Dark Pill',
    description: 'Rounded dark pill behind the text.',
    style: { fill: 'text', bg: 'pill', stroke: 'none', weight: 700, uppercase: false, accentWord: 'none' },
  },
  outline: {
    id: 'outline',
    label: 'Bold Outline',
    description: 'Thick sticker outline, no background.',
    style: { fill: 'text', bg: 'none', stroke: 'outline', weight: 900, uppercase: true, accentWord: 'none' },
  },
};

/** Split caption text into words; newlines are just separators. */
export function captionWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/**
 * Proportional time slice for word `index` of `count` across a caption's
 * [start, start+duration]. Captions carry no per-word timestamps, so every
 * word gets an equal share - a known limitation of the presets.
 */
export function wordTimeSlice(
  index: number,
  count: number,
  start: number,
  duration: number,
): { start: number; end: number } {
  if (count <= 0) return { start, end: start };
  const safeIndex = Math.max(0, Math.min(count - 1, Math.floor(index)));
  const slice = (Number.isFinite(duration) ? Math.max(0, duration) : 0) / count;
  const sliceStart = start + safeIndex * slice;
  return { start: sliceStart, end: sliceStart + slice };
}

/** Index of the word being "spoken" at `t`, clamped into [0, count-1]. */
export function activeWordIndex(count: number, start: number, duration: number, t: number): number {
  if (count <= 0) return 0;
  if (!(duration > 0) || !Number.isFinite(t)) return 0;
  const progress = (t - start) / duration;
  return Math.max(0, Math.min(count - 1, Math.floor(progress * count)));
}

const timestamp = (value: string): number => {
  const match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!match) return NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
};

const formatTimestamp = (seconds: number): string => {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
};

export function parseCaptions(text: string): Caption[] {
  const blocks = text.replace(/^\uFEFF/, '').trim().split(/\r?\n\s*\r?\n/);
  const result: Caption[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex < 0) continue;
    const [startValue, endValue] = lines[timingIndex].split('-->').map((part) => part.trim().split(/\s+/)[0]);
    const start = timestamp(startValue);
    const end = timestamp(endValue);
    const content = lines.slice(timingIndex + 1).join('\n').trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !content) continue;
    result.push({ id: crypto.randomUUID(), start, duration: end - start, text: content });
  }
  return result.sort((a, b) => a.start - b.start);
}

export function serializeCaptions(captions: Caption[], format: 'srt' | 'vtt'): string {
  const body = captions
    .filter((caption) => caption.duration > 0 && caption.text.trim())
    .sort((a, b) => a.start - b.start)
    .map((caption, index) => {
      const end = caption.start + caption.duration;
      const separator = format === 'vtt' ? '.' : ',';
      const start = formatTimestamp(caption.start).replace(',', separator);
      const finish = formatTimestamp(end).replace(',', separator);
      return `${index + 1}\n${start} --> ${finish}\n${caption.text.trim()}`;
    });
  return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${body.join('\n\n')}\n`;
}
