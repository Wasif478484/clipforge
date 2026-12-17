// The frame renderer: the deep compositor module. One call renders a whole
// frame (clips, transitions, keyframes, chroma/mask, text + captions) onto
// a canvas at time `t`. Shared state (filter cache, offscreen canvases) is
// module-private. Extracted from App.tsx's drawFrame - behavior identical.
import type { Caption, CaptionPreset, Clip, MediaAsset, TextOverlay, TrackSettingsMap } from '../types';
import { CAPTION_PRESETS, activeWordIndex, captionWords, wordTimeSlice } from './captions';
import { applyChromaKey, applyClipMask, getSharedCanvas, interpolateKeyframes } from './render';

interface FrameState {
  clips: Clip[];
  texts: TextOverlay[];
  captions: Caption[];
  assets: MediaAsset[];
  trackSettings: TrackSettingsMap;
}

export interface RenderFrameOptions {
  canvas: HTMLCanvasElement;
  t: number;
  state: FrameState;
  mediaEls: Map<string, HTMLAudioElement | HTMLImageElement | HTMLVideoElement>;
}

// Reused per filter string - canvas `filter` parsing is expensive.
const filterCache = new Map<string, string>();
const FILTER_CACHE_LIMIT = 200;

/** Bounded FIFO insert: the oldest entry is evicted at the limit. */
export function cacheSetBounded(cache: Map<string, string>, key: string, value: string, limit: number): void {
  if (!cache.has(key) && cache.size >= limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** Composite the whole timeline onto `canvas` at time `t`.
 *  Pure with respect to the passed state: no zustand, no refs. */
export function renderFrame(opts: RenderFrameOptions): void {
  const { canvas, state, mediaEls, t } = opts;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const { clips: clipList, texts: textList, captions, assets: assetList } = state;
    const canvasBg = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || 'black';
    ctx.fillStyle = canvasBg;
    ctx.fillRect(0, 0, W, H);
    const filterFor = (filter: Clip['filter']): string => {
      const filterKey = `${filter.brightness}|${filter.contrast}|${filter.saturation}|${filter.hue}|${filter.blur}|${filter.sepia}|${filter.grayscale}`;
      let filterValue = filterCache.get(filterKey);
      if (!filterValue) {
        filterValue = `brightness(${filter.brightness}) contrast(${filter.contrast}) saturate(${filter.saturation}) hue-rotate(${filter.hue}deg) blur(${filter.blur}px) sepia(${filter.sepia}) grayscale(${filter.grayscale})`;
        cacheSetBounded(filterCache, filterKey, filterValue, FILTER_CACHE_LIMIT);
      }
      return filterValue;
    };
    // Composite `el` for `clip` onto ctx. `dx` = transition slide offset,
    // `elapsed` = seconds into the clip (drives scale keyframes).
    const drawRaw = (clip: Clip, el: HTMLVideoElement | HTMLImageElement, dx: number, elapsed: number) => {
      const ready = el instanceof HTMLImageElement
        ? el.complete && el.naturalWidth > 0
        : el instanceof HTMLVideoElement && el.readyState >= 2;
      if (!ready) return;
      const iw = el instanceof HTMLImageElement ? el.naturalWidth : el.videoWidth;
      const ih = el instanceof HTMLImageElement ? el.naturalHeight : el.videoHeight;
      if (!iw || !ih) return;
      // Live playback only corrects drift; keep the element's rate in step
      // with the clip so sped-up footage doesn't stutter between seeks.
      if (el instanceof HTMLVideoElement) {
        const rate = Math.max(0.25, Math.min(4, clip.speed || 1));
        if (el.playbackRate !== rate) el.playbackRate = rate;
      }
      const tr = clip.transform;
      const fitScale = clip.fit === 'cover' ? Math.max(W / iw, H / ih) : Math.min(W / iw, H / ih);
      const scale = fitScale * tr.scale * Math.max(0.01, interpolateKeyframes(clip.keyframes?.scale, elapsed, 1));
      // Auto-reframe writes pan keyframes on x; without them this is tr.x exactly.
      const cx = W / 2 + interpolateKeyframes(clip.keyframes?.x, elapsed, tr.x) * (W / 2) + dx;
      const cy = H / 2 + tr.y * (H / 2);
      const compose = (target: CanvasRenderingContext2D, img: CanvasImageSource, sw: number, sh: number, k: number) => {
        target.save();
        target.translate(cx, cy);
        if (tr.rotation) target.rotate((tr.rotation * Math.PI) / 180);
        target.scale(tr.flipH ? -k : k, k);
        target.filter = filterFor(clip.filter);
        target.drawImage(img, -sw / 2, -sh / 2, sw, sh);
        target.filter = 'none';
        target.restore();
      };
      // Blend mode is part of drawRaw's own save/restore so the caller's
      // globalAlpha and any transition ctx.clip() survive untouched.
      ctx.save();
      ctx.globalCompositeOperation = clip.blendMode === 'normal' ? 'source-over' : clip.blendMode;
      if (!clip.chroma.enabled && clip.mask.type === 'none') {
        // Fast path: straight onto the composite canvas.
        compose(ctx, el, iw, ih, scale);
        ctx.restore();
        return;
      }
      // Buffer path: chroma key and/or mask operate on the fitted frame in
      // source space on a shared offscreen canvas, then the result is
      // composed with the user transform. Grading happens at composite time
      // so the key is computed on ungraded pixels.
      const buf = getSharedCanvas('clip', W, H);
      const bctx = buf.getContext('2d');
      if (!bctx) { ctx.restore(); return; }
      bctx.setTransform(1, 0, 0, 1, 0, 0);
      bctx.clearRect(0, 0, W, H);
      bctx.drawImage(el, (W - iw * fitScale) / 2, (H - ih * fitScale) / 2, iw * fitScale, ih * fitScale);
      if (clip.chroma.enabled) applyChromaKey(bctx, clip.chroma);
      if (clip.mask.type !== 'none') applyClipMask(buf, clip.mask);
      compose(ctx, buf, W, H, tr.scale);
      ctx.restore();
    };
    for (const trackId of ['v1', 'v2']) {
      const active = clipList
        .filter((c) => c.trackId === trackId && !state.trackSettings[c.trackId]?.hidden && t >= c.start && t < c.start + c.duration)
        .sort((a, b) => a.start - b.start);
      const drawn = new Set<string>();
      const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
      for (const clip of active) {
        if (drawn.has(clip.id)) continue;
        const elapsed = t - clip.start;
        const remaining = clip.start + clip.duration - t;
        if (clip.isAdjustment) {
          drawn.add(clip.id);
          // Grade the composite so far by redrawing it through the filter.
          // At globalAlpha < 1 this blends graded over ungraded, a soft strength.
          const alpha = clamp01(interpolateKeyframes(clip.keyframes?.opacity, elapsed, 1))
            * (clip.fadeIn > 0 ? clamp01(elapsed / clip.fadeIn) : 1)
            * (clip.fadeOut > 0 ? clamp01(remaining / clip.fadeOut) : 1);
          const snapshot = alpha > 0 ? getSharedCanvas('clip', W, H) : null;
          const sctx = snapshot?.getContext('2d');
          if (snapshot && sctx) {
            sctx.setTransform(1, 0, 0, 1, 0, 0);
            sctx.clearRect(0, 0, W, H);
            sctx.drawImage(canvas, 0, 0);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.filter = filterFor(clip.filter);
            ctx.drawImage(snapshot, 0, 0);
            ctx.restore();
          }
          continue;
        }
        const asset = assetList.find((a) => a.id === clip.assetId);
        if (!asset) continue;
        const el = mediaEls.get(clip.assetId);
        if (!el || el instanceof HTMLAudioElement) continue;
        const pic = el as HTMLVideoElement | HTMLImageElement;
        // Transition windows default to 0.35 s; a visual fade field overrides them.
        const inDur = clip.fadeIn > 0 ? clip.fadeIn : 0.35;
        const outDur = clip.fadeOut > 0 ? clip.fadeOut : 0.35;
        const inP = clamp01(elapsed / inDur);
        const outP = clamp01(remaining / outDur);
        const outgoingClip = () => active.find(
          (c) => c.id !== clip.id && !drawn.has(c.id) && c.start < clip.start && c.start + c.duration > t,
        );
        // The visual fade fields apply on their own; a bare 'fade' transition
        // keeps the legacy 0.35 s fade.
        const crossBlend = clip.transitionIn === 'crossfade' || clip.transitionIn === 'dissolve';
        const fadeInAlpha = clip.fadeIn > 0
          ? clamp01(elapsed / clip.fadeIn)
          : clip.transitionIn !== 'none' && !crossBlend && elapsed < inDur ? inP : 1;
        const fadeOutAlpha = clip.fadeOut > 0
          ? clamp01(remaining / clip.fadeOut)
          : clip.transitionOut === 'fade' && remaining < outDur ? outP : 1;
        const keyOpacity = clamp01(interpolateKeyframes(clip.keyframes?.opacity, elapsed, 1));

        // Crossfade / dissolve: blend the outgoing clip (same track, started
        // earlier, still covering t) with the incoming one.
        if (crossBlend && elapsed < inDur) {
          const outgoing = outgoingClip();
          if (outgoing) {
            const oAsset = assetList.find((a) => a.id === outgoing.assetId);
            const oEl = oAsset ? (mediaEls.get(outgoing.assetId) as HTMLVideoElement | HTMLImageElement | undefined) : undefined;
            if (oEl) {
              drawn.add(outgoing.id);
              ctx.save();
              ctx.globalAlpha = Math.max(0, 1 - inP);
              drawRaw(outgoing, oEl, 0, t - outgoing.start);
              ctx.restore();
            }
          }
          drawn.add(clip.id);
          ctx.save();
          ctx.globalAlpha = clamp01(inP * fadeOutAlpha);
          drawRaw(clip, pic, 0, elapsed);
          ctx.restore();
          continue;
        }

        let dx = 0;
        let transform: { type: 'wipe' | 'push' | 'zoom'; p: number } | null = null;
        if (clip.transitionIn !== 'none' && elapsed < inDur) {
          const p = inP;
          if (clip.transitionIn === 'slide') {
            dx = (1 - p) * (W * 0.12);
          } else if (clip.transitionIn === 'wipe-left') {
            transform = { type: 'wipe', p };
          } else if (clip.transitionIn === 'push-up') {
            transform = { type: 'push', p };
          } else if (clip.transitionIn === 'zoom-in') {
            transform = { type: 'zoom', p };
          }
        }
        drawn.add(clip.id);
        ctx.save();
        ctx.globalAlpha = clamp01(keyOpacity * fadeInAlpha * fadeOutAlpha);
        if (transform) {
          if (transform.type === 'wipe') {
            // wipe-left: the incoming clip is revealed from the right edge leftwards.
            const revealed = W * transform.p;
            ctx.beginPath();
            ctx.rect(W - revealed, 0, revealed, H);
            ctx.clip();
            dx = (1 - transform.p) * (W * 0.08);
          } else if (transform.type === 'push') {
            // push-up: incoming slides from the bottom, outgoing pushed up off-frame
            const outgoing = outgoingClip();
            if (outgoing) {
              const oAsset = assetList.find((a) => a.id === outgoing.assetId);
              const oEl = oAsset ? (mediaEls.get(outgoing.assetId) as HTMLVideoElement | HTMLImageElement | undefined) : undefined;
              if (oEl) {
                drawn.add(outgoing.id);
                const off = (1 - transform.p) * H * 0.25;
                ctx.save();
                ctx.globalAlpha = 1;
                ctx.translate(0, -off);
                drawRaw(outgoing, oEl, 0, t - outgoing.start);
                ctx.restore();
              }
            }
            ctx.save();
            // Stay opaque while moving; only an explicit out-fade dims it.
            ctx.globalAlpha = clamp01(keyOpacity * fadeOutAlpha);
            const rise = (1 - transform.p) * H * 0.6;
            ctx.translate(0, rise);
            drawRaw(clip, pic, 0, elapsed);
            ctx.restore();
            continue;
          } else if (transform.type === 'zoom') {
            // zoom-in: scale 1.25 → 1 while fading in
            const s = 1 + (1 - transform.p) * 0.25;
            ctx.translate(W / 2, H / 2);
            ctx.scale(s, s);
            ctx.translate(-W / 2, -H / 2);
          }
        }
        drawRaw(clip, pic, dx, elapsed);
        ctx.restore();
      }
    }
    for (const overlay of textList) {
      if (t < overlay.start || t >= overlay.start + overlay.duration) continue;
      const progress = (t - overlay.start) / overlay.duration;
      const scale = H / 720;
      const size = overlay.size * scale;
      const lineHeight = size * 1.18;
      let x = overlay.x * W;
      let y = overlay.y * H;
      let alpha = 1;
      let textScale = 1;
      const anim = overlay.animation ?? 'none';
      if (anim === 'fade') {
        if (progress < 0.15) alpha = progress / 0.15;
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'slide-up') {
        if (progress < 0.2) { const p = progress / 0.2; alpha = p; y += (1 - p) * 40; }
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'slide-left') {
        if (progress < 0.2) { const p = progress / 0.2; alpha = p; x += (1 - p) * 60; }
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'pop') {
        if (progress < 0.15) {
          const p = progress / 0.15;
          alpha = p;
          // overshoot: 0.6 → 1.1 → 1 across the window
          textScale = p < 0.6 ? 0.6 + (p / 0.6) * 0.5 : 1.1 - ((p - 0.6) / 0.4) * 0.1;
        }
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'bounce') {
        if (progress < 0.25) { const p = progress / 0.25; alpha = Math.min(1, p * 2); y -= Math.sin(p * Math.PI) * 30; }
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'scale-in') {
        if (progress < 0.2) { const p = progress / 0.2; alpha = p; textScale = 0.5 + p * 0.5; }
        if (progress > 0.85) alpha = (1 - progress) / 0.15;
      } else if (anim === 'glitch') {
        if (progress < 0.1) alpha = progress / 0.1;
        if (progress > 0.9) alpha = (1 - progress) / 0.1;
        x += (Math.random() - 0.5) * (progress < 0.3 ? 4 : 0);
      } else if (anim === 'neon-flicker') {
        if (progress < 0.3) alpha = Math.random() > 0.3 ? 1 : 0.3;
        else alpha = 1;
        if (progress > 0.9) alpha = (1 - progress) / 0.1;
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      if (textScale !== 1) {
        ctx.translate(x, y);
        ctx.scale(textScale, textScale);
        ctx.translate(-x, -y);
      }
      ctx.font = `800 ${size}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2, size * 0.16);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.62)';
      ctx.fillStyle = overlay.color;
      let displayText = overlay.text;
      if (anim === 'typewriter') {
        const chars = Math.floor(progress * overlay.text.length);
        displayText = overlay.text.slice(0, chars);
      } else if (anim === 'word-reveal') {
        const words = overlay.text.split(' ');
        const visibleWords = Math.floor(progress * words.length);
        displayText = words.slice(0, visibleWords).join(' ');
      }
      const displayLines = displayText.split('\n');
      displayLines.forEach((line: string, i: number) => {
        const ly = y + (i - (displayLines.length - 1) / 2) * lineHeight;
        ctx.strokeText(line, x, ly);
        ctx.fillText(line, x, ly);
      });
      ctx.restore();
    }
    for (const caption of captions) {
      if (t < caption.start || t >= caption.start + caption.duration) continue;
      const preset = caption.preset ?? 'plain';
      if (preset !== 'plain') {
        drawPresetCaption(ctx, caption, preset, t, W, H);
        continue;
      }
      const scale = H / 720;
      const lines = caption.text.split('\n');
      ctx.save();
      ctx.font = `700 ${Math.max(18, 30 * scale)}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lineHeight = 38 * scale;
      const boxWidth = Math.min(W * 0.88, Math.max(...lines.map((line) => ctx.measureText(line).width)) + 36 * scale);
      const boxHeight = lines.length * lineHeight + 20 * scale;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillRect((W - boxWidth) / 2, H - boxHeight - 36 * scale, boxWidth, boxHeight);
      ctx.fillStyle = '#fff';
      lines.forEach((line, index) => ctx.fillText(line, W / 2, H - boxHeight / 2 - 36 * scale + index * lineHeight));
      ctx.restore();
    }
}

/** Theme color from CSS vars, like the renderer's --canvas read. */
function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Rounded-rect path via arcTo so it works without ctx.roundRect. */
function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Scale bounce for the active word: 1.35 at the slice start, decaying to 1. */
function popScale(caption: Caption, wordCount: number, index: number, t: number): number {
  const slice = wordTimeSlice(index, wordCount, caption.start, caption.duration);
  const span = slice.end - slice.start;
  if (!(span > 0)) return 1;
  const progress = Math.max(0, Math.min(1, (t - slice.start) / span));
  return 1 + 0.35 * Math.max(0, 1 - progress * 2.5);
}

/**
 * Preset caption rendering, word by word. Captions carry no per-word
 * timestamps, so words share the caption's duration proportionally.
 */
function drawPresetCaption(
  ctx: CanvasRenderingContext2D,
  caption: Caption,
  preset: CaptionPreset,
  t: number,
  W: number,
  H: number,
): void {
  const style = CAPTION_PRESETS[preset].style;
  const scale = H / 720;
  const size = Math.max(18, 30 * scale);
  const lineHeight = 38 * scale;
  const text = style.uppercase ? caption.text.toUpperCase() : caption.text;
  const lines = text.split('\n');
  ctx.save();
  ctx.font = `${style.weight} ${size}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  const boxWidth = Math.min(W * 0.88, Math.max(...lines.map((line) => ctx.measureText(line).width)) + 36 * scale);
  const boxHeight = lines.length * lineHeight + 20 * scale;
  const boxTop = H - boxHeight - 36 * scale;
  if (style.bg === 'box') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect((W - boxWidth) / 2, boxTop, boxWidth, boxHeight);
  } else if (style.bg === 'pill') {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    roundedRectPath(ctx, (W - boxWidth) / 2, boxTop, boxWidth, boxHeight, boxHeight / 2);
    ctx.fill();
  }

  const words = captionWords(text);
  const active = activeWordIndex(words.length, caption.start, caption.duration, t);
  const baseFill = style.fill === 'accent' ? themeColor('--accent', 'white') : 'white';
  const accentFill = themeColor('--accent', 'white');
  const spaceWidth = ctx.measureText(' ').width;

  let wordIndex = 0;
  lines.forEach((line, lineIndex) => {
    const lineWords = line.split(/\s+/).filter(Boolean);
    const widths = lineWords.map((word) => ctx.measureText(word).width);
    const lineWidth = widths.reduce((sum, w) => sum + w, 0) + spaceWidth * Math.max(0, lineWords.length - 1);
    const y = H - boxHeight / 2 - 36 * scale + lineIndex * lineHeight;
    let x = W / 2 - lineWidth / 2;
    lineWords.forEach((word, i) => {
      const width = widths[i] ?? 0;
      const cx = x + width / 2;
      const isActive = wordIndex === active;
      const bounce = isActive && style.accentWord === 'bounce' ? popScale(caption, words.length, wordIndex, t) : 1;
      ctx.save();
      if (bounce !== 1) {
        ctx.translate(cx, y);
        ctx.scale(bounce, bounce);
        ctx.translate(-cx, -y);
      }
      ctx.fillStyle = isActive && style.accentWord === 'color' ? accentFill : baseFill;
      if (style.stroke === 'outline') {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.95)';
        ctx.lineWidth = Math.max(2, size * 0.18);
        ctx.strokeText(word, cx, y);
      }
      ctx.fillText(word, cx, y);
      ctx.restore();
      x += width + spaceWidth;
      wordIndex += 1;
    });
  });
  ctx.restore();
}
