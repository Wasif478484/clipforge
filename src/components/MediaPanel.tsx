import { useEffect, useRef, useState } from 'react';
import type { Clip, MediaAsset, MediaKind } from '../types';
import { clamp, formatClock } from '../util';
import { FilmIcon, MusicIcon, ImageIcon, PlusIcon, UploadIcon, SparklesIcon, ImagePlusIcon } from '../icons';
import RecorderModal from './RecorderModal';

/* Persisted panel width. The CSS var is set on <html> so .workspace picks it up. */
const MEDIA_VAR = '--panel-w';
const MEDIA_KEY = 'clipforge-layout-media-width';
const MEDIA_DEFAULT = 292;
const MEDIA_MIN = 200;
const MEDIA_MAX = 520;

const readStoredWidth = (): number => {
  try {
    const raw = Number(localStorage.getItem(MEDIA_KEY));
    return Number.isFinite(raw) && raw >= MEDIA_MIN && raw <= MEDIA_MAX ? raw : MEDIA_DEFAULT;
  } catch {
    return MEDIA_DEFAULT;
  }
};

const persistWidth = (value: number) => {
  try { localStorage.setItem(MEDIA_KEY, String(value)); } catch { /* storage unavailable */ }
};
interface Props {
  assets: MediaAsset[];
  onImportFiles: (files: FileList | File[]) => void;
  onGenerateSampleVideo: () => void;
  onGenerateSampleImage: () => void;
  onAddToTimeline: (assetId: string) => void;
  onDeleteAsset: (assetId: string) => void;
  generatingSample: boolean;
}

const KIND_ICON: Record<MediaKind, typeof FilmIcon> = { video: FilmIcon, audio: MusicIcon, image: ImageIcon };
const TrashGlyph = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </svg>
);

interface Props {
  assets: MediaAsset[];
  onImportFiles: (files: FileList | File[]) => void;
  onGenerateSampleVideo: () => void;
  onGenerateSampleImage: () => void;
  onAddToTimeline: (assetId: string) => void;
  generatingSample: boolean;
  recordingVoiceover: boolean;
  onToggleVoiceover: () => void;
  /** A finished screen/webcam take; the caller adds it and places the clip. */
  onRecorded: (asset: MediaAsset, clip: Clip) => void;
  /** Timeline playhead at the moment the take finishes. */
  playhead: () => number;
  showToast: (message: string) => void;
}

