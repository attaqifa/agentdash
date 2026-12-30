import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures.js';
import { fits } from './fits.js';

async function openFolds(page: Page): Promise<void> {
  const closed = page.locator('.part:not([open]) > summary');
  while (await closed.count()) await closed.first().click();
}

test('Recap fits, with everything open', async ({ page }) => {
  await open(page, 'recap', 'Recap');
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByRole('heading', { name: 'What got done' })).toBeVisible();
  await openFolds(page);
  await fits(page);
});

test('Usage fits, with everything open', async ({ page }) => {
  await open(page, 'usage', 'Usage');
  await expect(page.getByRole('heading', { name: 'Tools and MCP servers' })).toBeVisible();
  await openFolds(page);
  await fits(page);
  // A chart is drawn at a width of its own; wider than its frame, it would be cut or shrunk.
  const charts = await page.locator('main figure svg:not(.i)').evaluateAll((l) => l.map((s) => {
    const e = s as unknown as { viewBox: { baseVal: { width: number } }; parentElement: { clientWidth: number } };
    return [e.viewBox.baseVal.width, e.parentElement.clientWidth];
  }));
  expect(charts.length).toBeGreaterThan(4);
  for (const [drawn, frame] of charts) expect(drawn).toBeLessThanOrEqual(frame! + 1);
});

test('every part of Config fits', async ({ page }) => {
  await open(page, 'config', 'Config');
  const parts = page.getByRole('group', { name: 'Parts of the setup' }).getByRole('button');
  await expect(parts).toHaveCount(6);
  for (const b of await parts.all()) {
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await fits(page);
  }
});

test('every part of Settings fits', async ({ page }) => {
  await open(page, 'settings', 'Settings');
  const parts = page.getByRole('group', { name: 'Parts of the settings' }).getByRole('button');
  await expect(parts).toHaveCount(5);
  for (const b of await parts.all()) {
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await fits(page);
  }
});
