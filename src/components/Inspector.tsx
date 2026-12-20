import type { CaptionPreset, Clip, ClipFilter, KeyframeEasing, Selection, TextOverlay } from '../types';
import type { ReactNode } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { InfoIcon, ScissorsIcon, TrashIcon } from '../icons';
import { DEFAULT_FILTER } from '../types';
import { CAPTION_PRESETS } from '../lib/captions';
import { clamp } from '../util';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

const EASINGS: KeyframeEasing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut'];
const TABS = ['transform', 'audio', 'color', 'transitions', 'keyframes', 'captions'] as const;
type Tab = (typeof TABS)[number];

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

function Field({ label, id, children, className }: { label: ReactNode; id?: string | undefined; children: ReactNode; className?: string | undefined }) {
  return (
    <div className={cn('grid min-w-0 gap-1.5', className)}>
      {id ? <Label htmlFor={id}>{label}</Label> : <span className="text-[11px] font-bold text-ink-muted">{label}</span>}
      {children}
    </div>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <div className={cn('flex flex-wrap gap-2.5 [&>*]:min-w-0 [&>*]:flex-1', className)}>{children}</div>;
}

function GroupTitle({ children }: { children: ReactNode }) {
  return <div className="mt-4 border-t border-hairline pt-3 text-[10px] font-extrabold uppercase tracking-[0.14em] text-accent">{children}</div>;
}

function Kbd({ children }: { children: ReactNode }) {
  return <span className="inline-block rounded border border-hairline-strong bg-surface-3 px-1.5 py-px font-mono text-[10.5px] font-semibold leading-relaxed text-ink">{children}</span>;
}

function SelectField({ id, label, value, onChange, options, className }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
  className?: string | undefined;
}) {
  return (
    <Field id={id} label={label} className={className}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map(([optionValue, optionLabel]) => <SelectItem key={optionValue} value={optionValue}>{optionLabel}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  );
}

function RangeField({ label, ariaLabel, value, min, max, step, onChange, className }: {
  label: ReactNode;
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  className?: string | undefined;
}) {
  return (
    <Field label={label} className={className}>
      <Slider aria-label={ariaLabel} min={min} max={max} step={step} value={[value]} onValueChange={([next]) => onChange(next)} />
    </Field>
  );
}

function CheckField({ label, checked, onCheckedChange }: { label: ReactNode; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-ink-muted">
      <Checkbox checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} />
      <span>{label}</span>
    </label>
  );
}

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
  const [activeTab, setActiveTab] = useState<Tab>('transform');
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
    <aside className="relative flex min-h-0 flex-col overflow-hidden border-l border-hairline bg-surface-1 max-[720px]:max-h-[40vh]">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="border-b border-hairline p-4 last:border-b-0">
          <h2 className="m-0 mb-3 text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-subtle">Inspector</h2>
          <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as Tab)}>
            <TabsList aria-label="Inspector sections" className="grid w-full grid-cols-3 gap-1">
              {TABS.map((tab) => (
                <TabsTrigger key={tab} value={tab}>{tab[0].toUpperCase() + tab.slice(1)}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <p className="mb-3 mt-2 text-[11px] text-ink-subtle">
            {activeTab === 'captions' ? 'Caption styling is managed through the imported caption track.' : `Editing ${activeTab} controls for the selected item.`}
          </p>

          {!selection && (
            <div className="grid justify-items-center gap-2 py-6 text-center text-[12px] text-ink-muted">
              <div className="grid size-16 place-items-center rounded-lg border border-dashed border-hairline-strong bg-surface-2 text-accent">
                <InfoIcon size={24} strokeWidth={1.6} />
              </div>
              <p className="m-0"><b className="text-ink">Nothing selected</b></p>
              <p className="m-0 leading-relaxed">Click a clip on the timeline to edit its trim, volume and fit — or use the shortcuts below.</p>
              {showHints && (
                <div className="grid w-full gap-2 rounded-md border border-hairline bg-surface-2 p-3 text-left text-[11.5px]">
                  <span className="flex flex-wrap items-center gap-1.5"><Kbd>Space</Kbd> play / pause</span>
                  <span className="flex flex-wrap items-center gap-1.5"><Kbd>Delete</Kbd> remove selected</span>
                  <span className="flex flex-wrap items-center gap-1.5"><Kbd>Ctrl</Kbd>+<Kbd>B</Kbd> split clip at playhead</span>
                  <span className="flex flex-wrap items-center gap-1.5"><Kbd>←</Kbd><Kbd>→</Kbd> nudge playhead (ruler focused)</span>
                </div>
              )}
              <p className="m-0 text-[11px] leading-relaxed text-ink-subtle">Drag clip bodies to move them, drag the edge handles to trim. The red line is the playhead — click the ruler to scrub.</p>
            </div>
          )}

          {selection && clip && (
            <div className="grid gap-3">
              <Field id={fid('clip-name')} label="Clip">
                <Input id={fid('clip-name')} type="text" value={clip.name} readOnly title={clip.name} />
              </Field>
              {clip.isAdjustment && (
                <p className="m-0 text-[11px] leading-relaxed text-ink-subtle">Adjustment layer: its color settings grade every clip composited below it. Opacity and fades scale the effect.</p>
              )}
              <Row>
                <Field id={fid('clip-start')} label="Start (s)">
                  <Input id={fid('clip-start')} type="number" min={0} step={0.1} className="tabular-nums" value={clip.start.toFixed(2)}
                    onChange={(e) => onChangeClip(clip.id, { start: Math.max(0, num(e.target.value, clip.start)) })} />
                </Field>
                <Field id={fid('clip-length')} label="Length (s)">
                  <Input id={fid('clip-length')} type="number" min={0.1} step={0.1} className="tabular-nums" value={clip.duration.toFixed(2)}
                    onChange={(e) => onChangeClip(clip.id, { duration: Math.max(0.1, num(e.target.value, clip.duration)) })} />
                </Field>
              </Row>
              <RangeField ariaLabel="Volume" label={<>Volume — {Math.round(clip.volume * 100)}%</>} min={0} max={1} step={0.01} value={clip.volume}
                onChange={(value) => onChangeClip(clip.id, { volume: value })} />
              <Row>
                <Field id={fid('clip-fade-in')} label="Fade in (s)">
                  <Input id={fid('clip-fade-in')} type="number" min={0} max={clip.duration} step={0.1} className="tabular-nums" value={clip.volumeFadeIn.toFixed(1)}
                    onChange={(e) => onChangeClip(clip.id, { volumeFadeIn: Math.max(0, Number(e.target.value)) })} />
                </Field>
                <Field id={fid('clip-fade-out')} label="Fade out (s)">
                  <Input id={fid('clip-fade-out')} type="number" min={0} max={clip.duration} step={0.1} className="tabular-nums" value={clip.volumeFadeOut.toFixed(1)}
                    onChange={(e) => onChangeClip(clip.id, { volumeFadeOut: Math.max(0, Number(e.target.value)) })} />
                </Field>
              </Row>
              <CheckField label="Mute this clip" checked={clip.muted} onCheckedChange={(checked) => onChangeClip(clip.id, { muted: checked })} />

              <GroupTitle>Audio tools</GroupTitle>
              <Row>
                <Field id={fid('silence-db')} label="Threshold (dB)">
                  <Input id={fid('silence-db')} type="number" min={-80} max={0} step={1} className="tabular-nums" value={silenceDb}
                    onChange={(e) => setSilenceDb(num(e.target.value, silenceDb))} />
                </Field>
                <Field id={fid('silence-gap')} label="Min gap (s)">
                  <Input id={fid('silence-gap')} type="number" min={0.1} max={5} step={0.1} className="tabular-nums" value={silenceGap}
                    onChange={(e) => setSilenceGap(Math.max(0.05, num(e.target.value, silenceGap)))} />
                </Field>
              </Row>
              <Row>
                <Button variant="ghost" size="sm" type="button" onClick={() => onRemoveSilence(clip.id, silenceDb, silenceGap)}>Remove silence</Button>
                <Button variant="ghost" size="sm" type="button" onClick={() => onNormalizeAudio(clip.id)}>Normalize audio</Button>
              </Row>
              <Row>
                <Button variant="ghost" size="sm" type="button" onClick={() => onAutoDuck(clip.id)}>Auto-duck music</Button>
              </Row>

              <SelectField id={fid('clip-fit')} label="Frame fit" value={clip.fit}
                onChange={(value) => onChangeClip(clip.id, { fit: value as Clip['fit'] })}
                options={[['cover', 'Fill frame (crop)'], ['contain', 'Fit inside (letterbox)']]} />

              <GroupTitle>Transform (picture-in-picture)</GroupTitle>
              <RangeField ariaLabel="Scale" label={<>Scale — {clip.transform.scale.toFixed(2)}×</>} min={0.1} max={3} step={0.01} value={clip.transform.scale}
                onChange={(value) => onChangeClip(clip.id, { transform: { ...clip.transform, scale: value } })} />
              <Row>
                <RangeField ariaLabel="Horizontal" label={<>Horizontal — {Math.round(clip.transform.x * 100)}%</>} min={-1} max={1} step={0.01} value={clip.transform.x}
                  onChange={(value) => onChangeClip(clip.id, { transform: { ...clip.transform, x: value } })} />
                <RangeField ariaLabel="Vertical" label={<>Vertical — {Math.round(clip.transform.y * 100)}%</>} min={-1} max={1} step={0.01} value={clip.transform.y}
                  onChange={(value) => onChangeClip(clip.id, { transform: { ...clip.transform, y: value } })} />
              </Row>
              <RangeField ariaLabel="Rotation" label={<>Rotation — {clip.transform.rotation}°</>} min={-180} max={180} step={1} value={clip.transform.rotation}
                onChange={(value) => onChangeClip(clip.id, { transform: { ...clip.transform, rotation: value } })} />
              <Row>
                <div className="flex items-end pb-1">
                  <CheckField label="Flip horizontally" checked={clip.transform.flipH}
                    onCheckedChange={(checked) => onChangeClip(clip.id, { transform: { ...clip.transform, flipH: checked } })} />
                </div>
                <SelectField id={fid('clip-blend')} label="Blend mode" value={clip.blendMode}
                  onChange={(value) => onChangeClip(clip.id, { blendMode: value as Clip['blendMode'] })}
                  options={[
                    ['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'],
                    ['lighten', 'Lighten'], ['darken', 'Darken'], ['color-dodge', 'Color dodge'], ['soft-light', 'Soft light'],
                    ['hard-light', 'Hard light'], ['difference', 'Difference'], ['exclusion', 'Exclusion'], ['hue', 'Hue'],
                    ['saturation', 'Saturation'], ['color', 'Color'], ['luminosity', 'Luminosity'],
                  ]} />
              </Row>

              <GroupTitle>Mask</GroupTitle>
              <Row>
                <SelectField id={fid('mask-shape')} label="Shape" value={clip.mask.type}
                  onChange={(value) => onChangeClip(clip.id, { mask: { ...clip.mask, type: value as Clip['mask']['type'] } })}
                  options={[
                    ['none', 'None'], ['circle', 'Circle'], ['rect', 'Rectangle'], ['linear', 'Linear gradient'],
                    ['split-left', 'Split — keep left'], ['split-right', 'Split — keep right'],
                  ]} />
                <RangeField ariaLabel="Feather" label={<>Feather — {clip.mask.feather.toFixed(2)}</>} min={0} max={1} step={0.01} value={clip.mask.feather}
                  onChange={(value) => onChangeClip(clip.id, { mask: { ...clip.mask, feather: value } })} />
              </Row>
              {clip.mask.type === 'linear' && (
                <RangeField ariaLabel="Angle" label={<>Angle — {clip.mask.angle}°</>} min={0} max={360} step={1} value={clip.mask.angle}
                  onChange={(value) => onChangeClip(clip.id, { mask: { ...clip.mask, angle: value } })} />
              )}
              {clip.mask.type !== 'none' && (
                <CheckField label="Invert mask (keep outside)" checked={clip.mask.invert}
                  onCheckedChange={(checked) => onChangeClip(clip.id, { mask: { ...clip.mask, invert: checked } })} />
              )}

              <GroupTitle>Chroma key (green screen)</GroupTitle>
              <CheckField label="Enable chroma key" checked={clip.chroma.enabled}
                onCheckedChange={(checked) => onChangeClip(clip.id, { chroma: { ...clip.chroma, enabled: checked } })} />
              {clip.chroma.enabled && (
                <>
                  <Row>
                    <Field id={fid('chroma-color')} label="Key color">
                      <div className="flex min-w-0 items-center gap-2">
                        <input id={fid('chroma-color')} type="color" className="h-8 w-11 shrink-0 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={clip.chroma.color}
                          onChange={(e) => onChangeClip(clip.id, { chroma: { ...clip.chroma, color: e.target.value } })} />
                        <span className="truncate text-[12px] text-ink-subtle">{clip.chroma.color}</span>
                      </div>
                    </Field>
                    <div className="flex items-end pb-1">
                      <CheckField label="Despill edges" checked={clip.chroma.despill}
                        onCheckedChange={(checked) => onChangeClip(clip.id, { chroma: { ...clip.chroma, despill: checked } })} />
                    </div>
                  </Row>
                  <RangeField ariaLabel="Similarity" label={<>Similarity — {clip.chroma.similarity.toFixed(2)}</>} min={0.02} max={0.8} step={0.01} value={clip.chroma.similarity}
                    onChange={(value) => onChangeClip(clip.id, { chroma: { ...clip.chroma, similarity: value } })} />
                  <RangeField ariaLabel="Smoothness" label={<>Smoothness — {clip.chroma.smoothness.toFixed(2)}</>} min={0.02} max={0.6} step={0.01} value={clip.chroma.smoothness}
                    onChange={(value) => onChangeClip(clip.id, { chroma: { ...clip.chroma, smoothness: value } })} />
                  <p className="m-0 text-[11px] leading-relaxed text-ink-subtle">Chroma keying processes pixels on the CPU each frame — expect slower scrubbing on long clips.</p>
                </>
              )}
              <RangeField ariaLabel="Speed" label={<>Speed — {clip.speed.toFixed(2)}×</>} min={0.25} max={4} step={0.25} value={clip.speed}
                onChange={(value) => onSpeedChange(clip.id, value)} />
              <span className="text-[10.5px] leading-snug text-ink-subtle tabular-nums">
                Timeline width {clip.duration.toFixed(2)}s · source span {(clip.duration * clip.speed).toFixed(2)}s at {clip.speed.toFixed(2)}×
              </span>
              <CheckField label="Reverse playback (video frames play backwards, in preview and export)" checked={clip.reversed ?? false}
                onCheckedChange={(checked) => onChangeClip(clip.id, { reversed: checked })} />

              <GroupTitle>Keyframes</GroupTitle>
              <Row>
                <Field id={fid('kf-volume')} label="Volume at playhead">
                  <Input id={fid('kf-volume')} type="number" min={0} max={1} step={0.05} className="tabular-nums"
                    value={(clip.keyframes?.volume?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.volume).toFixed(2)}
                    onChange={(e) => {
                      const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                      const value = Math.max(0, Math.min(1, num(e.target.value, clip.volume)));
                      const frames = [...(clip.keyframes?.volume ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                      onChangeClip(clip.id, { keyframes: { ...clip.keyframes, volume: frames } });
                    }} />
                </Field>
                <Field id={fid('kf-opacity')} label="Opacity at playhead">
                  <Input id={fid('kf-opacity')} type="number" min={0} max={1} step={0.05} className="tabular-nums"
                    value={(clip.keyframes?.opacity?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? 1).toFixed(2)}
                    onChange={(e) => {
                      const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                      const value = Math.max(0, Math.min(1, num(e.target.value, 1)));
                      const frames = [...(clip.keyframes?.opacity ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                      onChangeClip(clip.id, { keyframes: { ...clip.keyframes, opacity: frames } });
                    }} />
                </Field>
              </Row>
              <Field id={fid('kf-scale')} label={<>Scale at playhead — {(clip.keyframes?.scale?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.transform.scale).toFixed(2)}×</>}>
                <Input id={fid('kf-scale')} type="number" min={0.1} max={3} step={0.05} className="tabular-nums"
                  value={(clip.keyframes?.scale?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02)?.value ?? clip.transform.scale).toFixed(2)}
                  onChange={(e) => {
                    const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                    const value = Math.max(0.1, Math.min(3, num(e.target.value, clip.transform.scale)));
                    const frames = [...(clip.keyframes?.scale ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value }];
                    onChangeClip(clip.id, { keyframes: { ...clip.keyframes, scale: frames } });
                  }} />
              </Field>
              {clip.keyframes?.x?.length ? (
                <Button variant="ghost" size="sm" type="button" onClick={() => onChangeClip(clip.id, { keyframes: { ...clip.keyframes, x: [] } })}>Clear auto-reframe pan</Button>
              ) : null}
              <Row>
                {(['volume', 'opacity', 'scale'] as const).map((prop) => {
                  const frame = clip.keyframes?.[prop]?.find((f) => Math.abs(f.t - (currentTime - clip.start)) < 0.02);
                  if (!frame) return null;
                  return (
                    <SelectField key={prop} id={fid(`kf-ease-${prop}`)} label={`${prop} easing`} value={frame.easing ?? 'linear'}
                      onChange={(value) => setKeyframeEasing(prop, value as KeyframeEasing)}
                      options={EASINGS.map((easing) => [easing, easing] as const)} />
                  );
                })}
              </Row>
              <Row>
                <Button variant="ghost" size="sm" type="button" onClick={() => {
                  const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                  onChangeClip(clip.id, {
                    keyframes: {
                      ...clip.keyframes,
                      volume: [...(clip.keyframes?.volume ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: clip.volume }],
                      opacity: [...(clip.keyframes?.opacity ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: 1 }],
                      scale: [...(clip.keyframes?.scale ?? []).filter((f) => Math.abs(f.t - t) >= 0.02), { t, value: clip.transform.scale }],
                    },
                  });
                }}>Add at playhead</Button>
                <Button variant="ghost" size="sm" type="button" onClick={() => {
                  const t = Math.max(0, Math.min(clip.duration, currentTime - clip.start));
                  onChangeClip(clip.id, {
                    keyframes: {
                      ...clip.keyframes,
                      volume: clip.keyframes?.volume?.filter((f) => Math.abs(f.t - t) >= 0.02),
                      opacity: clip.keyframes?.opacity?.filter((f) => Math.abs(f.t - t) >= 0.02),
                      scale: clip.keyframes?.scale?.filter((f) => Math.abs(f.t - t) >= 0.02),
                    },
                  });
                }}>Remove at playhead</Button>
              </Row>

              <GroupTitle>Color correction</GroupTitle>
              {([
                ['brightness', 'Brightness', 0, 2, 0.01],
                ['contrast', 'Contrast', 0, 2, 0.01],
                ['saturation', 'Saturation', 0, 2, 0.01],
                ['hue', 'Hue', 0, 360, 1],
                ['blur', 'Blur', 0, 20, 0.5],
                ['sepia', 'Sepia', 0, 1, 0.01],
                ['grayscale', 'Grayscale', 0, 1, 0.01],
              ] as const).map(([key, label, min, max, step]) => (
                <RangeField key={key} ariaLabel={label} min={min} max={max} step={step}
                  label={<>{label} — {(clip.filter[key] as number).toFixed(key === 'hue' || key === 'blur' ? 0 : 2)}</>}
                  value={clip.filter[key] as number}
                  onChange={(value) => onChangeClip(clip.id, { filter: { ...clip.filter, [key]: value } })} />
              ))}
              <Row className="[&>*]:flex-none">
                {COLOR_PRESETS.map((preset) => (
                  <Button key={preset.id} variant="ghost" size="sm" type="button" onClick={() => onChangeClip(clip.id, { filter: { ...preset.filter } })}>
                    {preset.label}
                  </Button>
                ))}
              </Row>
              <Field id={fid('color-grade')} label="Color grade">
                <Select defaultValue="custom" onValueChange={(value) => {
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
                }}>
                  <SelectTrigger id={fid('color-grade')}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">Custom</SelectItem>
                    <SelectItem value="none">None (reset)</SelectItem>
                    <SelectItem value="cinematic">Cinematic</SelectItem>
                    <SelectItem value="noir">Noir</SelectItem>
                    <SelectItem value="warm">Warm film</SelectItem>
                    <SelectItem value="cool">Cool tone</SelectItem>
                    <SelectItem value="neon">Neon</SelectItem>
                    <SelectItem value="portrait">Portrait</SelectItem>
                    <SelectItem value="fade">Faded</SelectItem>
                    <SelectItem value="teal-orange">Teal &amp; orange</SelectItem>
                    <SelectItem value="vintage">Vintage</SelectItem>
                    <SelectItem value="vibrant">Vibrant</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => onChangeClip(clip.id, { filter: { brightness: 1, contrast: 1, saturation: 1, hue: 0, blur: 0, sepia: 0, grayscale: 0 } })}>
                Reset filters
              </Button>

              <GroupTitle>Transitions</GroupTitle>
              <Row>
                <SelectField id={fid('transition-in')} label="Transition in" value={clip.transitionIn}
                  onChange={(value) => onChangeClip(clip.id, { transitionIn: value as Clip['transitionIn'] })}
                  options={[
                    ['none', 'None'], ['fade', 'Fade'], ['crossfade', 'Crossfade'], ['slide', 'Slide'],
                    ['wipe-left', 'Wipe left'], ['push-up', 'Push up'], ['dissolve', 'Dissolve'], ['zoom-in', 'Zoom in'],
                  ]} />
                <SelectField id={fid('transition-out')} label="Transition out" value={clip.transitionOut}
                  onChange={(value) => onChangeClip(clip.id, { transitionOut: value as Clip['transitionOut'] })}
                  options={[['none', 'None'], ['fade', 'Fade']]} />
              </Row>
              <Row>
                <Field id={fid('fade-in')} label="Visual fade in (s)">
                  <Input id={fid('fade-in')} type="number" min={0} max={clip.duration} step={0.1} className="tabular-nums" value={clip.fadeIn.toFixed(1)}
                    onChange={(e) => onChangeClip(clip.id, { fadeIn: Math.max(0, Math.min(clip.duration, Number(e.target.value))) })} />
                </Field>
                <Field id={fid('fade-out')} label="Visual fade out (s)">
                  <Input id={fid('fade-out')} type="number" min={0} max={clip.duration} step={0.1} className="tabular-nums" value={clip.fadeOut.toFixed(1)}
                    onChange={(e) => onChangeClip(clip.id, { fadeOut: Math.max(0, Math.min(clip.duration, Number(e.target.value))) })} />
                </Field>
              </Row>

              <Row>
                <Button variant="ghost" size="sm" onClick={onSplit} disabled={!canSplit} title="Split at playhead (Ctrl+B)">
                  <ScissorsIcon size={15} /> Split
                </Button>
                <Button variant="destructive" size="sm" onClick={onDeleteSelection}>
                  <TrashIcon size={15} /> Delete
                </Button>
              </Row>
            </div>
          )}

          {selection && text && (
            <div className="grid gap-3">
              <Field id={fid('text-body')} label="Text">
                <Textarea id={fid('text-body')} value={text.text} autoFocus onChange={(e) => onChangeText(text.id, { text: e.target.value })} />
              </Field>
              <Row>
                <Field id={fid('text-size')} label="Size">
                  <Input id={fid('text-size')} type="number" min={12} max={240} step={2} className="tabular-nums" value={text.size}
                    onChange={(e) => onChangeText(text.id, { size: Math.max(12, num(e.target.value, text.size)) })} />
                </Field>
                <Field id={fid('text-color')} label="Color">
                  <div className="flex min-w-0 items-center gap-2">
                    <input id={fid('text-color')} type="color" className="h-8 w-11 shrink-0 cursor-pointer rounded-sm border border-hairline-strong bg-surface-2 p-0.5" value={text.color}
                      onChange={(e) => onChangeText(text.id, { color: e.target.value })} />
                    <span className="truncate text-[12px] text-ink-subtle">{text.color}</span>
                  </div>
                </Field>
              </Row>
              <SelectField id={fid('text-animation')} label="Animation" value={text.animation}
                onChange={(value) => onChangeText(text.id, { animation: value as TextOverlay['animation'] })}
                options={[
                  ['none', 'None'], ['fade', 'Fade in/out'], ['slide-up', 'Slide up'], ['slide-left', 'Slide left'],
                  ['typewriter', 'Typewriter'], ['pop', 'Pop'], ['bounce', 'Bounce'], ['scale-in', 'Scale in'],
                  ['glitch', 'Glitch'], ['neon-flicker', 'Neon flicker'], ['word-reveal', 'Word reveal'],
                ]} />
              <SelectField id={fid('caption-preset')} label="Caption style (applies to all captions)" value={captionPreset}
                onChange={(value) => onCaptionPreset(value as CaptionPreset)}
                options={Object.values(CAPTION_PRESETS).map((preset) => [preset.id, preset.label] as const)} />
              <RangeField ariaLabel="Horizontal" label={<>Horizontal — {Math.round(text.x * 100)}%</>} min={0} max={1} step={0.01} value={text.x}
                onChange={(value) => onChangeText(text.id, { x: value })} />
              <RangeField ariaLabel="Vertical" label={<>Vertical — {Math.round(text.y * 100)}%</>} min={0} max={1} step={0.01} value={text.y}
                onChange={(value) => onChangeText(text.id, { y: value })} />
              <Row>
                <Field id={fid('text-start')} label="Start (s)">
                  <Input id={fid('text-start')} type="number" min={0} step={0.1} className="tabular-nums" value={text.start.toFixed(2)}
                    onChange={(e) => onChangeText(text.id, { start: Math.max(0, num(e.target.value, text.start)) })} />
                </Field>
                <Field id={fid('text-length')} label="Length (s)">
                  <Input id={fid('text-length')} type="number" min={0.1} step={0.1} className="tabular-nums" value={text.duration.toFixed(2)}
                    onChange={(e) => onChangeText(text.id, { duration: Math.max(0.1, num(e.target.value, text.duration)) })} />
                </Field>
              </Row>
              <Button variant="destructive" size="sm" className="justify-self-start" onClick={onDeleteSelection}>
                <TrashIcon size={15} /> Delete
              </Button>
            </div>
          )}
        </div>
      </div>
      <div
        className="absolute inset-y-0 left-0 z-20 w-[7px] cursor-col-resize touch-none bg-transparent outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-hairline-strong after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent"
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


