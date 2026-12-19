# ClipForge UI Stack Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move ClipForge to Tailwind CSS v4 + shadcn/Radix across the whole editor workspace, and add Magic UI-style motion to the landing page, with the MASTER palette, 60fps editing, and every existing feature and test intact.

**Architecture:** Tailwind v4 is the only styling system in the editor: one CSS entry (`src/styles.css`) exposes the MASTER tokens through `@theme inline`, vendored shadcn primitives live in `src/components/ui/`, and each editor component is migrated to utilities + Radix in its own batch. The landing page keeps its CSS layout and gains a small `motion`-based kit. The video canvas, timeline math, export, captions and storage logic are never touched.

**Tech Stack:** React 19, TypeScript 7, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui patterns (Radix primitives, `cva`, `clsx`, `tailwind-merge`), `cmdk`, `sonner`, `motion`, `three`, `gsap`.

**Spec:** `docs/superpowers/specs/2026-12-19-ui-stack-upgrade-design.md`

## Global Constraints

- Palette only: canvas `#1c1c1c`, surfaces `#202020` `#262626` `#2e2e2e` `#383838`, accent `#3ecf8e`, ink `#f5f5f5`, hairlines `rgba(255,255,255,.08)` / `.16`, on-accent `#171717`. No raw hex in components; utilities or theme vars only.
- `tabular-nums` on every numeric readout.
- No animation, blur or glow inside the editor workspace. Landing motion only under `src/landing/`, gated by `prefers-reduced-motion`.
- `base: './'` stays; the Electron `file://` build must keep working.
- Do not touch the render pipeline, export, captions, timeline math, storage or the video canvas drawing code. Only markup, classes and control primitives change.
- Accessible names and roles used by tests (`Export`, `Play`, `Templates ▾`, `Starter templates`, `Media browser`, `Timeline`, tab labels) stay the same.
- Every task ends with: `npm run lint && npx tsc -b && npm test && npm run build && npm run e2e`.
- Keep `src/icons.tsx`; do not add `lucide-react`.
- Component CSS is deleted from `src/styles.css` in the same task that migrates the component.

## Review Focus

- **Keyboard and focus after Radix:** menus, dialogs, tabs and sliders must open with the keyboard, close on Escape, and return focus to their trigger. Tested in Task 4 (Templates menu) and Task 7 (command palette).
- **Electron build:** `base: './'` and relative asset URLs must survive the Vite/Tailwind config change. Checked in Task 1 and Task 11.
- **High-frequency controls:** inspector and timeline sliders must not re-render the whole editor on every pointer move. Checked in Task 5 (slider keyboard/onChange wiring).
- **Tailwind preflight vs. hand-tuned layout:** the landing hero, timeline absolute positioning and modal stacking are sensitive to resets. Checked by the existing 1280×800 overflow e2e after Task 1.
- **Radix semantics in jsdom and Playwright:** Select/Dialog/Tabs must stay testable. Covered by Task 3 jsdom tests and the existing e2e suite.

---

### Task 1: Tailwind v4 foundation

**Files:**
- Modify: `package.json`, `vite.config.ts`, `tsconfig.app.json`, `src/styles.css`
- Create: `src/lib/utils.ts`, `src/lib/utils.test.ts`

**Interfaces:**
- Produces: `cn(...inputs: ClassValue[]): string` from `@/lib/utils`; Tailwind utilities `bg-canvas`, `bg-surface-1..4`, `text-ink`, `text-ink-muted`, `text-ink-subtle`, `border-hairline`, `border-hairline-strong`, `text-accent`, `bg-accent`, `text-on-accent`, and `rounded-sm|md|lg` mapped to the MASTER radii.

- [ ] **Step 1: Write the failing test** in `src/lib/utils.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { cn } from './utils';

describe('cn', () => {
  it('merges conflicting tailwind classes, last one wins', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run src/lib/utils.test.ts`
Expected: FAIL, cannot resolve `./utils`.

- [ ] **Step 3: Install the toolchain**

Run: `npm i -D tailwindcss @tailwindcss/vite`
Run: `npm i class-variance-authority clsx tailwind-merge`

- [ ] **Step 4: Configure Vite and TypeScript**

