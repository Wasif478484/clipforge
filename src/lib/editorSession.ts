// Shared hook-facing types: the live editor snapshot that stable callbacks
// read through a ref, the map of backing media elements, and the updater shape
// the zustand store setters accept.
import type { Clip, MediaAsset, TextOverlay, TrackSettingsMap } from '../types';

export interface EditorSnapshot {
  assets: MediaAsset[];
  clips: Clip[];
  texts: TextOverlay[];
  duration: number;
  trackSettings: TrackSettingsMap;
}

export type MediaElement = HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
export type MediaElements = Map<string, MediaElement>;

/** Top-level app mode: landing, dashboard, image editor or video workspace. */
export type AppMode = 'home' | 'video' | 'image' | 'dashboard';

export type Updater<T> = T | ((previous: T) => T);
