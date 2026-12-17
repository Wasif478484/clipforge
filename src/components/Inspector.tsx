import type { CaptionPreset, Clip, ClipFilter, KeyframeEasing, Selection, TextOverlay } from '../types';
import { InfoIcon, ScissorsIcon, TrashIcon } from '../icons';
import { DEFAULT_FILTER } from '../types';
import { CAPTION_PRESETS } from '../lib/captions';
import { useEffect, useId, useRef, useState } from 'react';
import { clamp } from '../util';

const EASINGS: KeyframeEasing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut'];

/** One-click grades; each sets the existing filter fields, so no render path is added. */
const COLOR_PRESETS: { id: string; label: string; filter: ClipFilter }[] = [
  { id: 'vlog-bright', label: 'Vlog Bright', filter: { brightness: 1.08, contrast: 1.05, saturation: 1.12, hue: 0, blur: 0, sepia: 0, grayscale: 0 } },
  { id: 'warm-film', label: 'Warm Film', filter: { brightness: 1.03, contrast: 1.1, saturation: 0.95, hue: 8, blur: 0, sepia: 0.18, grayscale: 0 } },
  { id: 'teal-orange', label: 'Teal & Orange', filter: { brightness: 1.02, contrast: 1.16, saturation: 1.18, hue: 12, blur: 0, sepia: 0.04, grayscale: 0 } },
  { id: 'crisp-bw', label: 'Crisp B&W', filter: { brightness: 1.04, contrast: 1.22, saturation: 0, hue: 0, blur: 0, sepia: 0, grayscale: 1 } },
];

/* Persisted inspector width. The CSS var is set on <html> so .workspace picks it up. */
const INSPECTOR_VAR = '--inspector-w';
const INSPECTOR_KEY = 'clipforge-layout-inspector-width';
const INSPECTOR_DEFAULT = 304;
const INSPECTOR_MIN = 220;
const INSPECTOR_MAX = 560;

const readStoredWidth = (): number => {
  try {
    const raw = Number(localStorage.getItem(INSPECTOR_KEY));
    return Number.isFinite(raw) && raw >= INSPECTOR_MIN && raw <= INSPECTOR_MAX ? raw : INSPECTOR_DEFAULT;
  } catch {
    return INSPECTOR_DEFAULT;
  }
};

const persistWidth = (value: number) => {
  try { localStorage.setItem(INSPECTOR_KEY, String(value)); } catch { /* storage unavailable */ }
};

interface Props {
  selection: Selection;
  clip: Clip | null;
  text: TextOverlay | null;
  canSplit: boolean;
  showHints: boolean;
  onChangeClip: (id: string, patch: Partial<Clip>) => void;
  onSpeedChange: (clipId: string, speed: number) => void;
  currentTime: number;
  onChangeText: (id: string, patch: Partial<TextOverlay>) => void;
  onDeleteSelection: () => void;
  onSplit: () => void;
  onRemoveSilence: (clipId: string, thresholdDb: number, minGapSeconds: number) => void;
  onNormalizeAudio: (clipId: string) => void;
  onAutoDuck: (clipId: string) => void;
  captionPreset: CaptionPreset;
  onCaptionPreset: (preset: CaptionPreset) => void;
}

const num = (v: string, fallback: number): number => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

