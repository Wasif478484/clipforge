# ClipForge

[![License: MIT](https://img.shields.io/badge/License-MIT-35e0c0.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Wasif478484/clipforge)](https://github.com/Wasif478484/clipforge/releases/latest)
[![Build](https://github.com/Wasif478484/clipforge/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/Wasif478484/clipforge/releases)

A free, open-source video editor for the browser **and the desktop**. Timeline
editing, text overlays, and one-click export — all media stays on your device,
nothing is uploaded.

**Not affiliated with CapCut or ByteDance.** ClipForge is an independent project
built from public web standards (Canvas, WebCodecs-era APIs, MediaRecorder) as an
open alternative for people who want a CapCut-style editor they can own and modify.

![ClipForge landing page with the 3D editor hero](docs/assets/landing-preview.png)

## Features (MVP)

- Import video / audio / image files, or generate sample assets in-browser
- Multi-track timeline (V2 · V1 · A1 · T1) — drag to move, edge handles to trim
- 16:9 / 9:16 / 1:1 canvas, real-time preview compositor (Canvas 2D)
- Text overlays with size, color and position controls
- Per-clip volume, mute, frame fit (fill / letterbox)
- Split at playhead (`Ctrl/Cmd+B`), `Space` play/pause, `Delete` to remove
- Export to **WebM** (VP9) via `MediaRecorder` — plays through in real time
- Export quality presets: 720p, 1080p and 4K with low / medium / high bitrate
- Local background removal with vendored MediaPipe WASM and Selfie Segmenter model
- Local MP4 transcoding with vendored FFmpeg WASM
- Local storage diagnostics with low-storage warnings before project caching/export
- Whisper captions (local; the first run downloads the model), caption presets, `.srt` / `.vtt` import and export
- Audio tools: silence removal, beat markers, normalize, auto-duck (keeps existing keyframes), voiceover recording
- Keyframes with easing, visual and audio fade handles, masks, chroma key, adjustment layers, freeze frames
- Screen / webcam / picture-in-picture recorder, auto-reframe to 9:16
- Starter templates, marquee selection, close-gaps, media filter/search, shortcuts sheet
- Side exports: PNG frame, WAV/MP3 audio, animated GIF
- Share links for finished cuts (deployments with a Supabase backend)

## Stack

React 19 · TypeScript · Vite · Canvas 2D · Web Audio API · MediaRecorder

No server, no upload, no account. Static hosting is enough (Vercel, Netlify, GitHub Pages).

## Download

ClipForge ships as a real desktop app, not just a website — grab installers from
[GitHub Releases](https://github.com/Wasif478484/clipforge/releases/latest):

- **Windows (x64)** — `ClipForge-<v>-Setup-x64.exe` (guided installer) or `ClipForge-<v>-Portable-x64.exe`
- **macOS (universal)** — `ClipForge-<v>-macOS-universal.dmg`
- **Linux (x64)** — `ClipForge-<v>-Linux-x64.AppImage`

Binaries are **not yet code-signed**, so expect SmartScreen / Gatekeeper
warnings on first launch (see the release notes) — signed builds are roadmap.

Windows and macOS code signing is not configured; macOS/Linux binaries are
built by CI on every tagged release.

### Build the desktop app yourself

```bash
npm install
npm run desktop:build   # vite build + electron-builder → release/
```

Outputs platform installers under `release/`.
Electron (Chromium) wraps the exact same web build — same UI, same local-only
processing, no telemetry.

## Develop

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check + production build → dist/
npm run preview  # serve the production build locally
```

### Optional Supabase setup

The public web app opens directly on the landing page and does not require an
account. Supabase is reserved for future cloud features; local editing and
exports work without it. If cloud access is added, copy the project URL and
publishable key into `.env.local`:

```text
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

The same values must be added to the Vercel project for Preview and Production.
Never add a Supabase service-role key to frontend environment variables.

### Enable cloud projects

Cloud project storage is opt-in; local IndexedDB projects continue to work without it.
Apply both migrations from the Supabase SQL Editor, in order:

1. `supabase/migrations/20261106220000_project_storage.sql` — projects,
   project_versions and project_assets tables with Row Level Security so
   authenticated users can only access their own rows.
2. `supabase/migrations/20261112000000_asset_storage_bucket.sql` — the private
   `project-assets` storage bucket with owner-only object policies. This is
   what powers media sync: saving uploads each project's media files (missing
   ids only, re-saves are cheap), and opening a cloud project downloads them
   again automatically. Media files live under `<user-id>/<project-id>/` in
   the bucket; the leading folder must equal the caller's `auth.uid()`.
   The bucket's per-file size limit is 500 MB — raise it in the SQL if you
   need longer videos.

Then set `VITE_SUPABASE_CLOUD_PROJECTS=true` in the deployment environment
and redeploy.

## Deploy (Vercel)

```bash
npx vercel        # preview deployment
npx vercel --prod # production
```

`vercel.json` SPA rewrites are included; the build output is `dist/`.

## What's new in v0.3.0

- Phase D feature set: captions, audio tools, keyframes, masks/chroma, adjustment layers, freeze frames, auto-reframe, the recorder, side exports and starter templates.
- New UI stack: Tailwind CSS v4 + shadcn/Radix primitives across the editor, and a motion kit on the landing page. Editor interactions stay instant; animation lives on the landing page only.
- Preview quality control (Full / 1/2 / 1/4) that never lowers export resolution: exports always render on their own full-resolution canvas.
- Reversed clips now export the same as the live preview (the offline MP4 path maps source time backwards within the trimmed span).

## Roadmap

- [x] Local MediaPipe and FFmpeg WASM assets
- [x] Export presets, transitions, effects, and keyframes
- [x] Project save/load (IndexedDB + portable `.clipforge.json`)
- [x] Responsive layout, accessibility improvements, and local smoke tests
- [x] Storage diagnostics and low-storage warnings
- [x] Timeline snapping, markers, and in/out points
- [x] Persisted track lock, mute, and visibility controls with ripple deletion
- [x] SRT/VTT caption import, preview, project save/load, and export
- [x] Offline shell, installable web manifest, and service-worker caching
- [x] Electron IPC file handlers and menu action events
- [x] Supabase project storage schema with ownership policies and typed client service
- [ ] Extract the remaining editor callbacks into focused hooks and migrate all App state to the editor store
- [ ] Server-side render option for faster exports (headless FFmpeg)
- [ ] Captions (Whisper WASM) and auto-subtitles
- [ ] Audio denoise (RNNoise) and background matting (MediaPipe)
- [ ] Collaboration (Yjs CRDT)

Online rendering, collaboration, transcription, and denoise require a separate
authenticated service deployment; the static Vercel app intentionally remains
local-first and does not simulate completion of those operations.

## Performance and privacy

Media processing runs in the browser or Electron renderer. MediaPipe and FFmpeg
runtime assets are shipped under `public/`, so background removal and MP4
transcoding do not contact a CDN at runtime. Keep preview filters lightweight,
prefer clip thumbnails over repeatedly decoding source media, and use the
timeline zoom and export quality controls to balance fidelity and memory use.

## License

MIT — see [LICENSE](LICENSE).
