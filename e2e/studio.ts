import { expect, type Page } from '@playwright/test';

/**
 * Land in the video editor from the landing page, passing the optional auth
 * gate (only configured Supabase deployments show it). The editor shell is
 * asserted so callers start from a rendered workspace, not a half-mounted app.
 */
export async function openStudio(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: /open (the )?studio/i }).first().click();
  const localMode = page.getByRole('button', { name: /continue without an account/i });
  if (await localMode.isVisible().catch(() => false)) await localMode.click();
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Media browser' })).toBeVisible();
}
