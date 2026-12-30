import type { Page } from '@playwright/test';
import { expect, open, test } from './fixtures.js';
import { fits } from './fits.js';
import { liveId } from './live.js';

test.use({ live: true });

const box = (page: Page, id: string) => page.locator(`#flow [data-id="${id}"]`);
const ids = (page: Page, kind: string) => page.evaluate<string[]>(`[...document.querySelectorAll('#flow button.${kind}')].map((e) => e.dataset.id)`);

/** Opens the steps of a session, where every box of the map has its place. */
async function map(page: Page): Promise<void> {
  await open(page, `s/${encodeURIComponent(liveId(4))}`, 'Rewrite the guide');
  await page.getByRole('button', { name: 'Steps', exact: true }).click();
  await expect(page.locator('#flow button.phase').first()).toBeVisible();
}

/** Whether all four corners of a box can be seen: inside its view and not under the panel. */
const seen = (page: Page, id: string) => shows(page, `#flow [data-id="${id}"]`);
const shows = (page: Page, what: string) => page.evaluate<boolean>(`(() => {
  const e = document.querySelector('${what}');
  const { left, right, top, bottom } = e.getBoundingClientRect();
  return [[left + 12, top + 6], [right - 12, top + 6], [left + 12, bottom - 6], [right - 12, bottom - 6]].every(([x, y]) => e.contains(document.elementFromPoint(x, y)));
})()`);
/** Boxes that stick out of the map or under the panel at a side. */
const cut = `(() => {
  const m = document.querySelector('#flow').getBoundingClientRect();
  const p = document.querySelector('#ev').getBoundingClientRect();
  const end = p.top > 100 ? m.right : Math.min(m.right, p.left);
  return [...document.querySelectorAll('#flow .tn')].filter((e) => { const r = e.getBoundingClientRect(); return r.left < m.left - 1 || r.right > end + 1; }).map((e) => e.dataset.id);
})()`;

test('a box of the map stays in view when its panel opens', async ({ page }) => {
  await map(page);
  const phase = (await ids(page, 'phase'))[0]!;
  await box(page, phase).click();
  await expect(page.locator('#ev')).toBeVisible();
  await expect.poll(() => seen(page, phase)).toBe(true);
  await expect.poll(() => page.evaluate(cut)).toEqual([]);
  await fits(page);

  const steps = await ids(page, 'step');
  expect(steps.length).toBeGreaterThan(1);
  for (const id of [steps[0]!, steps.at(-1)!]) {
    // On a phone the panel may lie over the next box until the page is scrolled, so the click goes to the box itself.
    await box(page, id).dispatchEvent('click');
    await expect(box(page, id)).toHaveClass(/\bsel\b/);
    await expect.poll(() => seen(page, id)).toBe(true);
  }
});

test('the map has all its room again when the panel closes', async ({ page }) => {
  await map(page);
  const width = () => page.evaluate<number>(`document.querySelector('#flow').clientWidth`);
  const before = await width();
  await box(page, (await ids(page, 'phase'))[0]!).click();
  await expect(page.locator('#ev')).toBeVisible();
  await page.locator('#ev').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#ev')).toBeHidden();
  await expect.poll(width).toBe(before);
});

for (const view of ['Conversation', 'Commands']) {
  test(`${view} makes room for the panel of a step`, async ({ page }) => {
    await map(page);
    await page.getByRole('button', { name: view, exact: true }).click();
    const pane = page.locator('#pane');
    const width = () => page.evaluate<number>(`document.querySelector('#pane').clientWidth`);
    const before = await width();
    const rows = pane.locator('button[data-go]');
    await expect(rows).toHaveCount(5);
    for (const row of [rows.first(), rows.last()]) {
      // On a phone the panel may lie over the next row until the page is scrolled.
      await row.dispatchEvent('click');
      await expect(row).toHaveAttribute('aria-current', /./);
      await expect.poll(() => shows(page, '#pane [aria-current]')).toBe(true);
    }
    await fits(page);
    await page.locator('#ev').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('#ev')).toBeHidden();
    await expect.poll(width).toBe(before);
  });
}
