import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { cacheSetBounded } from '../lib/frameRenderer';
import { useMediaLibrary } from '../hooks/useMediaLibrary';
import type { EditorSnapshot } from '../lib/editorSession';
import type { MediaAsset } from '../types';

// The hook only needs these six exports; mocking the whole module keeps the
// real media helpers (and their DOM/browser side effects) out of jsdom.
vi.mock('../media', () => ({
  captureAssetThumb: vi.fn(async () => 'data:image/png;thumb'),
  createMediaElement: vi.fn(() => document.createElement('video')),
  generateSampleImage: vi.fn(),
  generateSampleVideo: vi.fn(),
  probeAsset: vi.fn(),
  revokeAssetUrl: vi.fn(),
}));

// jsdom has neither Web Audio nor blob URLs; the waveform effect only needs a
// constructible context (its fetch/decode path is already failure-tolerant).
vi.stubGlobal('AudioContext', class { decodeAudioData = vi.fn(); });

describe('cacheSetBounded', () => {
  it('evicts the oldest entry once the cache reaches its limit', () => {
    const cache = new Map<string, string>();
    for (let i = 0; i < 5; i++) cacheSetBounded(cache, `k${i}`, `v${i}`, 3);
    expect([...cache.keys()]).toEqual(['k2', 'k3', 'k4']);
  });

  it('overwrites an existing key without evicting', () => {
    const cache = new Map<string, string>([['a', '1'], ['b', '2']]);
    cacheSetBounded(cache, 'a', '3', 2);
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe('3');
    expect(cache.get('b')).toBe('2');
  });
});

describe('useMediaLibrary cache cleanup', () => {
  it('drops the cached thumbnail when its asset is deleted', async () => {
    const asset: MediaAsset = { id: 'a1', name: 'media', kind: 'video', url: 'blob:x', duration: 10 };
    const stateRef = {
      current: { assets: [asset], clips: [], texts: [], duration: 0, trackSettings: {} } as EditorSnapshot,
    };
    const { result } = renderHook(() => useMediaLibrary({
      assets: [asset],
      stateRef,
      mediaEls: { current: new Map() },
      setAssets: vi.fn(),
      setClips: vi.fn(),
      setSelection: vi.fn(),
      disconnectAssetSource: vi.fn(),
      disconnectClipGain: vi.fn(),
      showToast: vi.fn(),
      setMode: vi.fn(),
      setImageSource: vi.fn(),
      setImageName: vi.fn(),
    }));

    await waitFor(() => expect(result.current.thumbs.a1).toBe('data:image/png;thumb'));
    act(() => result.current.handleDeleteAsset('a1'));
    expect(result.current.thumbs.a1).toBeUndefined();
  });
});
