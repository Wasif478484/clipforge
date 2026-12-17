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
