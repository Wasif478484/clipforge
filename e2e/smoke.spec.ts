import { expect, test } from '@playwright/test';
import { openStudio } from './studio';

test('landing page exposes local-first editor launch', async ({ page }) => {
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: /open-source video editor|clipforge setup required/i }),
  ).toBeVisible();
  const landing = page.getByRole('heading', { name: /open-source video editor/i });
  if (await landing.isVisible()) {
    await expect(page.getByText(/without sending your media anywhere/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /open (the )?studio/i }).first()).toBeVisible();
  } else {
    await expect(page.getByText(/VITE_SUPABASE_URL/i)).toBeVisible();
  }
});

test('studio shell renders preview, transport and timeline after launch', async ({ page }) => {
  await openStudio(page);
  await expect(page.getByLabel('Video preview')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  // Nothing on the timeline yet, so export stays disabled.
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
});

test('templates menu closes on outside click', async ({ page }) => {
  await openStudio(page);
  await page.getByRole('button', { name: /templates/i }).click();
  await expect(page.getByRole('menu', { name: 'Starter templates' })).toBeVisible();
  await page.getByRole('region', { name: 'Timeline' }).click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('menu', { name: 'Starter templates' })).toBeHidden();
});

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

test('inspector tab and volume slider stay keyboard operable', async ({ page }) => {
  await openStudio(page);
  await page.getByRole('button', { name: /sample image/i }).click();
  await page.getByRole('button', { name: /add .* to timeline/i }).first().click();
  await page.locator('.clip').first().click();
  await page.getByRole('tab', { name: 'Audio' }).click();
  await expect(page.getByRole('tab', { name: 'Audio' })).toHaveAttribute('aria-selected', 'true');
  const slider = page.getByRole('slider', { name: /volume/i }).first();
  await slider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText(/Volume — 99%/)).toBeVisible();
});

test('command palette opens with Ctrl+K and closes on Escape', async ({ page }) => {
  await openStudio(page);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
});

test('no horizontal overflow at 1280x800', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const measure = () => page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));

  await page.goto('/');
  const landing = await measure();
  expect(landing.scroll, 'landing overflows horizontally').toBeLessThanOrEqual(landing.inner);

  await openStudio(page);
  const editor = await measure();
  expect(editor.scroll, 'editor overflows horizontally').toBeLessThanOrEqual(editor.inner);
});