export default function Inspector({
  selection,
  clip,
  text,
  canSplit,
  showHints,
  onChangeClip,
  onSpeedChange,
  currentTime,
  onChangeText,
  onDeleteSelection,
  onSplit,
  onRemoveSilence,
  onNormalizeAudio,
  onAutoDuck,
  captionPreset,
  onCaptionPreset,
}: Props) {
  const [activeTab, setActiveTab] = useState<'transform' | 'audio' | 'color' | 'transitions' | 'keyframes' | 'captions'>('transform');
  const [silenceDb, setSilenceDb] = useState(-40);
  const [silenceGap, setSilenceGap] = useState(0.5);
  const [width, setWidth] = useState(readStoredWidth);
  const fieldId = useId();
  const fid = (name: string) => `${fieldId}-${name}`;
  const setKeyframeEasing = (prop: 'volume' | 'opacity' | 'scale', easing: KeyframeEasing) => {
    if (!clip) return;
    const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
    const keyframes = { ...clip.keyframes };
    keyframes[prop] = (clip.keyframes?.[prop] ?? []).map((f) => (Math.abs(f.t - t) < 0.02 ? { ...f, easing } : f));
    onChangeClip(clip.id, { keyframes });
  };
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  useEffect(() => {
    document.documentElement.style.setProperty(INSPECTOR_VAR, `${width}px`);
  }, [width]);

  return (
    <aside className="panel inspector">
      <div className="panel-scroll">
      <div className="panel-section">
        <h2 className="panel-title">Inspector</h2>
        <div className="inspector-tabs" role="tablist" aria-label="Inspector sections">
          {(['transform', 'audio', 'color', 'transitions', 'keyframes', 'captions'] as const).map((tab) => (
            <button key={tab} role="tab" aria-selected={activeTab === tab} className={activeTab === tab ? 'active' : ''} onClick={() => setActiveTab(tab)}>
              {tab[0].toUpperCase() + tab.slice(1)}
            </button>
          ))}
        </div>
        <p className="inspector-context">{activeTab === 'captions' ? 'Caption styling is managed through the imported caption track.' : `Editing ${activeTab} controls for the selected item.`}</p>

        {!selection && (
          <div className="empty-state">
            <div className="empty-tile"><InfoIcon size={24} strokeWidth={1.6} /></div>
            <p><b>Nothing selected</b></p>
            <p>Click a clip on the timeline to edit its trim, volume and fit — or use the shortcuts below.</p>
            {showHints && (
              <p className="shortcut-list">
                <span><span className="kbd">Space</span> play / pause</span>
                <span><span className="kbd">Delete</span> remove selected</span>
                <span><span className="kbd">Ctrl</span>+<span className="kbd">B</span> split clip at playhead</span>
                <span><span className="kbd">←</span><span className="kbd">→</span> nudge playhead (ruler focused)</span>
              </p>
            )}
            <p className="muted-note">Drag clip bodies to move them, drag the edge handles to trim. The red line is the playhead — click the ruler to scrub.</p>
          </div>
        )}

        {selection && clip && (
          <>
            <div className="field">
              <label htmlFor={fid('clip-name')}>Clip</label>
              <input id={fid('clip-name')} type="text" value={clip.name} readOnly title={clip.name} />
            </div>
            {clip.isAdjustment && (
              <p className="muted-note">Adjustment layer: its color settings grade every clip composited below it. Opacity and fades scale the effect.</p>
            )}
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('clip-start')}>Start (s)</label>
                <input id={fid('clip-start')} type="number" min={0} step={0.1} value={clip.start.toFixed(2)}
                  onChange={(e) => onChangeClip(clip.id, { start: Math.max(0, num(e.target.value, clip.start)) })} />
              </div>
              <div className="field">
                <label htmlFor={fid('clip-length')}>Length (s)</label>
                <input id={fid('clip-length')} type="number" min={0.1} step={0.1} value={clip.duration.toFixed(2)}
                  onChange={(e) => onChangeClip(clip.id, { duration: Math.max(0.1, num(e.target.value, clip.duration)) })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor={fid('clip-volume')}>Volume — {Math.round(clip.volume * 100)}%</label>
              <input id={fid('clip-volume')} type="range" min={0} max={1} step={0.01} value={clip.volume}
                onChange={(e) => onChangeClip(clip.id, { volume: Number(e.target.value) })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('clip-fade-in')}>Fade in (s)</label>
                <input id={fid('clip-fade-in')} type="number" min={0} max={clip.duration} step={0.1} value={clip.volumeFadeIn.toFixed(1)}
                  onChange={(e) => onChangeClip(clip.id, { volumeFadeIn: Math.max(0, Number(e.target.value)) })} />
              </div>
              <div className="field">
                <label htmlFor={fid('clip-fade-out')}>Fade out (s)</label>
                <input id={fid('clip-fade-out')} type="number" min={0} max={clip.duration} step={0.1} value={clip.volumeFadeOut.toFixed(1)}
                  onChange={(e) => onChangeClip(clip.id, { volumeFadeOut: Math.max(0, Number(e.target.value)) })} />
              </div>
            </div>
            <div className="field">
              <label>
                <input type="checkbox" checked={clip.muted} onChange={(e) => onChangeClip(clip.id, { muted: e.target.checked })} />{' '}
                Mute this clip
              </label>
            </div>

            <div className="field-group-title">Audio tools</div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('silence-db')}>Silence threshold (dB)</label>
                <input id={fid('silence-db')} type="number" min={-80} max={0} step={1} value={silenceDb} style={{ fontVariantNumeric: 'tabular-nums' }}
                  onChange={(e) => setSilenceDb(num(e.target.value, silenceDb))} />
              </div>
              <div className="field">
                <label htmlFor={fid('silence-gap')}>Min gap (s)</label>
                <input id={fid('silence-gap')} type="number" min={0.1} max={5} step={0.1} value={silenceGap} style={{ fontVariantNumeric: 'tabular-nums' }}
                  onChange={(e) => setSilenceGap(Math.max(0.05, num(e.target.value, silenceGap)))} />
              </div>
            </div>
            <div className="field-row">
              <button className="btn ghost small" type="button" onClick={() => onRemoveSilence(clip.id, silenceDb, silenceGap)}>
                Remove silence
              </button>
              <button className="btn ghost small" type="button" onClick={() => onNormalizeAudio(clip.id)}>
                Normalize audio
              </button>
            </div>
            <div className="field-row">
              <button className="btn ghost small" type="button" onClick={() => onAutoDuck(clip.id)}>
                Auto-duck music
              </button>
            </div>

            <div className="field">
              <label htmlFor={fid('clip-fit')}>Frame fit</label>
              <select id={fid('clip-fit')} value={clip.fit} onChange={(e) => onChangeClip(clip.id, { fit: e.target.value as Clip['fit'] })}>
                <option value="cover">Fill frame (crop)</option>
                <option value="contain">Fit inside (letterbox)</option>
              </select>
            </div>

            <div className="field-group-title">Transform (picture-in-picture)</div>
            <div className="field">
              <label htmlFor={fid('clip-scale')}>Scale — {clip.transform.scale.toFixed(2)}×</label>
              <input id={fid('clip-scale')} type="range" min={0.1} max={3} step={0.01} value={clip.transform.scale}
                onChange={(e) => onChangeClip(clip.id, { transform: { ...clip.transform, scale: Number(e.target.value) } })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('clip-x')}>Horizontal — {Math.round(clip.transform.x * 100)}%</label>
                <input id={fid('clip-x')} type="range" min={-1} max={1} step={0.01} value={clip.transform.x}
                  onChange={(e) => onChangeClip(clip.id, { transform: { ...clip.transform, x: Number(e.target.value) } })} />
              </div>
              <div className="field">
                <label htmlFor={fid('clip-y')}>Vertical — {Math.round(clip.transform.y * 100)}%</label>
                <input id={fid('clip-y')} type="range" min={-1} max={1} step={0.01} value={clip.transform.y}
                  onChange={(e) => onChangeClip(clip.id, { transform: { ...clip.transform, y: Number(e.target.value) } })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor={fid('clip-rotation')}>Rotation — {clip.transform.rotation}°</label>
              <input id={fid('clip-rotation')} type="range" min={-180} max={180} step={1} value={clip.transform.rotation}
                onChange={(e) => onChangeClip(clip.id, { transform: { ...clip.transform, rotation: Number(e.target.value) } })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label>
                  <input type="checkbox" checked={clip.transform.flipH}
                    onChange={(e) => onChangeClip(clip.id, { transform: { ...clip.transform, flipH: e.target.checked } })} />{' '}
                  Flip horizontally
                </label>
              </div>
              <div className="field">
                <label htmlFor={fid('clip-blend')}>Blend mode</label>
                <select id={fid('clip-blend')} value={clip.blendMode} onChange={(e) => onChangeClip(clip.id, { blendMode: e.target.value as Clip['blendMode'] })}>
                  <option value="normal">Normal</option>
                  <option value="multiply">Multiply</option>
                  <option value="screen">Screen</option>
                  <option value="overlay">Overlay</option>
                  <option value="lighten">Lighten</option>
                  <option value="darken">Darken</option>
                  <option value="color-dodge">Color dodge</option>
                  <option value="soft-light">Soft light</option>
                  <option value="hard-light">Hard light</option>
                  <option value="difference">Difference</option>
                  <option value="exclusion">Exclusion</option>
                  <option value="hue">Hue</option>
                  <option value="saturation">Saturation</option>
                  <option value="color">Color</option>
                  <option value="luminosity">Luminosity</option>
                </select>
              </div>
            </div>

            <div className="field-group-title">Mask</div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('mask-shape')}>Shape</label>
                <select id={fid('mask-shape')} value={clip.mask.type} onChange={(e) => onChangeClip(clip.id, { mask: { ...clip.mask, type: e.target.value as Clip['mask']['type'] } })}>
                  <option value="none">None</option>
                  <option value="circle">Circle</option>
                  <option value="rect">Rectangle</option>
                  <option value="linear">Linear gradient</option>
                  <option value="split-left">Split — keep left</option>
                  <option value="split-right">Split — keep right</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor={fid('mask-feather')}>Feather — {clip.mask.feather.toFixed(2)}</label>
                <input id={fid('mask-feather')} type="range" min={0} max={1} step={0.01} value={clip.mask.feather}
                  onChange={(e) => onChangeClip(clip.id, { mask: { ...clip.mask, feather: Number(e.target.value) } })} />
              </div>
            </div>
            {clip.mask.type === 'linear' && (
              <div className="field">
                <label htmlFor={fid('mask-angle')}>Angle — {clip.mask.angle}°</label>
                <input id={fid('mask-angle')} type="range" min={0} max={360} step={1} value={clip.mask.angle}
                  onChange={(e) => onChangeClip(clip.id, { mask: { ...clip.mask, angle: Number(e.target.value) } })} />
              </div>
            )}
            {clip.mask.type !== 'none' && (
              <div className="field">
                <label>
                  <input type="checkbox" checked={clip.mask.invert}
                    onChange={(e) => onChangeClip(clip.id, { mask: { ...clip.mask, invert: e.target.checked } })} />{' '}
                  Invert mask (keep outside)
                </label>
              </div>
            )}

            <div className="field-group-title">Chroma key (green screen)</div>
            <div className="field">
              <label>
                <input type="checkbox" checked={clip.chroma.enabled}
                  onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, enabled: e.target.checked } })} />{' '}
                Enable chroma key
              </label>
            </div>
            {clip.chroma.enabled && (
              <>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor={fid('chroma-color')}>Key color</label>
                    <div className="color-input">
                      <input id={fid('chroma-color')} type="color" value={clip.chroma.color} onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, color: e.target.value } })} />
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{clip.chroma.color}</span>
                    </div>
                  </div>
                  <div className="field">
                    <label>
                      <input type="checkbox" checked={clip.chroma.despill}
                        onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, despill: e.target.checked } })} />{' '}
                      Despill edges
                    </label>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={fid('chroma-similarity')}>Similarity — {clip.chroma.similarity.toFixed(2)}</label>
                  <input id={fid('chroma-similarity')} type="range" min={0.02} max={0.8} step={0.01} value={clip.chroma.similarity}
                    onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, similarity: Number(e.target.value) } })} />
                </div>
                <div className="field">
                  <label htmlFor={fid('chroma-smoothness')}>Smoothness — {clip.chroma.smoothness.toFixed(2)}</label>
                  <input id={fid('chroma-smoothness')} type="range" min={0.02} max={0.6} step={0.01} value={clip.chroma.smoothness}
                    onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, smoothness: Number(e.target.value) } })} />
                </div>
                <p className="muted-note">Chroma keying processes pixels on the CPU each frame — expect slower scrubbing on long clips.</p>
              </>
            )}
            <div className="field">
              <label htmlFor={fid('clip-speed')}>Speed — {clip.speed.toFixed(2)}×</label>
              <input id={fid('clip-speed')} type="range" min={0.25} max={4} step={0.25} value={clip.speed}
                onChange={(e) => onSpeedChange(clip.id, Number(e.target.value))} />
              <span className="muted-note speed-note">
                Timeline width {clip.duration.toFixed(2)}s · source span {(clip.duration * clip.speed).toFixed(2)}s at {clip.speed.toFixed(2)}×
              </span>
            </div>
            <div className="field">
              <label>
                <input type="checkbox" checked={clip.reversed ?? false} onChange={(e) => onChangeClip(clip.id, { reversed: e.target.checked })} />{' '}
                Reverse playback (video is seeked backwards frame by frame)
              </label>
            </div>
            <div className="field-group-title">Keyframes</div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('kf-volume')}>Volume at playhead</label>
                <input id={fid('kf-volume')} type="number" min={0} max={1} step={0.05}
                  value={(clip.keyframes?.volume?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.volume).toFixed(2)}
                  onChange={(e) => {
                    const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                    const value = Math.max(0, Math.min(1, num(e.target.value, clip.volume)));
                    const frames = [...(clip.keyframes?.volume ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                    onChangeClip(clip.id, { keyframes: { ...clip.keyframes, volume: frames } });
                  }} />
              </div>
              <div className="field">
                <label htmlFor={fid('kf-opacity')}>Opacity at playhead</label>
                <input id={fid('kf-opacity')} type="number" min={0} max={1} step={0.05}
                  value={(clip.keyframes?.opacity?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? 1).toFixed(2)}
                  onChange={(e) => {
                    const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                    const value = Math.max(0, Math.min(1, num(e.target.value, 1)));
                    const frames = [...(clip.keyframes?.opacity ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                    onChangeClip(clip.id, { keyframes: { ...clip.keyframes, opacity: frames } });
                  }} />
              </div>
            </div>
            <div className="field">
              <label htmlFor={fid('kf-scale')}>Scale at playhead — {(clip.keyframes?.scale?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.transform.scale).toFixed(2)}×</label>
              <input id={fid('kf-scale')} type="number" min={0.1} max={3} step={0.05}
                value={(clip.keyframes?.scale?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.transform.scale).toFixed(2)}
                onChange={(e) => {
                  const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                  const value = Math.max(0.1, Math.min(3, num(e.target.value, clip.transform.scale)));
                  const frames = [...(clip.keyframes?.scale ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                  onChangeClip(clip.id, { keyframes: { ...clip.keyframes, scale: frames } });
                }} />
            </div>
            {clip.keyframes?.x?.length ? (
              <button className="btn ghost small" type="button" onClick={() => onChangeClip(clip.id, { keyframes: { ...clip.keyframes, x: [] } })}>
                Clear auto-reframe pan
              </button>
            ) : null}
            <div className="field-row">
              {(['volume', 'opacity', 'scale'] as const).map((prop) => {
                const frame = clip.keyframes?.[prop]?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02);
                if (!frame) return null;
                return (
                  <div className="field" key={prop}>
                    <label htmlFor={fid(`kf-ease-${prop}`)}>{prop} easing</label>
                    <select id={fid(`kf-ease-${prop}`)} value={frame.easing ?? 'linear'} onChange={(e) => setKeyframeEasing(prop, e.target.value as KeyframeEasing)}>
                      {EASINGS.map((easing) => <option key={easing} value={easing}>{easing}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
            <div className="field-row">
              <button className="btn small ghost" type="button" onClick={() => {
                const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                onChangeClip(clip.id, {
                  keyframes: {
                    ...clip.keyframes,
                    volume: [...(clip.keyframes?.volume ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: clip.volume }],
                    opacity: [...(clip.keyframes?.opacity ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: 1 }],
                    scale: [...(clip.keyframes?.scale ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: clip.transform.scale }],
                  },
                });
              }}>Add at playhead</button>
              <button className="btn small ghost" type="button" onClick={() => {
                const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                onChangeClip(clip.id, {
                  keyframes: {
                    ...clip.keyframes,
                    volume: clip.keyframes?.volume?.filter((f) => Math.abs(f.t - t) >= 0.02),
                    opacity: clip.keyframes?.opacity?.filter((f) => Math.abs(f.t - t) >= 0.02),
                    scale: clip.keyframes?.scale?.filter((f) => Math.abs(f.t - t) >= 0.02),
                  },
                });
              }}>Remove at playhead</button>
            </div>

            <div className="field-group-title">Color correction</div>
            {[
              ['brightness', 'Brightness', 0, 2, 0.01],
              ['contrast', 'Contrast', 0, 2, 0.01],
              ['saturation', 'Saturation', 0, 2, 0.01],
              ['hue', 'Hue', 0, 360, 1],
              ['blur', 'Blur', 0, 20, 0.5],
              ['sepia', 'Sepia', 0, 1, 0.01],
              ['grayscale', 'Grayscale', 0, 1, 0.01],
            ].map(([key, label, min, max, step]) => (
              <div className="field" key={key as string}>
                <label htmlFor={fid(`filter-${key as string}`)}>{label as string} — {(clip.filter[key as keyof Clip['filter']] as number).toFixed(key === 'hue' || key === 'blur' ? 0 : 2)}</label>
                <input
                  id={fid(`filter-${key as string}`)}
                  type="range"
                  min={min as number}
                  max={max as number}
                  step={step as number}
                  value={clip.filter[key as keyof Clip['filter']] as number}
                  onChange={(e) => onChangeClip(clip.id, { filter: { ...clip.filter, [key as string]: Number(e.target.value) } })}
                />
              </div>
            ))}
            <div className="field-row preset-row">
              {COLOR_PRESETS.map((preset) => (
                <button key={preset.id} className="btn ghost small" type="button" onClick={() => onChangeClip(clip.id, { filter: { ...preset.filter } })}>
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="field">
              <label htmlFor={fid('color-grade')}>Color grade</label>
              <select
                id={fid('color-grade')}
                defaultValue="custom"
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  if (value === 'none') onChangeClip(clip.id, { filter: { ...DEFAULT_FILTER } });
                  else if (value === 'cinematic') onChangeClip(clip.id, { filter: { brightness: 0.98, contrast: 1.22, saturation: 0.92, hue: 0, blur: 0, sepia: 0.05, grayscale: 0 } });
                  else if (value === 'noir') onChangeClip(clip.id, { filter: { brightness: 0.95, contrast: 1.25, saturation: 0, hue: 0, blur: 0, sepia: 0, grayscale: 1 } });
                  else if (value === 'warm') onChangeClip(clip.id, { filter: { brightness: 1.06, contrast: 1.06, saturation: 1.08, hue: 20, blur: 0, sepia: 0.12, grayscale: 0 } });
                  else if (value === 'cool') onChangeClip(clip.id, { filter: { brightness: 0.98, contrast: 1.15, saturation: 1.02, hue: -18, blur: 0, sepia: 0, grayscale: 0 } });
                  else if (value === 'neon') onChangeClip(clip.id, { filter: { brightness: 1.01, contrast: 1.28, saturation: 1.45, hue: 0, blur: 0, sepia: 0, grayscale: 0 } });
                  else if (value === 'portrait') onChangeClip(clip.id, { filter: { brightness: 1.03, contrast: 0.98, saturation: 0.92, hue: 0, blur: 0.2, sepia: 0.02, grayscale: 0 } });
                  else if (value === 'fade') onChangeClip(clip.id, { filter: { brightness: 1.06, contrast: 0.88, saturation: 0.75, hue: 0, blur: 0, sepia: 0.15, grayscale: 0 } });
                  else if (value === 'teal-orange') onChangeClip(clip.id, { filter: { brightness: 1.02, contrast: 1.18, saturation: 1.15, hue: 8, blur: 0, sepia: 0.06, grayscale: 0 } });
                  else if (value === 'vintage') onChangeClip(clip.id, { filter: { brightness: 0.94, contrast: 0.92, saturation: 0.68, hue: 12, blur: 0.3, sepia: 0.35, grayscale: 0.08 } });
                  else if (value === 'vibrant') onChangeClip(clip.id, { filter: { brightness: 1.05, contrast: 1.15, saturation: 1.5, hue: 0, blur: 0, sepia: 0, grayscale: 0 } });
                }}
              >
                <option value="custom">Custom</option>
                <option value="none">None (reset)</option>
                <option value="cinematic">Cinematic</option>
                <option value="noir">Noir</option>
                <option value="warm">Warm film</option>
                <option value="cool">Cool tone</option>
                <option value="neon">Neon</option>
                <option value="portrait">Portrait</option>
                <option value="fade">Faded</option>
                <option value="teal-orange">Teal &amp; orange</option>
                <option value="vintage">Vintage</option>
                <option value="vibrant">Vibrant</option>
              </select>
            </div>
            <button
              className="btn ghost small"
              onClick={() => onChangeClip(clip.id, { filter: { brightness: 1, contrast: 1, saturation: 1, hue: 0, blur: 0, sepia: 0, grayscale: 0 } })}
            >
              Reset filters
            </button>

            <div className="field-group-title">Transitions</div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('transition-in')}>Transition in</label>
                <select id={fid('transition-in')} value={clip.transitionIn} onChange={(e) => onChangeClip(clip.id, { transitionIn: e.target.value as Clip['transitionIn'] })}>
                  <option value="none">None</option>
                  <option value="fade">Fade</option>
                  <option value="crossfade">Crossfade</option>
                  <option value="slide">Slide</option>
                  <option value="wipe-left">Wipe left</option>
                  <option value="push-up">Push up</option>
                  <option value="dissolve">Dissolve</option>
                  <option value="zoom-in">Zoom in</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor={fid('transition-out')}>Transition out</label>
                <select id={fid('transition-out')} value={clip.transitionOut} onChange={(e) => onChangeClip(clip.id, { transitionOut: e.target.value as Clip['transitionOut'] })}>
                  <option value="none">None</option>
                  <option value="fade">Fade</option>
                </select>
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('fade-in')}>Visual fade in (s)</label>
                <input id={fid('fade-in')} type="number" min={0} max={clip.duration} step={0.1} value={clip.fadeIn.toFixed(1)}
                  onChange={(e) => onChangeClip(clip.id, { fadeIn: Math.max(0, Math.min(clip.duration, Number(e.target.value))) })} />
              </div>
              <div className="field">
                <label htmlFor={fid('fade-out')}>Visual fade out (s)</label>
                <input id={fid('fade-out')} type="number" min={0} max={clip.duration} step={0.1} value={clip.fadeOut.toFixed(1)}
                  onChange={(e) => onChangeClip(clip.id, { fadeOut: Math.max(0, Math.min(clip.duration, Number(e.target.value))) })} />
              </div>
            </div>

            <div className="field-row">
              <button className="btn ghost small" onClick={onSplit} disabled={!canSplit} title="Split at playhead (Ctrl+B)">
                <ScissorsIcon size={15} />
                Split
              </button>
              <button className="btn danger small" onClick={onDeleteSelection}>
                <TrashIcon size={15} />
                Delete
              </button>
            </div>
          </>
        )}

        {selection && text && (
          <>
            <div className="field">
              <label htmlFor={fid('text-body')}>Text</label>
              <textarea id={fid('text-body')} value={text.text} autoFocus onChange={(e) => onChangeText(text.id, { text: e.target.value })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('text-size')}>Size</label>
                <input id={fid('text-size')} type="number" min={12} max={240} step={2} value={text.size}
                  onChange={(e) => onChangeText(text.id, { size: Math.max(12, num(e.target.value, text.size)) })} />
              </div>
              <div className="field">
                <label htmlFor={fid('text-color')}>Color</label>
                <div className="color-input">
                  <input id={fid('text-color')} type="color" value={text.color} onChange={(e) => onChangeText(text.id, { color: e.target.value })} />
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{text.color}</span>
                </div>
              </div>
            </div>
            <div className="field">
              <label htmlFor={fid('text-animation')}>Animation</label>
              <select id={fid('text-animation')} value={text.animation} onChange={(e) => onChangeText(text.id, { animation: e.target.value as TextOverlay['animation'] })}>
                <option value="none">None</option>
                <option value="fade">Fade in/out</option>
                <option value="slide-up">Slide up</option>
                <option value="slide-left">Slide left</option>
                <option value="typewriter">Typewriter</option>
                <option value="pop">Pop</option>
                <option value="bounce">Bounce</option>
                <option value="scale-in">Scale in</option>
                <option value="glitch">Glitch</option>
                <option value="neon-flicker">Neon flicker</option>
                <option value="word-reveal">Word reveal</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor={fid('caption-preset')}>Caption style (applies to all captions)</label>
              <select id={fid('caption-preset')} value={captionPreset} onChange={(e) => onCaptionPreset(e.target.value as CaptionPreset)}>
                {Object.values(CAPTION_PRESETS).map((preset) => (
                  <option key={preset.id} value={preset.id}>{preset.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={fid('text-x')}>Horizontal — {Math.round(text.x * 100)}%</label>
              <input id={fid('text-x')} type="range" min={0} max={1} step={0.01} value={text.x} onChange={(e) => onChangeText(text.id, { x: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor={fid('text-y')}>Vertical — {Math.round(text.y * 100)}%</label>
              <input id={fid('text-y')} type="range" min={0} max={1} step={0.01} value={text.y} onChange={(e) => onChangeText(text.id, { y: Number(e.target.value) })} />
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor={fid('text-start')}>Start (s)</label>
                <input id={fid('text-start')} type="number" min={0} step={0.1} value={text.start.toFixed(2)}
                  onChange={(e) => onChangeText(text.id, { start: Math.max(0, num(e.target.value, text.start)) })} />
              </div>
              <div className="field">
                <label htmlFor={fid('text-length')}>Length (s)</label>
                <input id={fid('text-length')} type="number" min={0.1} step={0.1} value={text.duration.toFixed(2)}
                  onChange={(e) => onChangeText(text.id, { duration: Math.max(0.1, num(e.target.value, text.duration)) })} />
              </div>
            </div>
            <button className="btn danger small" onClick={onDeleteSelection}>
              <TrashIcon size={15} />
              Delete
            </button>
          </>
        )}
      </div>
      </div>
      <div
        className="panel-resize inspector-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inspector panel"
        aria-valuemin={INSPECTOR_MIN}
        aria-valuemax={INSPECTOR_MAX}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        title="Drag to resize the inspector · double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = { startX: e.clientX, startWidth: width };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          setWidth(clamp(r.startWidth - (e.clientX - r.startX), INSPECTOR_MIN, INSPECTOR_MAX));
        }}
        onPointerUp={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          resizeRef.current = null;
          const value = clamp(r.startWidth - (e.clientX - r.startX), INSPECTOR_MIN, INSPECTOR_MAX);
          setWidth(value);
          persistWidth(value);
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        }}
        onPointerCancel={() => { resizeRef.current = null; }}
        onDoubleClick={() => { setWidth(INSPECTOR_DEFAULT); persistWidth(INSPECTOR_DEFAULT); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 48 : 16;
          let next: number | null = null;
          if (e.key === 'ArrowLeft') next = width + step;
          else if (e.key === 'ArrowRight') next = width - step;
          else if (e.key === 'Home') next = INSPECTOR_DEFAULT;
          if (next === null) return;
          e.preventDefault();
          const value = clamp(next, INSPECTOR_MIN, INSPECTOR_MAX);
          setWidth(value);
          persistWidth(value);
        }}
      />
    </aside>
  );
}
