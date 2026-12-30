import type { Page } from '@playwright/test';
import { fits } from './fits.js';
import { expect, open, test } from './fixtures.js';
import { liveId, QUESTION } from './live.js';

test.use({ live: true });

const session = (page: Page, n: number, title: string) => open(page, `s/${encodeURIComponent(liveId(n))}`, title);
const row = (page: Page, title: string) => page.locator('.ag').filter({ hasText: title });

/** How much the focus ring of the element with the focus stands out from the ground it is drawn on. */
const ring = `(() => {
  const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const light = (colors) => { g.clearRect(0, 0, 1, 1); for (const c of colors) { g.fillStyle = c; g.fillRect(0, 0, 1, 1); } const [r, gr, b] = [...g.getImageData(0, 0, 1, 1).data].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
  const under = [];
  for (let p = document.activeElement.parentElement; p; p = p.parentElement) under.unshift(getComputedStyle(p).backgroundColor);
  const [a, b] = [light(under), light([...under, getComputedStyle(document.activeElement).outlineColor])];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
})()`;

test('Overview says where to answer, and offers no resume command for an open session', async ({ page }) => {
  await open(page, 'overview', 'Claude wants to run git push origin main');
  const top = page.locator('#status');
  await expect(top).toContainText('in the folder C:\\work\\shop');
  await expect(top.getByRole('button', { name: 'Copy folder' })).toHaveAttribute('data-copy', 'C:\\work\\shop');
  await expect(page.locator('#agents').getByRole('button', { name: /resume|command/ })).toHaveCount(0);
  await expect(page.locator('#left').getByRole('button', { name: 'Copy resume command' })).toBeVisible();
  await expect(row(page, 'Rework the archive')).toContainText(`Asks: ${QUESTION}`);
  await expect(row(page, 'Add tax')).toContainText('Tests pass now, 1 of 2 runs failed');
  await expect(row(page, 'Rewrite the guide')).toContainText('Tests fail, 1 of 5 runs failed');
  await fits(page);
});

test('the focus ring shows on what waits for the user', async ({ page }) => {
  await open(page, 'overview', 'Claude wants to run git push origin main');
  await page.keyboard.press('Tab');
  for (const e of [page.getByRole('link', { name: 'Show what it did' }), row(page, 'Add tax').getByRole('link')]) {
    await e.focus();
    expect(await page.evaluate(ring)).toBeGreaterThan(3);
  }
});

test('a session that waits says so, and its open step has not run yet', async ({ page }) => {
  await session(page, 1, 'Add tax to the checkout');
  await expect(page.locator('#say')).toHaveText('Claude wants to run git push origin main');
  await expect(page.locator('#heard')).toContainText('Answer it in');
  await expect(page.locator('.shead').getByRole('button')).toHaveText(['Copy folder']);
  await expect(page.locator('.step.ask')).toHaveCount(1);
  await expect(page.locator('.step.ask')).toContainText('Wants to run git push');
  await expect(page.locator('#flow')).not.toContainText('Ran git push');
  await fits(page);
});

test('a question is shown whole on the page of its session', async ({ page }) => {
  await session(page, 2, 'Rework the archive');
  await expect(page.locator('#say')).toHaveText(`Claude asks: ${QUESTION}`);
  await expect(page.locator('#nextfail')).toBeHidden();
  await fits(page);
});

test('failed checks can be walked through from the panel of a step', async ({ page }) => {
  await session(page, 4, 'Rewrite the guide');
  // The newest work is open without a click.
  await expect(page.locator('details.did')).toHaveAttribute('open', '');
  await page.locator('#nextfail').click();
  await expect(page.locator('#say')).toHaveText('3 tests failed');
  await expect(page.locator('#ev').getByRole('button', { name: 'Next failed check' })).toBeVisible();
  await fits(page);
});

test('Recap of today names the sessions that wait', async ({ page }) => {
  await open(page, 'recap', 'Recap');
  await expect(page.locator('.lede')).toContainText('2 sessions are waiting for you. 1 agent is still working.');
  await expect(page.locator('.lede')).not.toContainText('Nothing was left unfinished');
  await fits(page);
});
