import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Clip, MediaAsset } from '../types';
import type { EditorSnapshot, MediaElements } from '../lib/editorSession';
import { interpolateKeyframes } from '../lib/render';

interface Options {
  stateRef: RefObject<EditorSnapshot>;
  mediaEls: RefObject<MediaElements>;
  currentTimeRef: RefObject<number>;
  clips: Clip[];
  assets: MediaAsset[];
}

/**
 * Web Audio graph for preview + real-time export: one source node per media
 * asset, one gain node per clip, a master bus and the export destination.
 */
export function useAudioGraph({ stateRef, mediaEls, currentTimeRef, clips, assets }: Options) {
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const sourceByAsset = useRef(new Map<string, MediaElementAudioSourceNode>());
  const gainByClip = useRef(new Map<string, GainNode>());

  const ensureAudioGraph = useCallback((): AudioContext => {
    if (!audioCtxRef.current) {
      const AC = window.AudioContext
        ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 1;
      master.connect(ctx.destination);
      audioCtxRef.current = ctx;
      masterGainRef.current = master;
    }
    if (audioCtxRef.current.state === 'suspended') void audioCtxRef.current.resume();
    return audioCtxRef.current;
  }, []);

  /** Create/reuse one GainNode per clip, wired asset source → clip gain → master bus. */
  const syncAudioGraph = useCallback(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const master = masterGainRef.current;
    if (!master) return;

    const seen = new Set<string>();
    for (const clip of stateRef.current.clips) {
      const asset = stateRef.current.assets.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind === 'image') continue;
      const el = mediaEls.current.get(clip.assetId);
      if (!el || el instanceof HTMLImageElement) continue;

      let source = sourceByAsset.current.get(clip.assetId);
      if (!source) {
        source = ctx.createMediaElementSource(el);
        sourceByAsset.current.set(clip.assetId, source);
      }

      if (!gainByClip.current.has(clip.id)) {
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, ctx.currentTime);
        source.connect(gain);
        gain.connect(master);
        gainByClip.current.set(clip.id, gain);
      }
      seen.add(clip.id);
    }
    for (const [id, gain] of [...gainByClip.current]) {
      if (!seen.has(id)) {
        gain.disconnect();
        gainByClip.current.delete(id);
      }
    }
  }, [stateRef, mediaEls]);

  const applyGains = useCallback((t: number) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const clip of stateRef.current.clips) {
      const gain = gainByClip.current.get(clip.id);
      if (!gain) continue;
      const active = t >= clip.start && t < clip.start + clip.duration;
      let vol = active && !clip.muted && !stateRef.current.trackSettings[clip.trackId]?.muted ? clip.volume : 0;
      if (active && !clip.muted) {
        const elapsed = t - clip.start;
        const remaining = clip.start + clip.duration - t;
        vol *= Math.max(0, interpolateKeyframes(clip.keyframes?.volume, elapsed, 1));
        if (clip.volumeFadeIn > 0 && elapsed < clip.volumeFadeIn) {
          vol *= Math.max(0, elapsed / clip.volumeFadeIn);
        }
        if (clip.volumeFadeOut > 0 && remaining < clip.volumeFadeOut) {
          vol *= Math.max(0, remaining / clip.volumeFadeOut);
        }
      }
      gain.gain.setTargetAtTime(vol, now, 0.03);
    }
  }, [stateRef]);

  useEffect(() => {
    syncAudioGraph();
    applyGains(currentTimeRef.current);
  }, [clips, assets, syncAudioGraph, applyGains, currentTimeRef]);

  const disconnectClipGain = useCallback((clipId: string) => {
    const gain = gainByClip.current.get(clipId);
    if (!gain) return;
    try { gain.disconnect(); } catch { /* noop */ }
    gainByClip.current.delete(clipId);
  }, []);

  const disconnectAssetSource = useCallback((assetId: string) => {
    const source = sourceByAsset.current.get(assetId);
    if (!source) return;
    try { source.disconnect(); } catch { /* noop */ }
    sourceByAsset.current.delete(assetId);
  }, []);

  /** Detach every source + gain but keep the AudioContext (project reset). */
  const resetAudioGraph = useCallback(() => {
    for (const [, gain] of gainByClip.current) { try { gain.disconnect(); } catch { /* noop */ } }
    gainByClip.current.clear();
    for (const [, source] of sourceByAsset.current) { try { source.disconnect(); } catch { /* noop */ } }
    sourceByAsset.current.clear();
  }, []);

  /** Tear the graph down and close the context for good (editor unmount). */
  const closeAudioGraph = useCallback(() => {
    for (const [, source] of sourceByAsset.current) { try { source.disconnect(); } catch { /* noop */ } }
    for (const [, gain] of gainByClip.current) { try { gain.disconnect(); } catch { /* noop */ } }
    sourceByAsset.current.clear();
    gainByClip.current.clear();
    void audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
  }, []);

  useEffect(() => () => closeAudioGraph(), [closeAudioGraph]);

  return {
    ensureAudioGraph,
    syncAudioGraph,
    applyGains,
    masterGainRef,
    disconnectClipGain,
    disconnectAssetSource,
    resetAudioGraph,
    closeAudioGraph,
  };
}
