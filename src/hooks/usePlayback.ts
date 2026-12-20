import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Caption } from '../types';
import type { EditorSnapshot, MediaElements } from '../lib/editorSession';
import type { RenderFrameOptions } from '../lib/frameRenderer';
import { renderFrame } from '../lib/frameRenderer';
import { clamp } from '../util';

interface Options {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  mediaEls: RefObject<MediaElements>;
  stateRef: RefObject<EditorSnapshot>;
  currentTimeRef: RefObject<number>;
  playingRef: RefObject<boolean>;
  exportRecorderRef: RefObject<MediaRecorder | null>;
  exportCanvasRef: RefObject<HTMLCanvasElement | null>;
  exportDestRef: RefObject<MediaStreamAudioDestinationNode | null>;
  setExportProgress: Dispatch<SetStateAction<number | null>>;
  captions: Caption[];
  applyGains: (t: number) => void;
  ensureAudioGraph: () => AudioContext;
  syncAudioGraph: () => void;
  showToast: (message: string) => void;
}

/**
 * Transport: playhead state, the requestAnimationFrame loop, and keeping the
 * backing media elements in sync with the timeline while playing.
 */
export function usePlayback({
  canvasRef, mediaEls, stateRef, currentTimeRef, playingRef,
  exportRecorderRef, exportCanvasRef, exportDestRef, setExportProgress, captions,
  applyGains, ensureAudioGraph, syncAudioGraph, showToast,
}: Options) {
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rafRef = useRef(0);
  const startStampRef = useRef(0);
  const startOffsetRef = useRef(0);
  const lastUiTimeRef = useRef(-1);

  /** Marshals the renderer options; the caller still owns the canvas choice. */
  const frameOptions = useCallback((canvas: HTMLCanvasElement, t: number): RenderFrameOptions => ({
    canvas,
    t,
    mediaEls: mediaEls.current,
    state: {
      clips: stateRef.current.clips,
      texts: stateRef.current.texts,
      captions,
      assets: stateRef.current.assets,
      trackSettings: stateRef.current.trackSettings,
    },
  }), [captions, mediaEls, stateRef]);

  const syncPlayback = useCallback((t: number, isPlaying: boolean) => {
    for (const clip of stateRef.current.clips) {
      const asset = stateRef.current.assets.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind === 'image') continue;
      const el = mediaEls.current.get(clip.assetId);
      if (!el || el instanceof HTMLImageElement) continue;

      const active = t >= clip.start && t < clip.start + clip.duration;
      const elapsed = t - clip.start;
      // Reversed clips map source time from the clip's end. Audio elements
      // cannot play backwards, so only video is seeked in reverse.
      const reverse = clip.reversed === true && el instanceof HTMLVideoElement;
      const sourceElapsed = reverse ? Math.max(0, clip.duration - elapsed) : elapsed;
      const target = clip.trimStart + sourceElapsed * clip.speed;
      // never seek past the source media (speed may have been changed mid-trim)
      const maxTarget = Math.max(0, asset.duration - 0.05);
      const clampedTarget = Math.min(target, maxTarget);
      if (active) {
        if (reverse) {
          // Reverse works by seeking backwards frame by frame; a forward-playing
          // element would fight the seeks, so keep it paused.
          if (!el.paused) el.pause();
          if (Math.abs(el.currentTime - clampedTarget) > 0.05) el.currentTime = clampedTarget;
        } else {
          if (Math.abs(el.currentTime - clampedTarget) > 0.35) el.currentTime = clampedTarget;
          if (isPlaying) { if (el.paused) void el.play().catch(() => undefined); }
          else if (!el.paused) el.pause();
        }
      } else if (!el.paused) {
        el.pause();
      }
    }
  }, [mediaEls, stateRef]);

  const drawAndSync = useCallback((t: number, isPlaying: boolean) => {
    const stage = canvasRef.current;
    // A realtime export records the full-resolution export canvas, not the
    // (possibly downscaled) preview; mirror it onto the stage so the user sees it.
    const exportCanvas = exportRecorderRef.current ? exportCanvasRef.current : null;
    if (exportCanvas) {
      renderFrame(frameOptions(exportCanvas, t));
      const ctx = stage?.getContext('2d');
      if (stage && ctx) {
        ctx.clearRect(0, 0, stage.width, stage.height);
        ctx.drawImage(exportCanvas, 0, 0, stage.width, stage.height);
      }
    } else if (stage) {
      renderFrame(frameOptions(stage, t));
    }
    syncPlayback(t, isPlaying);
    applyGains(t);
  }, [canvasRef, exportCanvasRef, exportRecorderRef, frameOptions, syncPlayback, applyGains]);

  const finishPlayback = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    playingRef.current = false;
    setPlaying(false);
    drawAndSync(stateRef.current.duration, false);
    const recorder = exportRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, [drawAndSync, playingRef, exportRecorderRef, stateRef]);

  const tick = useCallback(function tick() {
    if (!canvasRef.current) { finishPlayback(); return; } // editor unmounted mid-export
    const dur = stateRef.current.duration;
    const elapsed = (performance.now() - startStampRef.current) / 1000;
    const t = Math.min(startOffsetRef.current + elapsed, dur);
    currentTimeRef.current = t;
    if (t >= dur || t - lastUiTimeRef.current >= 0.1) {
      lastUiTimeRef.current = t;
      setCurrentTime(t);
    }
    drawAndSync(t, true);
    if (exportDestRef.current && dur > 0) {
      setExportProgress((prev) => {
        const next = t / dur;
        return prev === null ? prev : Math.max(prev, next);
      });
    }
    if (t >= dur) {
      finishPlayback();
      return;
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [canvasRef, stateRef, currentTimeRef, drawAndSync, exportDestRef, setExportProgress, finishPlayback]);

  const seek = useCallback((t: number) => {
    const clamped = clamp(t, 0, stateRef.current.duration);
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    if (playingRef.current) {
      cancelAnimationFrame(rafRef.current);
      startOffsetRef.current = clamped;
      startStampRef.current = performance.now();
      rafRef.current = requestAnimationFrame(tick);
    } else {
      drawAndSync(clamped, false);
    }
  }, [stateRef, currentTimeRef, playingRef, tick, drawAndSync]);

  const play = useCallback(() => {
    if (stateRef.current.duration <= 0) {
      showToast('Add something to the timeline first.');
      return;
    }
    ensureAudioGraph();
    syncAudioGraph();
    if (currentTimeRef.current >= stateRef.current.duration - 0.01) currentTimeRef.current = 0;
    startOffsetRef.current = currentTimeRef.current;
    startStampRef.current = performance.now();
    playingRef.current = true;
    setPlaying(true);
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(tick);
  }, [stateRef, currentTimeRef, playingRef, ensureAudioGraph, syncAudioGraph, showToast, tick]);

  const pause = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    playingRef.current = false;
    setPlaying(false);
    drawAndSync(currentTimeRef.current, false);
    const recorder = exportRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, [currentTimeRef, playingRef, exportRecorderRef, drawAndSync]);

  const togglePlay = useCallback(() => {
    if (playingRef.current) pause();
    else play();
  }, [playingRef, pause, play]);

  /** Cancel the loop without redrawing (export/share/reset paths). */
  const cancel = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    playingRef.current = false;
  }, [playingRef]);

  const stop = useCallback(() => {
    cancel();
    setPlaying(false);
  }, [cancel]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  return { currentTime, playing, setCurrentTime, seek, play, pause, togglePlay, stop, cancel, drawAndSync, frameOptions };
}
