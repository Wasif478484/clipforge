import { forwardRef, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Aspect, Clip, Selection, TextOverlay } from '../types';
import { CANVAS_SIZE } from '../types';
import { clamp, formatTime } from '../util';
import { FilmIcon, PauseIcon, PlayIcon, SkipBackIcon } from '../icons';

interface Props {
  aspect: Aspect;
  playing: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onSeekStart: () => void;
  hasContent: boolean;
  /** Optional on-canvas gizmo wiring; without these the stage renders as before. */
  selection?: Selection;
  clip?: Clip | null;
  text?: TextOverlay | null;
  onChangeClip?: (id: string, patch: Partial<Clip>) => void;
  onChangeText?: (id: string, patch: Partial<TextOverlay>) => void;
}

const RATIO: Record<Aspect, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };

type StageDrag = {
  mode: 'move' | 'scale' | 'rotate';
  target: 'clip' | 'text';
  startClientX: number;
  startClientY: number;
  centerX: number;
  centerY: number;
  frameW: number;
  frameH: number;
  startDistance: number;
  startAngle: number;
  orig: { x: number; y: number; scale: number; rotation: number; size: number };
};

const round = (v: number, digits = 3): number => Math.round(v * 10 ** digits) / 10 ** digits;

const CORNERS = [
  ['tl', 'top-left'],
  ['tr', 'top-right'],
  ['bl', 'bottom-left'],
  ['br', 'bottom-right'],
] as const;

