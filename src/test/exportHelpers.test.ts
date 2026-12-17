import { describe, expect, it } from 'vitest';
import { GIF_FPS, GIF_MAX_SECONDS, encodeWav, gifFrameSize, gifSampleTimes } from '../lib/exporter';

function pcm(channels: Float32Array[], sampleRate = 8000) {
  return {
    numberOfChannels: channels.length,
    sampleRate,
    length: channels[0]?.length ?? 0,
    getChannelData: (channel: number) => channels[channel]!,
  };
}

describe('encodeWav', () => {
  it('writes a RIFF/WAVE header for 16-bit PCM', async () => {
    const blob = encodeWav(pcm([new Float32Array(4)]));
    expect(blob.type).toBe('audio/wav');
    const view = new DataView(await blob.arrayBuffer());
    const text = (offset: number, length: number) =>
      String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)));
    expect(text(0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 4 * 2);
    expect(text(8, 4)).toBe('WAVE');
    expect(text(12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(28, true)).toBe(8000 * 2); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(text(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.byteLength).toBe(44 + 8);
  });

  it('interleaves stereo samples and clamps out-of-range values', async () => {
    const view = new DataView(await encodeWav(pcm([
      new Float32Array([0, 0.5, -0.5]),
      new Float32Array([1, -1, 2]),
    ])).arrayBuffer());
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.byteLength).toBe(44 + 3 * 2 * 2);
    const samples = Array.from({ length: 6 }, (_, i) => view.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 0x7fff, 0x3fff, -0x8000, -0x4000, 0x7fff]);
  });
});

describe('gifSampleTimes', () => {
  it('samples at 12 fps from the timeline start', () => {
    const times = gifSampleTimes(1);
    expect(times).toHaveLength(12);
    expect(times[0]).toBe(0);
    expect(times[11]).toBeCloseTo(11 / 12);
  });

  it('caps the export at 10 seconds', () => {
    expect(gifSampleTimes(60)).toHaveLength(GIF_FPS * GIF_MAX_SECONDS);
  });

  it('handles empty or invalid durations', () => {
    expect(gifSampleTimes(0)).toEqual([]);
    expect(gifSampleTimes(-3)).toEqual([]);
    expect(gifSampleTimes(NaN)).toEqual([]);
    expect(gifSampleTimes(0.05)).toEqual([]);
  });
});

describe('gifFrameSize', () => {
  it('caps the width at 480 and keeps the aspect', () => {
    expect(gifFrameSize(1920, 1080)).toEqual({ width: 480, height: 270 });
    expect(gifFrameSize(720, 1280)).toEqual({ width: 480, height: 853 });
  });

  it('never upscales smaller sources', () => {
    expect(gifFrameSize(320, 180)).toEqual({ width: 320, height: 180 });
  });

  it('clamps a missing source size to 1x1', () => {
    expect(gifFrameSize(0, 0)).toEqual({ width: 1, height: 1 });
  });
});