`vite.config.ts`:

```ts
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
```

`tsconfig.app.json` compilerOptions additions: `"baseUrl": "."`, `"paths": { "@/*": ["./src/*"] }`.

- [ ] **Step 5: Create `src/lib/utils.ts`**

```ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
```

- [ ] **Step 6: Make `src/styles.css` the Tailwind entry**

Prepend, keeping the existing 1069 lines below for now (they are deleted task by task):

```css
@import "tailwindcss";

@theme inline {
  --color-canvas: var(--canvas);
  --color-surface-1: var(--surface-1);
  --color-surface-2: var(--surface-2);
  --color-surface-3: var(--surface-3);
  --color-surface-4: var(--surface-4);
  --color-ink: var(--ink);
  --color-ink-muted: var(--ink-muted);
  --color-ink-subtle: var(--ink-subtle);
  --color-hairline: var(--hairline);
  --color-hairline-strong: var(--hairline-strong);
  --color-accent: var(--accent);
  --color-accent-hover: var(--accent-hover);
  --color-accent-press: var(--accent-press);
  --color-on-accent: var(--on-accent);
  --color-destructive: var(--destructive);
  --color-success: var(--success);
  --radius-sm: var(--r-sm);
  --radius-md: var(--r-md);
  --radius-lg: var(--r-lg);
}

@layer base {
  :root {
    --background: var(--canvas);
    --foreground: var(--ink);
    --border: var(--hairline);
    --ring: var(--accent);
  }
  * { border-color: var(--hairline); }
  body { background: var(--canvas); color: var(--ink); }
}
```

The existing `:root` block already carries the MASTER tokens and `color-scheme: dark`. Do not duplicate them.

- [ ] **Step 7: Run the gate**

Run: `npm run lint && npx tsc -b && npm test && npm run build && npm run e2e`
Expected: all green, 197 unit tests (196 + `cn`). If preflight breaks the landing or timeline layout, port the needed reset overrides into `@layer base` until the overflow e2e and a 1280 screenshot are clean again.

- [ ] **Step 8: Confirm the Electron build stays relative**

Run: `npm run build`, then inspect `dist/index.html`.
Expected: asset URLs start with `./` (not `/`).

- [ ] **Step 9: Commit**

`git add ... && git commit -m "chore: add Tailwind v4 foundation and theme tokens"`

---

### Task 2: Core UI primitives

**Files:**
- Create: `src/components/ui/button.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `badge.tsx`, `card.tsx`, `separator.tsx`, `tooltip.tsx`, `switch.tsx`, `checkbox.tsx`, `slider.tsx`
- Create: `src/components/ui/core.test.tsx`

**Interfaces:**
- Produces:
  - `Button` (`variant`: `default | ghost | outline | destructive | link`, `size`: `default | sm | lg | icon`) and `buttonVariants`.
  - `Input`, `Textarea` (native props), `Label` (Radix).
  - `Tooltip`, `TooltipProvider`, `TooltipTrigger`, `TooltipContent`.
  - `Switch`, `Checkbox`, `Slider` (Radix, `checked`/`onCheckedChange`, `value`/`onValueChange`).
  - `Badge`, `Card`, `CardHeader`, `CardTitle`, `CardContent`, `Separator`.
- Consumes: `cn` from Task 1.

- [ ] **Step 1: Install Radix packages**

Run: `npm i @radix-ui/react-slot @radix-ui/react-label @radix-ui/react-tooltip @radix-ui/react-switch @radix-ui/react-checkbox @radix-ui/react-slider @radix-ui/react-separator`

- [ ] **Step 2: Write the failing test** in `src/components/ui/core.test.tsx`

```tsx
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './button';
import { Switch } from './switch';