const Stage = forwardRef<HTMLCanvasElement, Props>(function Stage(
  {
    aspect, playing, currentTime, duration, onTogglePlay, onSeekStart, hasContent,
    selection, clip, text, onChangeClip, onChangeText,
  },
  canvasRef,
) {
  const size = CANVAS_SIZE[aspect];
  const ratio = RATIO[aspect];
  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<StageDrag | null>(null);
  // Rendered frame height drives the text gizmo so it matches the canvas's
  // size * H/720 font scaling exactly at any aspect.
  const [frameHeight, setFrameHeight] = useState(0);
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setFrameHeight(entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const beginDrag = (
    e: ReactPointerEvent<HTMLElement>,
    mode: StageDrag['mode'],
    target: StageDrag['target'],
    centerFrac: { x: number; y: number },
    orig: StageDrag['orig'],
  ) => {
    if (e.button !== 0 || !frameRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = frameRef.current.getBoundingClientRect();
    const centerX = rect.left + centerFrac.x * rect.width;
    const centerY = rect.top + centerFrac.y * rect.height;
    dragRef.current = {
      mode, target,
      startClientX: e.clientX, startClientY: e.clientY,
      centerX, centerY, frameW: Math.max(1, rect.width), frameH: Math.max(1, rect.height),
      startDistance: Math.max(8, Math.hypot(e.clientX - centerX, e.clientY - centerY)),
      startAngle: (Math.atan2(e.clientY - centerY, e.clientX - centerX) * 180) / Math.PI,
      orig,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    const o = drag.orig;
    const distance = Math.hypot(e.clientX - drag.centerX, e.clientY - drag.centerY);
    const ratioFromCenter = distance / drag.startDistance;

    if (drag.target === 'clip' && clip && onChangeClip) {
      const tr = clip.transform;
      if (drag.mode === 'move') {
        onChangeClip(clip.id, {
          transform: {
            ...tr,
            x: round(clamp(o.x + (dx / drag.frameW) * 2, -1, 1)),
            y: round(clamp(o.y + (dy / drag.frameH) * 2, -1, 1)),
          },
        });
      } else if (drag.mode === 'scale') {
        onChangeClip(clip.id, { transform: { ...tr, scale: round(clamp(o.scale * ratioFromCenter, 0.1, 3)) } });
      } else {
        const angle = (Math.atan2(e.clientY - drag.centerY, e.clientX - drag.centerX) * 180) / Math.PI;
        let rotation = o.rotation + (angle - drag.startAngle);
        rotation = ((((rotation + 180) % 360) + 360) % 360) - 180;
        if (e.shiftKey) rotation = Math.round(rotation / 15) * 15;
        onChangeClip(clip.id, { transform: { ...tr, rotation: round(rotation, 1) } });
      }
      return;
    }

    if (drag.target === 'text' && text && onChangeText) {
      if (drag.mode === 'move') {
        onChangeText(text.id, {
          x: round(clamp(o.x + dx / drag.frameW, 0, 1)),
          y: round(clamp(o.y + dy / drag.frameH, 0, 1)),
        });
      } else if (drag.mode === 'scale') {
        onChangeText(text.id, { size: Math.round(clamp(o.size * ratioFromCenter, 12, 240)) });
      }
    }
  };

  const endDrag = () => { dragRef.current = null; };

  const moveKeys = (
    e: ReactKeyboardEvent<HTMLElement>,
    target: 'clip' | 'text',
  ) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    let handled = true;
    if (target === 'clip' && clip && onChangeClip) {
      const tr = clip.transform;
      if (e.key === 'ArrowLeft') onChangeClip(clip.id, { transform: { ...tr, x: round(clamp(tr.x - step, -1, 1)) } });
      else if (e.key === 'ArrowRight') onChangeClip(clip.id, { transform: { ...tr, x: round(clamp(tr.x + step, -1, 1)) } });
      else if (e.key === 'ArrowUp') onChangeClip(clip.id, { transform: { ...tr, y: round(clamp(tr.y - step, -1, 1)) } });
      else if (e.key === 'ArrowDown') onChangeClip(clip.id, { transform: { ...tr, y: round(clamp(tr.y + step, -1, 1)) } });
      else handled = false;
    } else if (target === 'text' && text && onChangeText) {
      if (e.key === 'ArrowLeft') onChangeText(text.id, { x: round(clamp(text.x - step, 0, 1)) });
      else if (e.key === 'ArrowRight') onChangeText(text.id, { x: round(clamp(text.x + step, 0, 1)) });
      else if (e.key === 'ArrowUp') onChangeText(text.id, { y: round(clamp(text.y - step, 0, 1)) });
      else if (e.key === 'ArrowDown') onChangeText(text.id, { y: round(clamp(text.y + step, 0, 1)) });
      else handled = false;
    } else handled = false;
    if (handled) e.preventDefault();
  };

  const scaleKeys = (e: ReactKeyboardEvent<HTMLElement>, target: 'clip' | 'text') => {
    const grow = e.key === 'ArrowUp' || e.key === 'ArrowRight';
    const shrink = e.key === 'ArrowDown' || e.key === 'ArrowLeft';
    if (!grow && !shrink) return;
    e.preventDefault();
    if (target === 'clip' && clip && onChangeClip) {
      const scale = clamp(clip.transform.scale + (grow ? 0.05 : -0.05), 0.1, 3);
      onChangeClip(clip.id, { transform: { ...clip.transform, scale: round(scale) } });
    } else if (target === 'text' && text && onChangeText) {
      onChangeText(text.id, { size: Math.round(clamp(text.size + (grow ? 4 : -4), 12, 240)) });
    }
  };

  const rotateKeys = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (!clip || !onChangeClip) return;
    const rotation = clip.transform.rotation;
    const step = e.shiftKey ? 15 : 5;
    if (e.key === 'ArrowLeft') onChangeClip(clip.id, { transform: { ...clip.transform, rotation: round(clamp(rotation - step, -180, 180), 1) } });
    else if (e.key === 'ArrowRight') onChangeClip(clip.id, { transform: { ...clip.transform, rotation: round(clamp(rotation + step, -180, 180), 1) } });
    else if (e.key === 'Home') onChangeClip(clip.id, { transform: { ...clip.transform, rotation: 0 } });
    else return;
    e.preventDefault();
  };

  const renderGizmo = () => {
    if (selection?.type === 'clip' && clip) {
      const tr = clip.transform;
      const editable = Boolean(onChangeClip);
      const geometry = { x: tr.x, y: tr.y, scale: tr.scale, rotation: tr.rotation, size: 0 };
      return (
        <div className="stage-gizmo" onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <div
            className="stage-box clip"
            style={{
              left: `${50 + tr.x * 50}%`, top: `${50 + tr.y * 50}%`,
              width: `${tr.scale * 100}%`, height: `${tr.scale * 100}%`,
              transform: `translate(-50%, -50%) rotate(${tr.rotation}deg)`,
            }}
            tabIndex={editable ? 0 : -1}
            role="group"
            aria-label={`Selected clip ${clip.name}. Arrow keys move.`}
            onPointerDown={editable ? (e) => beginDrag(e, 'move', 'clip', { x: 0.5 + tr.x * 0.5, y: 0.5 + tr.y * 0.5 }, geometry) : undefined}
            onKeyDown={editable ? (e) => moveKeys(e, 'clip') : undefined}
          >
            {editable && (
              <>
                {CORNERS.map(([corner, label]) => (
                  <button
                    key={corner}
                    type="button"
                    className={`stage-handle corner ${corner}`}
                    aria-label={`Scale clip from the ${label} corner. Arrow keys adjust.`}
                    onPointerDown={(e) => beginDrag(e, 'scale', 'clip', { x: 0.5 + tr.x * 0.5, y: 0.5 + tr.y * 0.5 }, geometry)}
                    onKeyDown={(e) => scaleKeys(e, 'clip')}
                  />
                ))}
                <button
                  type="button"
                  className="stage-handle rotate"
                  aria-label="Rotate clip. Arrow keys rotate, Home resets."
                  onPointerDown={(e) => beginDrag(e, 'rotate', 'clip', { x: 0.5 + tr.x * 0.5, y: 0.5 + tr.y * 0.5 }, geometry)}
                  onKeyDown={rotateKeys}
                />
              </>
            )}
          </div>
        </div>
      );
    }

    if (selection?.type === 'text' && text) {
      const editable = Boolean(onChangeText);
      const geometry = { x: text.x, y: text.y, scale: 1, rotation: 0, size: text.size };
      return (
        <div className="stage-gizmo" onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <div
            className="stage-box text"
            style={{
              left: `${text.x * 100}%`, top: `${text.y * 100}%`,
              fontSize: frameHeight > 0 ? `${(text.size / size.h) * frameHeight}px` : undefined,
            }}
            tabIndex={editable ? 0 : -1}
            role="group"
            aria-label={`Selected text overlay. Arrow keys move.`}
            onPointerDown={editable ? (e) => beginDrag(e, 'move', 'text', { x: text.x, y: text.y }, geometry) : undefined}
            onKeyDown={editable ? (e) => moveKeys(e, 'text') : undefined}
          >
            <span className="stage-text-measure" aria-hidden="true">{text.text || 'Text'}</span>
            {editable && CORNERS.map(([corner, label]) => (
              <button
                key={corner}
                type="button"
                className={`stage-handle corner ${corner}`}
                aria-label={`Resize text from the ${label} corner. Arrow keys adjust.`}
                onPointerDown={(e) => beginDrag(e, 'scale', 'text', { x: text.x, y: text.y }, geometry)}
                onKeyDown={(e) => scaleKeys(e, 'text')}
              />
            ))}
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <section className="stage-col">
      <div className="stage-wrap">
        <div
          ref={frameRef}
          className="stage-frame"
          style={{
            aspectRatio: String(ratio),
            height: aspect === '9:16' ? '100%' : undefined,
            width: aspect === '9:16' ? undefined : '100%',
          }}
        >
          <canvas ref={canvasRef} width={size.w} height={size.h} aria-label="Video preview" />
          {renderGizmo()}
          {!hasContent && (
            <div className="stage-hint">
              <div className="empty-tile large"><FilmIcon size={34} strokeWidth={1.5} /></div>
              <div className="stage-hint-copy">
                <b>Nothing on the timeline yet</b>
                <span>Import a file on the left, then click + to add it.</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="transport">
        <button className="icon-btn" onClick={onSeekStart} title="Back to start" aria-label="Back to start">
          <SkipBackIcon size={17} />
        </button>
        <button className="icon-btn primary" onClick={onTogglePlay} title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <PauseIcon size={20} /> : <PlayIcon size={20} style={{ marginLeft: 2 }} />}
        </button>
        <div className="timecode" aria-live="off">
          <b>{formatTime(currentTime)}</b> / {formatTime(duration)}
        </div>
        <div className="spacer" />
        <div className="timecode" style={{ minWidth: 'auto', fontSize: 11 }}>
          canvas {size.w}×{size.h}
        </div>
      </div>
    </section>
  );
});

export default Stage;
