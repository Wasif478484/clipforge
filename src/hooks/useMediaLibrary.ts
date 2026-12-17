import { useCallback, useEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { Clip, MediaAsset, Selection } from '../types';
import type { AppMode, EditorSnapshot, MediaElements, Updater } from '../lib/editorSession';
import { captureAssetThumb, createMediaElement, generateSampleImage, generateSampleVideo, probeAsset, revokeAssetUrl } from '../media';
import { uid } from '../util';

/** One AudioContext for waveform decoding: browsers cap ~6 live contexts and
 *  the decode effect re-runs on every waveform update. */
let waveformCtx: AudioContext | null = null;
const getWaveformCtx = (): AudioContext =>
  (waveformCtx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)());

interface Options {
  assets: MediaAsset[];
  stateRef: RefObject<EditorSnapshot>;
  mediaEls: RefObject<MediaElements>;
  setAssets: (value: Updater<MediaAsset[]>) => void;
  setClips: (value: Updater<Clip[]>) => void;
  setSelection: (value: Updater<Selection>) => void;
  disconnectAssetSource: (assetId: string) => void;
  disconnectClipGain: (clipId: string) => void;
  showToast: (message: string) => void;
  setMode: (mode: AppMode) => void;
  setImageSource: (source: string | null) => void;
  setImageName: (name: string) => void;
}

/**
 * Media library: importing/probing files, backing media elements, thumbnails,
 * waveform decoding and asset deletion.
 */
export function useMediaLibrary({
  assets, stateRef, mediaEls, setAssets, setClips, setSelection,
  disconnectAssetSource, disconnectClipGain, showToast, setMode, setImageSource, setImageName,
}: Options) {
  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [generatingSample, setGeneratingSample] = useState(false);

  useEffect(() => {
    let cancelled = false;
    for (const asset of assets) {
      if (asset.kind === 'audio' || thumbs[asset.id]) continue;
      void captureAssetThumb(asset).then((thumb) => {
        if (!cancelled && thumb) setThumbs((prev) => ({ ...prev, [asset.id]: thumb }));
      });
    }
    return () => { cancelled = true; };
  }, [assets, thumbs]);

  // Decode audio waveforms for assets that may contain an audio track.
  useEffect(() => {
    const audioAssets = assets.filter((a) => a.kind === 'audio' || a.kind === 'video');
    if (audioAssets.length === 0) return;
    let cancelled = false;
    const ctx = getWaveformCtx();
    (async () => {
      for (const asset of audioAssets) {
        if (waveforms[asset.id]) continue;
        try {
          const res = await fetch(asset.url);
          const buf = await res.arrayBuffer();
          const audioBuf = await ctx.decodeAudioData(buf);
          const data = audioBuf.getChannelData(0);
          const buckets = 80;
          const bucketSize = Math.floor(data.length / buckets);
          const peaks: number[] = [];
          for (let i = 0; i < buckets; i++) {
            let max = 0;
            for (let j = 0; j < bucketSize; j++) {
              const v = Math.abs(data[i * bucketSize + j] ?? 0);
              if (v > max) max = v;
            }
            peaks.push(max);
          }
          if (!cancelled) {
            setWaveforms((prev) => ({ ...prev, [asset.id]: peaks }));
          }
        } catch {
          // ignore decode errors
        }
      }
    })();
    return () => { cancelled = true; };
  }, [assets, waveforms]);

  const addAssets = useCallback((items: MediaAsset[]) => {
    for (const asset of items) mediaEls.current.set(asset.id, createMediaElement(asset));
    setAssets((prev) => [...prev, ...items]);
  }, [mediaEls, setAssets]);

  /** Delete an asset: revoke its object URL, drop its element and any clips using it. */
  const handleDeleteAsset = useCallback((assetId: string) => {
    const dependentCount = stateRef.current.clips.filter((clip) => clip.assetId === assetId).length;
    if (dependentCount > 0 && !window.confirm(`Remove this media and its ${dependentCount} timeline clip${dependentCount === 1 ? '' : 's'}?`)) return;
    const asset = stateRef.current.assets.find((a) => a.id === assetId);
    if (asset) {
      revokeAssetUrl(asset);
      disconnectAssetSource(assetId);
      mediaEls.current.delete(assetId);
    }
    setAssets((prev) => prev.filter((a) => a.id !== assetId));
    setClips((prev) => prev.filter((c) => {
      if (c.assetId !== assetId) return true;
      disconnectClipGain(c.id);
      return false;
    }));
    setSelection((sel) => {
      if (sel?.type === 'clip') {
        const stillThere = stateRef.current.clips.some((c) => c.id === sel.id && c.assetId !== assetId);
        return stillThere ? sel : null;
      }
      return sel;
    });
    setWaveforms((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
    setThumbs((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  }, [stateRef, mediaEls, disconnectAssetSource, disconnectClipGain, setAssets, setClips, setSelection]);

  const handleOpenImage = useCallback(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      setImageSource(url);
      setImageName(file.name);
      setMode('image');
    };
    input.click();
  }, [setImageSource, setImageName, setMode]);

  const handleImportImage = useCallback((files: FileList | File[]) => {
    const file = Array.from(files)[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setImageSource(url);
    setImageName(file.name);
    setMode('image');
  }, [setImageSource, setImageName, setMode]);

  const handleImportFiles = useCallback((files: FileList | File[]) => {
    void (async () => {
      const probed: MediaAsset[] = [];
      for (const file of Array.from(files)) {
        const supported = file.type.startsWith('video/') || file.type.startsWith('audio/') || file.type.startsWith('image/');
        if (!supported) {
          showToast(`Skipped unsupported file: ${file.name}`);
          continue;
        }
        if (file.size > 2 * 1024 * 1024 * 1024) {
          showToast(`Skipped ${file.name}: files larger than 2 GB are not supported.`);
          continue;
        }
        const asset = await probeAsset(file);
        if (asset) probed.push(asset);
        else console.warn('Skipped unreadable file:', file.name);
      }
      if (probed.length) {
        addAssets(probed);
        setMode('video');
        showToast(`Imported ${probed.length} file${probed.length === 1 ? '' : 's'}.`);
      } else {
        showToast('Could not read those files.');
      }
    })();
  }, [addAssets, showToast, setMode]);

  const handleGenerateSampleVideo = useCallback(() => {
    setGeneratingSample(true);
    generateSampleVideo()
      .then((sample) => addAssets([{ id: uid(), ...sample }]))
      .then(() => showToast('Sample video added — press + to put it on the timeline.'))
      .catch((err: unknown) => showToast(`Sample generation failed: ${err instanceof Error ? err.message : 'unknown error'}`))
      .finally(() => setGeneratingSample(false));
  }, [addAssets, showToast]);

  const handleGenerateSampleImage = useCallback(() => {
    generateSampleImage()
      .then((sample) => addAssets([{ id: uid(), ...sample }]))
      .then(() => showToast('Sample image added.'))
      .catch(() => showToast('Sample image generation failed.'));
  }, [addAssets, showToast]);

  return {
    waveforms,
    setWaveforms,
    thumbs,
    generatingSample,
    addAssets,
    handleDeleteAsset,
    handleOpenImage,
    handleImportImage,
    handleImportFiles,
    handleGenerateSampleVideo,
    handleGenerateSampleImage,
  };
}