export default function MediaPanel({
  assets,
  onImportFiles,
  onGenerateSampleVideo,
  onGenerateSampleImage,
  onAddToTimeline,
  onDeleteAsset,
  generatingSample,
  recordingVoiceover,
  onToggleVoiceover,
  onRecorded,
  playhead,
  showToast,
}: Props) {
  const [width, setWidth] = useState(readStoredWidth);
  const [kindFilter, setKindFilter] = useState<'all' | MediaKind>('all');
  const [query, setQuery] = useState('');
  const [recorderOpen, setRecorderOpen] = useState(false);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  useEffect(() => {
    document.documentElement.style.setProperty(MEDIA_VAR, `${width}px`);
  }, [width]);

  const visibleAssets = assets.filter((asset) =>
    (kindFilter === 'all' || asset.kind === kindFilter)
    && asset.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <aside className="panel media-panel" aria-label="Media browser">
      <div className="panel-scroll">
      <div className="panel-section">
        <h2 className="panel-title">
          Media
          {assets.length > 0 && <span className="count-chip">{assets.length}</span>}
        </h2>

        <label className="import-zone">
          <input
            type="file"
            accept="video/*,audio/*,image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) onImportFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <UploadIcon size={22} strokeWidth={1.8} />
          <strong>Import media</strong>
          <span>Click to browse or drop files —<br />video, audio, images</span>
        </label>

        <div className="sample-row">
          <button className="btn ghost small" style={{ flex: 1 }} onClick={onGenerateSampleVideo} disabled={generatingSample}>
            <SparklesIcon size={15} />
            {generatingSample ? 'Generating…' : 'Sample video'}
          </button>
          <button className="btn ghost small" style={{ flex: 1 }} onClick={onGenerateSampleImage} disabled={generatingSample}>
            <ImagePlusIcon size={15} />
            Sample image
          </button>
        </div>

        <div className="sample-row">
          <button className={`btn small ${recordingVoiceover ? 'danger' : 'ghost'}`} style={{ flex: 1 }} onClick={onToggleVoiceover} aria-pressed={recordingVoiceover}>
            <MusicIcon size={15} />
            {recordingVoiceover ? 'Stop recording' : 'Record voiceover'}
          </button>
        </div>

        <div className="sample-row">
          <button className="btn ghost small" style={{ flex: 1 }} onClick={() => setRecorderOpen(true)}>
            <FilmIcon size={15} />
            Record screen
          </button>
        </div>

        {assets.length > 0 && (
          <>
            <div className="media-filters" role="group" aria-label="Filter media by type">
              {(['all', 'video', 'audio', 'image'] as const).map((kind) => (
                <button
                  key={kind}
                  className={`chip-toggle${kindFilter === kind ? ' active' : ''}`}
                  aria-pressed={kindFilter === kind}
                  onClick={() => setKindFilter(kind)}
                >
                  {kind === 'all' ? 'All' : kind[0].toUpperCase() + kind.slice(1)}
                </button>
              ))}
            </div>
            <input
              className="media-search"
              type="search"
              placeholder="Search media…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search media by name"
            />
          </>
        )}

        {assets.length > 0 ? (
          visibleAssets.length > 0 ? (
          <ul className="asset-list">
            {visibleAssets.map((asset) => {
              const KindIcon = KIND_ICON[asset.kind];
              return (
                <li className="asset" key={asset.id} draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-clipforge-asset', asset.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                >
                  <div className={`asset-icon ${asset.kind}`} aria-hidden="true">
                    <KindIcon size={19} strokeWidth={1.8} />
                  </div>
                  <div className="asset-meta">
                    <div className="asset-name" title={asset.name}>{asset.name}</div>
                    <div className="asset-sub">
                      {asset.kind} · {formatClock(asset.duration)}{asset.width ? ` · ${asset.width}×${asset.height}` : ''}
                    </div>
                  </div>
                  <button className="add-btn" onClick={() => onDeleteAsset(asset.id)} title={`Remove ${asset.name}`} aria-label={`Remove ${asset.name} from the project`}>
                    <TrashGlyph />
                  </button>
                  <button className="add-btn" onClick={() => onAddToTimeline(asset.id)} title="Add to timeline" aria-label={`Add ${asset.name} to timeline`}>
                    <PlusIcon size={16} strokeWidth={2.4} />
                  </button>
                </li>
              );
            })}
          </ul>
          ) : (
            <p className="muted-note">No media matches that filter.</p>
          )
        ) : (
          <div className="empty-state">
            <div className="empty-tile"><FilmIcon size={26} strokeWidth={1.6} /></div>
            <p><b>No media yet</b></p>
            <p>Import files or generate a sample. Everything is processed in your browser.</p>
          </div>
        )}
      </div>

      <div className="legal">
        ClipForge is free and open source (MIT). Independent project — not affiliated with or endorsed by CapCut or ByteDance.
        All media stays on your device; nothing is uploaded.
      </div>
      </div>
      <div
        className="panel-resize media-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize media panel"
        aria-valuemin={MEDIA_MIN}
        aria-valuemax={MEDIA_MAX}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        title="Drag to resize the media panel · double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeRef.current = { startX: e.clientX, startWidth: width };
        }}
        onPointerMove={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          setWidth(clamp(r.startWidth + (e.clientX - r.startX), MEDIA_MIN, MEDIA_MAX));
        }}
        onPointerUp={(e) => {
          const r = resizeRef.current;
          if (!r) return;
          resizeRef.current = null;
          const value = clamp(r.startWidth + (e.clientX - r.startX), MEDIA_MIN, MEDIA_MAX);
          setWidth(value);
          persistWidth(value);
          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        }}
        onPointerCancel={() => { resizeRef.current = null; }}
        onDoubleClick={() => { setWidth(MEDIA_DEFAULT); persistWidth(MEDIA_DEFAULT); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 48 : 16;
          let next: number | null = null;
          if (e.key === 'ArrowRight') next = width + step;
          else if (e.key === 'ArrowLeft') next = width - step;
          else if (e.key === 'Home') next = MEDIA_DEFAULT;
          if (next === null) return;
          e.preventDefault();
          const value = clamp(next, MEDIA_MIN, MEDIA_MAX);
          setWidth(value);
          persistWidth(value);
        }}
      />
      {recorderOpen && (
        <RecorderModal onClose={() => setRecorderOpen(false)} onRecorded={onRecorded} playhead={playhead} showToast={showToast} />
      )}
    </aside>
  );
}
