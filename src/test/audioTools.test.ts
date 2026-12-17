import { describe, expect, it } from 'vitest';
import {
  detectBeatTimes,
  detectSilence,
  duckGain,
  peakNormalizeGain,
  rmsEnvelope,
  rmsNormalizeGain,
  splitAtSilences,
} from '../lib/audioTools';

const RATE = 44100;

function tone(seconds: number, amplitude = 0.5, freq = 440): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function silence(seconds: number): Float32Array {
  return new Float32Array(Math.round(seconds * RATE));
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Short bursts at the given times - a synthetic click train. */
function clicks(times: number[], totalSeconds: number): Float32Array {
  const out = new Float32Array(Math.round(totalSeconds * RATE));
  for (const time of times) {
    const start = Math.round(time * RATE);
    for (let i = 0; i < 64; i++) out[start + i] = 0.9;
  }
  return out;
}

describe('rmsEnvelope', () => {
  it('returns an empty envelope for empty input or an invalid sample rate', () => {
    expect(rmsEnvelope(new Float32Array(0), RATE).values).toEqual([]);
    expect(rmsEnvelope(new Float32Array(100), 0).values).toEqual([]);
    expect(rmsEnvelope(new Float32Array(100), NaN).values).toEqual([]);
  });

  it('reports the hop it used and one RMS value per hop', () => {
    const envelope = rmsEnvelope(new Float32Array(1000).fill(0.5), RATE, 0.01);
    expect(envelope.hopSeconds).toBe(0.01);
    expect(envelope.values).toHaveLength(Math.ceil(1000 / Math.round(RATE * 0.01)));
    envelope.values.forEach((value) => expect(value).toBeCloseTo(0.5));
  });

  it('ignores NaN samples instead of poisoning the window', () => {
    const samples = new Float32Array([NaN, 0.5, NaN, 0.5]);
    const envelope = rmsEnvelope(samples, RATE, 0.01);
    expect(envelope.values).toHaveLength(1);
    expect(envelope.values[0]).toBeCloseTo(Math.sqrt(0.5 / 4));
  });
});

describe('detectSilence', () => {
  it('finds the silent gap between two tones', () => {
    const samples = concat(tone(0.5), silence(0.5), tone(0.5));
    const regions = detectSilence(samples, RATE, { thresholdDb: -40, minGapSeconds: 0.1 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.start).toBeCloseTo(0.5, 1);
    expect(regions[0]!.end).toBeCloseTo(1.0, 1);
  });

  it('honors the threshold: a quiet tone counts as silence when the cutoff is high', () => {
    // 0.5 amplitude sine RMS ≈ -9 dBFS, so a -5 dB threshold marks everything silent.
    const samples = concat(tone(0.5), silence(0.5), tone(0.5));
    const regions = detectSilence(samples, RATE, { thresholdDb: -5, minGapSeconds: 0.1 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.start).toBe(0);
    expect(regions[0]!.end).toBeCloseTo(1.5, 1);
  });

  it('honors the minimum gap length', () => {
    const samples = concat(tone(0.3), silence(0.3), tone(0.3));
    expect(detectSilence(samples, RATE, { thresholdDb: -40, minGapSeconds: 0.5 })).toEqual([]);
    expect(detectSilence(samples, RATE, { thresholdDb: -40, minGapSeconds: 0.2 })).toHaveLength(1);
  });

  it('handles all-silent, all-noisy, empty and invalid input', () => {
    const allSilent = detectSilence(silence(1), RATE, { thresholdDb: -40, minGapSeconds: 0.1 });
    expect(allSilent).toHaveLength(1);
    expect(allSilent[0]!.end).toBeCloseTo(1);
    expect(detectSilence(tone(1), RATE, { thresholdDb: -40, minGapSeconds: 0.1 })).toEqual([]);
    expect(detectSilence(new Float32Array(0), RATE, { thresholdDb: -40, minGapSeconds: 0.1 })).toEqual([]);
    expect(detectSilence(tone(0.2), 0, { thresholdDb: -40, minGapSeconds: 0.1 })).toEqual([]);
    expect(() => detectSilence(tone(0.2), RATE, { thresholdDb: NaN, minGapSeconds: NaN })).not.toThrow();
  });
});

describe('detectBeatTimes', () => {
  it('finds every click in a synthetic click train', () => {
    const beats = detectBeatTimes(clicks([0.5, 1, 1.5], 2), RATE);
    expect(beats).toHaveLength(3);
    [0.5, 1, 1.5].forEach((expected, i) => expect(beats[i]!).toBeCloseTo(expected, 1));
  });

  it('reports no onsets for silence or a steady tone', () => {
    expect(detectBeatTimes(silence(1), RATE)).toEqual([]);
    expect(detectBeatTimes(tone(1), RATE)).toEqual([]);
  });

  it('handles empty input and an invalid sample rate', () => {
    expect(detectBeatTimes(new Float32Array(0), RATE)).toEqual([]);
    expect(detectBeatTimes(tone(0.2), 0)).toEqual([]);
  });
});

describe('normalize gains', () => {
  it('boosts a quiet peak up to the target and never attenuates', () => {
    const quiet = new Float32Array([0.1, -0.25, 0.2]);
    expect(peakNormalizeGain(quiet)).toBeCloseTo(Math.pow(10, -1 / 20) / 0.25, 5);
    expect(peakNormalizeGain(new Float32Array([0.9, -0.5]))).toBe(1);
  });

  it('clamps normalization boosts to the sane range', () => {
    const tiny = new Float32Array([1e-4, -2e-4]);
    expect(peakNormalizeGain(tiny)).toBe(8);
    expect(rmsNormalizeGain(new Float32Array(100).fill(0.001), -20)).toBe(8);
  });

  it('computes RMS gain from the overall level', () => {
    expect(rmsNormalizeGain(new Float32Array(100).fill(0.1), -20)).toBeCloseTo(1, 5);
    expect(rmsNormalizeGain(new Float32Array(100).fill(0.05), -20)).toBeCloseTo(2, 5);
  });

  it('guards digital silence', () => {
    expect(peakNormalizeGain(new Float32Array(100))).toBe(1);
    expect(rmsNormalizeGain(new Float32Array(100))).toBe(1);
  });

  it('falls back to the default target for a NaN target', () => {
    const quiet = new Float32Array([0.25]);
    expect(peakNormalizeGain(quiet, NaN)).toBeCloseTo(peakNormalizeGain(quiet), 10);
    expect(rmsNormalizeGain(quiet, NaN)).toBeCloseTo(rmsNormalizeGain(quiet), 10);
  });
});

describe('duckGain', () => {
  it('is unity below (or at) the threshold', () => {
    expect(duckGain(-40, -30, 12)).toBe(1);
    expect(duckGain(-30, -30, 12)).toBe(1);
  });

  it('applies the full attenuation above the threshold', () => {
    expect(duckGain(-20, -30, 12)).toBeCloseTo(Math.pow(10, -12 / 20), 5);
    expect(duckGain(-20, -30, 0)).toBe(1);
  });

  it('is unity for non-finite input', () => {
    expect(duckGain(NaN, -30, 12)).toBe(1);
    expect(duckGain(-20, NaN, 12)).toBe(1);
    expect(duckGain(-20, -30, NaN)).toBe(1);
  });
});

describe('splitAtSilences', () => {
  it('keeps the spans around a silence and walks trimStart at clip speed', () => {
    const result = splitAtSilences({ start: 10, duration: 4, trimStart: 2, speed: 2 }, [{ start: 11, end: 12 }]);
    expect(result.keep).toEqual([
      { start: 10, duration: 1, trimStart: 2 },
      { start: 12, duration: 2, trimStart: 6 },
    ]);
    expect(result.removed).toBeCloseTo(1);
  });

  it('advances the source offset more slowly for slow clips', () => {
    const result = splitAtSilences({ start: 0, duration: 4, trimStart: 1, speed: 0.5 }, [{ start: 1, end: 2 }]);
    expect(result.keep[1]).toEqual({ start: 2, duration: 2, trimStart: 2 });
  });

  it('ignores silences outside the clip and merges overlapping ones', () => {
    const clip = { start: 10, duration: 4, trimStart: 0, speed: 1 };
    expect(splitAtSilences(clip, [{ start: 0, end: 5 }]).keep).toEqual([{ start: 10, duration: 4, trimStart: 0 }]);
    const merged = splitAtSilences(clip, [{ start: 11, end: 12.5 }, { start: 12, end: 13 }]);
    expect(merged.removed).toBeCloseTo(2);
    expect(merged.keep).toHaveLength(2);
  });

  it('keeps the whole clip when there is nothing to cut, and nothing for an empty clip', () => {
    expect(splitAtSilences({ start: 1, duration: 2, trimStart: 0.5, speed: 1 }, [])).toEqual({
      keep: [{ start: 1, duration: 2, trimStart: 0.5 }],
      removed: 0,
    });
    expect(splitAtSilences({ start: 1, duration: 0, trimStart: 0, speed: 1 }, [{ start: 1, end: 2 }])).toEqual({
      keep: [],
      removed: 0,
    });
  });

  it('treats a zero or NaN speed as 1x', () => {
    const result = splitAtSilences({ start: 0, duration: 2, trimStart: 5, speed: 0 }, [{ start: 0, end: 1 }]);
    expect(result.keep).toEqual([{ start: 1, duration: 1, trimStart: 6 }]);
  });
});
