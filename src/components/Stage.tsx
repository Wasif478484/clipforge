import { forwardRef, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Aspect, Clip, Selection, TextOverlay } from '../types';
import { CANVAS_SIZE } from '../types';
import { clamp, formatTime } from '../util';
import { FilmIcon, PauseIcon, PlayIcon, SkipBackIcon } from '../icons';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

interface Props {
  aspect: Aspect;
  playing: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onSeekStart: () => void;
  hasContent: boolean;
  /** Backing-store scale for the visible preview (1, 0.5, 0.25). Export stays full-res. */
  previewScale?: number;
  onPreviewScaleChange?: (scale: number) => void;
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

const CORNER_POS: Record<(typeof CORNERS)[number][0], string> = {
  tl: 'left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize',
  tr: 'right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize',
  bl: 'left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize',
  br: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize',
};

const HANDLE = 'pointer-events-auto absolute size-[11px] touch-none rounded-[2px] border-[1.5px] border-accent bg-surface-1 p-0 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

const Stage = forwardRef<HTMLCanvasElement, Props>(function Stage(
  {
    aspect, playing, currentTime, duration, onTogglePlay, onSeekStart, hasContent,
    previewScale = 1, onPreviewScaleChange,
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

  const GIZMO = 'pointer-events-none absolute inset-0 z-[3] touch-none';
  const BOX = 'pointer-events-auto absolute cursor-move touch-none rounded-[2px] border-[1.5px] border-accent shadow-[0_0_0_1px_rgb(0_0_0/0.45),0_0_0_4px_var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

  const renderGizmo = () => {
    if (selection?.type === 'clip' && clip) {
      const tr = clip.transform;
      const editable = Boolean(onChangeClip);
      const geometry = { x: tr.x, y: tr.y, scale: tr.scale, rotation: tr.rotation, size: 0 };
      return (
        <div className={GIZMO} onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <div
            className={cn(BOX, 'border-solid')}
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
                    className={cn(HANDLE, CORNER_POS[corner])}
                    aria-label={`Scale clip from the ${label} corner. Arrow keys adjust.`}
                    onPointerDown={(e) => beginDrag(e, 'scale', 'clip', { x: 0.5 + tr.x * 0.5, y: 0.5 + tr.y * 0.5 }, geometry)}
                    onKeyDown={(e) => scaleKeys(e, 'clip')}
                  />
                ))}
                <button
                  type="button"
                  className={cn(HANDLE, 'left-1/2 top-[-26px] size-[13px] -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full after:absolute after:left-1/2 after:top-full after:h-4 after:w-[1.5px] after:-translate-x-1/2 after:bg-accent active:cursor-grabbing')}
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
        <div className={GIZMO} onPointerMove={handlePointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <div
            className={cn(BOX, 'whitespace-pre border-dashed px-[5px] py-0.5 -translate-x-1/2 -translate-y-1/2')}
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
            <span className="block invisible font-extrabold leading-[1.18]" aria-hidden="true">{text.text || 'Text'}</span>
            {editable && CORNERS.map(([corner, label]) => (
              <button
                key={corner}
                type="button"
                className={cn(HANDLE, CORNER_POS[corner])}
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
    <section className="flex min-w-0 flex-col bg-canvas max-[720px]:min-h-[42vh]">
      <div className="relative flex min-h-0 flex-1 items-center justify-center p-5">
        <div
          ref={frameRef}
          className="relative max-h-full max-w-full overflow-visible rounded-lg border border-hairline-strong bg-black"
          style={{
            aspectRatio: String(ratio),
            height: aspect === '9:16' ? '100%' : undefined,
            width: aspect === '9:16' ? undefined : '100%',
          }}
        >
          <canvas ref={canvasRef} width={Math.round(size.w * previewScale)} height={Math.round(size.h * previewScale)} aria-label="Video preview" className="block size-full rounded-[inherit]" />
          {renderGizmo()}
          {!hasContent && (
            <div className="absolute inset-0 z-[2] flex flex-col items-center justify-center gap-3.5 text-center">
              <div className="grid size-[74px] place-items-center rounded-lg border border-dashed border-accent/30 bg-accent/10 text-accent"><FilmIcon size={34} strokeWidth={1.5} /></div>
              <div className="flex max-w-[360px] flex-col gap-1">
                <b className="text-[14px] font-extrabold text-ink">Nothing on the timeline yet</b>
                <span className="text-[12px] leading-relaxed text-ink-muted">Import a file on the left, then click + to add it.</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="z-[5] flex h-[62px] items-center gap-2.5 border-t border-hairline bg-surface-1 px-[18px] tabular-nums">
        <Button variant="ghost" size="icon" className="size-9" onClick={onSeekStart} title="Back to start" aria-label="Back to start">
          <SkipBackIcon size={17} />
        </Button>
        <Button size="icon" className="size-12 rounded-[14px]" onClick={onTogglePlay} title={playing ? 'Pause (Space)' : 'Play (Space)'} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <PauseIcon size={20} /> : <PlayIcon size={20} style={{ marginLeft: 2 }} />}
        </Button>
        <div className="font-mono text-[12.5px] tracking-[0.05em] text-ink-subtle" aria-live="off">
          <b className="text-accent">{formatTime(currentTime)}</b> / {formatTime(duration)}
        </div>
        <div className="flex-1" />
        {onPreviewScaleChange && (
          <div className="flex items-center gap-0.5 rounded-full border border-hairline-strong bg-surface-2 p-0.5" role="group" aria-label="Preview quality">
            {([['Full', 1], ['1/2', 0.5], ['1/4', 0.25]] as const).map(([label, scale]) => (
              <button key={label} onClick={() => onPreviewScaleChange(scale)} aria-pressed={previewScale === scale}
                className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold text-ink-muted transition-colors hover:text-ink', previewScale === scale && 'bg-accent text-on-accent hover:text-on-accent')}>
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="font-mono text-[11px] text-ink-subtle">
          canvas {size.w}×{size.h}
        </div>
      </div>
    </section>
  );
});

export default Stage;