describe('ui primitives', () => {
  it('button applies the ghost variant and size', () => {
    render(<Button variant="ghost" size="sm">Undo</Button>);
    const el = screen.getByRole('button', { name: 'Undo' });
    expect(el.className).toContain('bg-surface-2');
    expect(el.className).toContain('h-8');
  });

  it('switch reports toggles', () => {
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="Snap" checked={false} onCheckedChange={onCheckedChange} />);
    fireEvent.click(screen.getByRole('switch', { name: 'Snap' }));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run src/components/ui/core.test.tsx`
Expected: FAIL, cannot resolve `./button`.

- [ ] **Step 4: Implement the primitives**

Use the standard shadcn implementations, restyled with the MASTER utilities: `bg-surface-2` for ghost/secondary, `bg-accent text-on-accent` for default, `border-hairline-strong` for outlines, `focus-visible:ring-accent`, `h-8/h-9/h-10` sizes. No raw hex, no blur, `transition-colors` only.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/components/ui/core.test.tsx`
Expected: PASS.

- [ ] **Step 6: Run the gate** (no components consume these yet)

- [ ] **Step 7: Commit**

`git commit -m "feat(ui): add core shadcn primitives on the ClipForge tokens"`

---

### Task 3: Overlay UI primitives

**Files:**
- Create: `src/components/ui/dialog.tsx`, `dropdown-menu.tsx`, `tabs.tsx`, `select.tsx`, `popover.tsx`, `command.tsx`, `sonner.tsx`, `scroll-area.tsx`, `progress.tsx`
- Create: `src/components/ui/overlay.test.tsx`

**Interfaces:**
- Produces the standard shadcn export groups, e.g. `Dialog`/`DialogContent`/`DialogHeader`/`DialogTitle`/`DialogDescription`/`DialogFooter`/`DialogTrigger`/`DialogClose`; `DropdownMenu*`; `Tabs`/`TabsList`/`TabsTrigger`/`TabsContent`; `Select*`; `Command`/`CommandInput`/`CommandList`/`CommandEmpty`/`CommandGroup`/`CommandItem`/`CommandShortcut`/`CommandDialog`; `Toaster`; `Popover*`; `ScrollArea`; `Progress`.
- Consumes: `cn` and the Task 2 primitives.

- [ ] **Step 1: Install Radix/cmdk/sonner**

Run: `npm i @radix-ui/react-dialog @radix-ui/react-dropdown-menu @radix-ui/react-tabs @radix-ui/react-select @radix-ui/react-popover @radix-ui/react-scroll-area @radix-ui/react-progress cmdk sonner`

- [ ] **Step 2: Write the failing test** in `src/components/ui/overlay.test.tsx`

```tsx
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './dialog';
import { Tabs, TabsList, TabsTrigger } from './tabs';

describe('overlay primitives', () => {
  it('dialog opens from its trigger', () => {
    render(
      <Dialog>
        <DialogTrigger>Open export</DialogTrigger>
        <DialogContent><DialogTitle>Export video</DialogTitle></DialogContent>
      </Dialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open export' }));
    expect(screen.getByRole('dialog', { name: 'Export video' })).toBeInTheDocument();
  });

  it('tabs mark the clicked tab selected', () => {
    render(
      <Tabs defaultValue="transform">
        <TabsList>
          <TabsTrigger value="transform">Transform</TabsTrigger>
          <TabsTrigger value="audio">Audio</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }));
    expect(screen.getByRole('tab', { name: 'Audio' })).toHaveAttribute('aria-selected', 'true');
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run src/components/ui/overlay.test.tsx`
Expected: FAIL, cannot resolve `./dialog`.

- [ ] **Step 4: Implement the overlay primitives**

Standard shadcn code with the MASTER tokens: menu/dialog surfaces `bg-surface-2 border-hairline-strong`, selected/hover `bg-surface-3 text-ink`, accent ring `ring-accent`, no backdrop blur beyond a plain `bg-black/60`. Sonner `Toaster` uses `theme="dark"` and `toastOptions` styling from the tokens.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/components/ui/overlay.test.tsx`
Expected: PASS.

- [ ] **Step 6: Run the gate**

- [ ] **Step 7: Commit**

`git commit -m "feat(ui): add overlay shadcn primitives"`

---

### Task 4: TopBar migration

**Files:**
- Modify: `src/components/TopBar.tsx`, `src/styles.css` (delete the topbar/menu/modal sections it owned), `e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `Button`, `Select*`, `Dialog*`, `DropdownMenu*`, `Tooltip*` from Tasks 2–3.
- Produces: the same public `TopBar` props (no interface change).

- [ ] **Step 1: Write the failing keyboard test** in `e2e/smoke.spec.ts`

```ts
test('templates menu closes on Escape and returns focus', async ({ page }) => {
  await openStudio(page);
  const trigger = page.getByRole('button', { name: /templates/i });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Starter templates' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Starter templates' })).toBeHidden();
  await expect(trigger).toBeFocused();
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx playwright test -g "templates menu closes on Escape"`
Expected: FAIL, the menu stays open (the current implementation only handles outside clicks).

- [ ] **Step 3: Migrate TopBar**

- Templates, Sticker and `•••` become `DropdownMenu` + `DropdownMenuTrigger` + `DropdownMenuContent` (keep the `Templates ▾` / `Sticker ▾` / `•••` labels and add `aria-label="Starter templates"` to the templates menu).
- Export dialog and shortcut sheet become `Dialog`.
- Export format/quality/bitrate become `Select`.
- Undo/Redo/Text/Freeze/Adjust/Reframe/`?` get `Tooltip` and `Button variant="ghost" size="sm"`.
- Aspect buttons stay a button group (`role="group" aria-label="Aspect ratio"`), Tailwind-styled.
- Replace the topbar markup with utilities: `flex h-14 items-center gap-2 px-3`, project title `min-w-0 flex-1 truncate`, `toolbar-group shrink-0`. Keep zero overflow at 1280.
- Delete the old `.topbar`, `.sticker-*`, `.topbar-menu` CSS.

- [ ] **Step 4: Run the target tests**

Run: `npx playwright test e2e/smoke.spec.ts`
Expected: PASS (including the existing templates outside-click test).

- [ ] **Step 5: Run the gate**

- [ ] **Step 6: Commit**

`git commit -m "refactor(topbar): move to Radix menus, dialogs, selects and Tailwind"`

---

### Task 5: Inspector migration

**Files:**
- Modify: `src/components/Inspector.tsx`, `src/styles.css` (inspector/field/tabs sections), `e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `Tabs*`, `Select*`, `Switch`, `Checkbox`, `Slider`, `Input`, `Label`, `Button`, `Tooltip*`.
- Produces: same `Inspector` props.

- [ ] **Step 1: Add a regression e2e test** (studio with one clip selected)

```ts
test('inspector tab and volume slider stay keyboard operable', async ({ page }) => {
  await openStudio(page);
  await page.getByRole('button', { name: /sample image/i }).click();
  await page.getByRole('button', { name: /add .* to timeline/i }).first().click();
  await page.locator('.clip').first().click();
  await page.getByRole('tab', { name: 'Audio' }).click();
  await expect(page.getByRole('tab', { name: 'Audio' })).toHaveAttribute('aria-selected', 'true');
  const slider = page.getByRole('slider', { name: /volume/i }).first();
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).not.toHaveAttribute('aria-valuenow', '100');
});
```

- [ ] **Step 2: Run it**

Run: `npx playwright test -g "inspector tab and volume slider"`
Expected: PASS on the native controls (this is the regression net that must stay green through the migration).

- [ ] **Step 3: Migrate Inspector**

- Six tabs → `Tabs`/`TabsList`/`TabsTrigger` (the existing activeTab context line behavior is preserved; do not newly hide fields).
- Enum fields → `Select`; booleans → `Switch`/`Checkbox`; ranges → `Slider` with `aria-label` matching the label text; text/number → `Input`.
- Every field row: `flex flex-wrap gap-2.5 [&>*]:min-w-0`, inputs `w-full`.
- Shortcut list → `kbd` badges (`rounded border border-hairline-strong bg-surface-3 px-1.5 font-mono text-[10.5px]`).
- Delete the inspector/field/tabs CSS.

- [ ] **Step 4: Run the target test, then the gate**

- [ ] **Step 5: Commit**

`git commit -m "refactor(inspector): shadcn tabs, selects, switches and sliders"`

---

### Task 6: Timeline, Stage and MediaPanel migration

**Files:**
- Modify: `src/components/Timeline.tsx`, `src/components/Stage.tsx`, `src/components/MediaPanel.tsx`, `src/styles.css` (their sections)

**Interfaces:**
- Consumes: `Button`, `Slider`, `Tooltip*`, `Input`, `Label`, `ScrollArea`.
- Produces: same component props; the timeline ruler/track math is untouched.

- [ ] **Step 1: Migrate Timeline chrome**

Toolbar buttons → `Button variant="ghost" size="sm"` + `Tooltip`; zoom range → `Slider aria-label="Timeline zoom"` wired to `pxPerSec`; track headers, marker buttons and clip elements keep their roles, labels and drag handlers. Layout classes → utilities. Keep `tabular-nums` on timecode and `I`/`O` buttons.

- [ ] **Step 2: Migrate Stage chrome**

Transport/play button → `Button` with the same accessible name `Play`/`Pause`; overlays and text-edit inputs → Tailwind utilities. The `<canvas>` and its ref are untouched.

- [ ] **Step 3: Migrate MediaPanel**

Import zone, sample buttons, asset rows, filter/search → utilities + `Input`/`Button`; the resize separator keeps its `role="separator"` and keyboard handler; the MIT notice keeps its text and gets `mx-4 mb-4`.

- [ ] **Step 4: Run the gate**

- [ ] **Step 5: Commit**

`git commit -m "refactor(workspace): Tailwind timeline, stage and media panel"`

---

### Task 7: App shell, command palette, Sonner and AuthGate

**Files:**
- Modify: `src/App.tsx`, `src/components/AuthGate.tsx`, `src/styles.css`, `e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `CommandDialog`/`Command*`, `Toaster`/`toast`, `Dialog*`, `Input`, `Label`, `Button`.
- Produces: `showToast(message: string)` keeps its signature; every hook caller is unchanged.

- [ ] **Step 1: Add the palette e2e test**

```ts
test('command palette opens with Ctrl+K and closes on Escape', async ({ page }) => {
  await openStudio(page);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
});
```

- [ ] **Step 2: Run it** (passes on the current palette; it is the regression net)

- [ ] **Step 3: Migrate**

- Replace the inline palette modal with `CommandDialog` + `CommandInput`/`CommandList`/`CommandItem`; keep every action and its shortcut hint.
- Replace the `toast` state + `AnimatePresence` block with `toast()` from Sonner; mount `<Toaster />` once; keep `showToast = useCallback((m) => toast(m), [])`.
- AuthGate → centered `Card` (`w-full max-w-[420px]`), `Input`, `Label`, `Button`; keep all copy and flows.
- App shell (`app`, `workspace`, `workspace-dock`) → utilities; dock buttons → `Button`.

- [ ] **Step 4: Run the target test, then the gate**

- [ ] **Step 5: Commit**

`git commit -m "refactor(app): cmdk palette, Sonner toasts, AuthGate card"`

---

### Task 8: Dashboard, RecorderModal, ExportLoader, ShareView, ErrorBoundary

**Files:**
- Modify: `src/components/Dashboard.tsx`, `RecorderModal.tsx`, `ExportLoader.tsx`, `ShareView.tsx`, `ErrorBoundary.tsx`, `src/styles.css`

**Interfaces:**
- Consumes: `Card*`, `Button`, `Select*`, `Dialog*`, `Badge`, `Input`.
- Produces: same props; `ExportLoader` keeps its `size` prop.

- [ ] **Step 1: Migrate Dashboard** (studio cards, nav, search, stats, template selects) to utilities + `Select`/`Card`/`Button`.
- [ ] **Step 2: Migrate RecorderModal** to `Dialog` + `Button`, keeping the MediaRecorder logic untouched.
- [ ] **Step 3: Migrate ExportLoader** to the emerald accent (`ACCENT` from `src/theme.ts`) and a token-styled container; ShareView and ErrorBoundary to utilities.
- [ ] **Step 4: Run the gate**
- [ ] **Step 5: Commit**

`git commit -m "refactor(dashboard): studio cards, recorder dialog, share view"`

---

### Task 9: ImageEditor migration

**Files:**
- Modify: `src/components/ImageEditor.tsx`, `src/styles.css` (image editor section)

**Interfaces:**
- Consumes: `Button`, `Select*`, `Input`, `Label`, `Slider`.
- Produces: same props (`initialImage`, `initialName`, `onClose`, `onExportRecent`); all canvas drawing and crop math untouched.

- [ ] **Step 1: Migrate only the chrome** (top bar, tool panel, selects, buttons, crop action bar) to Tailwind + primitives. Do not touch `ctx.*` drawing or pointer math.
- [ ] **Step 2: Run the gate**
- [ ] **Step 3: Commit**

`git commit -m "refactor(image-editor): Tailwind chrome, canvas logic untouched"`

---

### Task 10: Landing motion kit

**Files:**
- Create: `src/landing/kit/text-reveal.tsx`, `border-beam.tsx`, `spotlight-card.tsx`, `marquee.tsx`, `shiny-button.tsx`
- Modify: `src/landing/LandingPage.tsx`, `src/landing/landing.css`

**Interfaces:**
- Produces: `<TextReveal text />`, `<BorderBeam />` (absolute overlay), `<SpotlightCard>{children}</SpotlightCard>`, `<Marquee items={string[]} />`, `<ShinyButton>` wrapping the hero CTA.
- Consumes: `motion` (already installed) and `cn`.

- [ ] **Step 1: Unit test the marquee duplication** in `src/landing/kit/marquee.test.tsx`

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Marquee } from './marquee';

describe('Marquee', () => {
  it('renders its items twice for a seamless loop', () => {
    render(<Marquee items={['Captions', 'Keyframes']} />);
    expect(screen.getAllByText('Captions')).toHaveLength(2);
  });
});
```

- [ ] **Step 2: Run it and watch it fail** (`npx vitest run src/landing/kit/marquee.test.tsx`)
- [ ] **Step 3: Implement the five kit components** with transform/opacity-only animation, CSS custom properties for pointer tracking, and a shared `usePrefersReducedMotion` hook (or `matchMedia` check) that disables motion.
- [ ] **Step 4: Wire them into LandingPage**

Hero `h1` → `TextReveal` (remove only the GSAP `h1` tween); `.hero__art` → add `<BorderBeam />`; `#tools` → `SpotlightCard` per tool and a bento grid class plus `<Marquee items={[...capabilities]} />` above it; hero primary CTA → `ShinyButton`.

- [ ] **Step 5: Run the test, then the gate**
- [ ] **Step 6: Measure 1280×937 and 390×844** with the temp QA script: no horizontal overflow, hero art still contained.
- [ ] **Step 7: Commit**

`git commit -m "feat(landing): motion kit with border beam, spotlight, marquee, text reveal"`

---

### Task 11: Final cleanup and verification

**Files:**
- Modify: `src/styles.css` (remove everything left that is a component selector), any straggler components.

- [ ] **Step 1: Find leftover component CSS**

Run: `rg -n '^\.[a-z]' src/styles.css`
Expected: only base-layer/element rules remain (e.g. `::-webkit-scrollbar`). Delete any component selector and its utility classes from the migrated components it belongs to.

- [ ] **Step 2: Check for native controls left in the editor**

Run: `rg -n '<select|type="checkbox"|type="range"' src/components src/App.tsx`
Expected: no matches (canvas-internal inputs excluded).

- [ ] **Step 3: Run the full gate**

Run: `npm run lint && npx tsc -b && npm test && npm run build && npm run e2e`
Expected: all green.

- [ ] **Step 4: Live QA**

Build, serve `npm run preview`, run the temp Playwright measurement script at 1280×937 and 390×844.
Expected: `document.scrollWidth <= innerWidth`, hero art contained, no console errors.

- [ ] **Step 5: Commit and push**

`git commit -m "chore: finish Tailwind migration and remove legacy component CSS"` then `git push origin main`.

---

## Self-Review Notes

- Every spec section is covered: setup (Task 1), editor primitives (Tasks 2–9), landing (Task 10), verification (each task + Task 11).
- The 60fps requirement is enforced by constraint (no editor motion) because the design ruled out instrumentation.
- The native-slider → Radix migration keeps accessible names so the existing tests keep working.
- `styles.css` is only fully empty of component CSS at Task 11, by design: each component's CSS is deleted with its migration.
