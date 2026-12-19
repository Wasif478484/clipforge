# ClipForge UI stack upgrade — design

**Status:** proposed (awaiting approval)
**Date:** 2026-12-19
**Approach:** B, full Tailwind rewrite (user's pick, 2026-12-19)

## Intent

Move ClipForge from hand-rolled CSS controls to a 2026 UI stack: Tailwind CSS v4 + shadcn/ui (Radix) across the whole editor workspace, and Magic UI-style animated components on the landing page. Keep the ClipForge look from `design-system/clipforge/MASTER.md` and keep editing at 60fps. Every feature and every test stays.

## Goals

- Tailwind v4 configured with the MASTER palette as theme tokens, and every editor component styled with utilities. `src/styles.css` ends up as the Tailwind entry plus a small base layer, with no component selectors left.
- shadcn/Radix primitives for select, checkbox/switch, slider, dialog, dropdown menu, tabs, tooltip, command palette and toasts (Sonner).
- Landing page gets animated border beam on the hero mockup, spotlight feature cards, a marquee/bento capabilities strip, hero text reveal and a shiny pill CTA, all honoring `prefers-reduced-motion`.
- Zero horizontal overflow at 1280×800 for `/` and the editor.
- Full gate green: lint, `tsc -b`, 196 unit tests, build, 7 e2e tests.

## Non-goals

- No product or render changes: export, captions, keyframes, reframe, recents, sharing keep their behavior.
- No landing copy redesign and no new sections beyond the effects.
- No Electron main-process changes.
- No new icon set: keep `src/icons.tsx`.

## Anti-goals (what would make this a failure)

- Any animation, blur or glow over the video canvas or inside the editor workspace.
- Dropping accessible names the tests and keyboard users depend on.
- Keeping a parallel hand-written component CSS system "for safety". The point of B is one system.
- Palette drift from MASTER.

## Constraints

- `base: './'` must keep working for Electron (`file://`).
- React 19, TypeScript 7 strict, `exactOptionalPropertyTypes`, `noUnusedLocals`.
- Tailwind v4 is the current major; confirm `@tailwindcss/vite` works with Vite 8 first, fall back to the PostCSS plugin if it does not.
- Existing tests must pass unmodified where possible. An e2e selector may change only when Radix necessarily changes the semantics, in the same commit, with a note.

## Current state (recon)

- `src/styles.css` is 1069 lines and drives 12 hand-rolled components.
- Native control usage: Inspector 9, TopBar 5, ImageEditor 2, Dashboard 2, RecorderModal 1.
- `<select>` in TopBar, ImageEditor, Dashboard, Inspector; dialogs in App, TopBar, RecorderModal; custom command palette and custom toast already exist.
- 196 unit tests in 26 files, 7 Playwright e2e tests.

## Approaches considered

- **A. Layered migration.** Keep layout CSS, bring shadcn in only for controls. Rejected by the user in favor of one system.
- **B. Full Tailwind rewrite (chosen).** Every editor component styled with utilities; `styles.css` reduced to the Tailwind entry and base layer.
- **C. shadcn on new surfaces only.** Rejected: leaves native controls in place.

## Design

### 1. Setup

Dependencies: `tailwindcss`, `@tailwindcss/vite`, `class-variance-authority`, `clsx`, `tailwind-merge`; Radix `react-slot`, `react-label`, `react-select`, `react-checkbox`, `react-switch`, `react-slider`, `react-dialog`, `react-dropdown-menu`, `react-tabs`, `react-tooltip`, `react-popover`, `react-separator`, `react-scroll-area`, `react-progress`; `cmdk`; `sonner`.

`src/icons.tsx` stays the icon source (no `lucide-react`).

- `vite.config.ts`: add `tailwindcss()` and the `@` → `src` alias.
- `tsconfig.app.json`: `baseUrl: "."`, `paths: { "@/*": ["./src/*"] }`.
- `src/styles.css` becomes the Tailwind entry: `@import "tailwindcss";`, `@theme inline` mapping `--color-canvas`, `--color-surface-1..4`, `--color-accent`, `--color-ink*`, `--color-hairline*` to the existing CSS variables, `:root` holding the MASTER values, and a base layer for html/body/root, selection, scrollbars, focus-visible and reduced motion.

### 2. UI primitives (`src/components/ui/`)

`button`, `input`, `textarea`, `label`, `select`, `checkbox`, `switch`, `slider`, `dialog`, `dropdown-menu`, `tabs`, `tooltip`, `command`, `sonner`, `card`, `badge`, `separator`, `scroll-area`, `progress`, `popover`.

Variants via `cva`; colors only from theme tokens. The App's existing `showToast` API is kept and routed to Sonner inside `App.tsx`, so no caller changes. The command palette stays on Ctrl+K, rebuilt with `cmdk`.

### 3. Editor migration, in batches (each batch ends with the full gate)

1. **TopBar**: DropdownMenu for Templates, Sticker and `•••`; Dialog for export and shortcuts; Select for export format/quality/bitrate; Tooltip on icon buttons; Button variants. Single row at 1280 with zero overflow is preserved.
2. **Inspector**: Tabs (6 sections), Select for enum fields, Switch/Checkbox, Slider for ranges, Input for text/number, Tooltip on hint text. The resizable panel keeps its pointer handler.
3. **Timeline, Stage, MediaPanel**: toolbar buttons + Tooltip, Slider for zoom, utilities for layout. Drag, ruler, waveform, trim and playhead logic stay untouched.
4. **App shell, AuthGate, Dashboard, RecorderModal, ExportLoader, ImageEditor, ShareView, ErrorBoundary**: dark studio cards, consistent micro-transitions; ImageEditor canvas logic untouched.
5. **Cleanup**: delete the remaining component CSS from `styles.css`, confirm no orphan classes, re-run the gate.

### 4. Landing page

Keep `landing.css` and the kit for layout. Add `src/landing/kit/` motion components built on the installed `motion` plus CSS:

- **Hero heading** → per-word text reveal. This replaces the existing GSAP `h1` tween only; the other GSAP entrances stay (gsap remains a dependency).
- **Hero art** → animated border beam. The existing GSAP entrance tween stays; the two don't fight.
- **`#tools` section** → spotlight hover on each `.tool` card and a bento-grid re-layout, with a marquee strip inside `#tools` above the grid for capability keywords. No new top-level section, so the non-goal holds.
- **Hero primary CTA** → shiny pill. The closing CTA stays a plain button.
- The hero pause button stays scoped to the three.js scene. New effects are ambient CSS/motion and all honor `prefers-reduced-motion`; the three.js hero scene and its fallback are untouched.

### 5. Verification

- After each batch: `npm run lint && npx tsc -b && npm test && npm run build && npm run e2e`.
- Final: the 1280×800 overflow assertion (in `e2e/smoke.spec.ts`) plus the ad-hoc Playwright measurement script kept outside the repo (temp), run manually against the deployed alias `https://clipforge-three-kappa.vercel.app`.
- 60fps is enforced by constraint, not instrumentation: no animation or blur in the editor, transforms/opacity only, Radix portals for overlays. Adding perf instrumentation is out of scope (my call).
- e2e: all 7 tests kept; any selector update noted in the commit.

## Decisions (mine unless noted)

- Tailwind v4 CSS-first config, no `tailwind.config.js`.
- Vendor the shadcn component files by hand instead of running the CLI (no prompts, exact control over tokens).
- Sonner behind the existing `showToast` API.
- Keep `src/icons.tsx`; no `lucide-react`.

## Risks and mitigations

- **Vite 8 + `@tailwindcss/vite`:** smoke-test right after install; fall back to `@tailwindcss/postcss`.
- **Preflight vs existing layout:** port what the layout needs into the base layer; visual QA at 1280 after batch 1.
- **Radix semantics vs e2e:** preserve names and roles; only unavoidable selector updates, noted.
- **ImageEditor size (42 KB):** migrate last; canvas logic untouched.
- **Performance:** no animations or blur in the editor; Radix portals only for overlays.

## Acceptance

- Full gate green.
- No native `select`, `checkbox`, range slider, custom dropdown, tab strip or tooltip left in editor components.
- `styles.css` contains no component selectors.
- Palette only from MASTER tokens.
- Landing effects present and disabled under reduced motion.

## Open questions

None blocking.
