# Changelog

## Unreleased

- Added local MediaPipe Selfie Segmenter WASM/model assets and local FFmpeg core assets.
- Added clip thumbnails, video waveforms, keyframes, advanced transitions, export presets, and off-screen hero pausing.
- Added strict TypeScript settings, focused Vitest coverage, a Playwright smoke test, responsive editor layout, and an Electron preload bridge.
- Added render-performance protections: throttled playback UI updates, cached canvas filters, and high-blur warnings.

## v0.3.0

- Phase D feature set: Whisper captions with presets and SRT/VTT import/export, audio tools (silence removal, beats, normalize, auto-duck, voiceover), keyframes with easing, masks and chroma key, adjustment layers, freeze frames, auto-reframe, screen/webcam/PiP recorder, PNG/WAV/MP3/GIF side exports, starter templates, marquee selection, close-gaps and media search.
- UI stack upgrade: Tailwind CSS v4 + shadcn/Radix across the editor, with a motion kit (text reveal, border beam, spotlight cards, marquee, shiny CTA) on the landing page.
- Preview quality control (Full / 1/2 / 1/4) decoupled from export resolution; exports always render full-size.
- Reversed clips export identically to the live preview.
- Auto-duck preserves and multiplies existing volume keyframes; Whisper model downloads show progress and can be cancelled.
- Lint is clean (0 errors, 0 warnings).

