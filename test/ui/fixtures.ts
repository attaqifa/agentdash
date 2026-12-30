import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { test as base, expect, type Page } from '@playwright/test';
import { startApp } from '../../src/app.js';
import { writeLive } from './live.js';
import { writeSample } from './sample.js';

export { expect };

/** Every worker has an agentdash of its own, with sample data in a temporary home. The real logs and settings are never read. */
export const test = base.extend<{ errors: string[] }, { url: string; live: boolean }>({
  /** With sessions that are open right now; without them, nobody works today. */
  live: [false, { option: true, scope: 'worker' }],
  url: [async ({ live }, use) => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'ad-ui-'));
    writeSample(home);
    const close = live ? writeLive(home) : () => {};
    // Some folders are looked up from the home folder itself.
    process.env.USERPROFILE = process.env.HOME = home;
    if (os.homedir() !== home) throw new Error('The home folder could not be replaced, so real data would be read.');
    const app = await startApp({
      env: { AGENTDASH_HOME: path.join(home, '.agentdash'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'), XDG_DATA_HOME: path.join(home, '.local', 'share'), APPDATA: path.join(home, 'AppData') },
      port: 0,
    });
    await app.ready;
    await use(app.url);
    await app.stop();
    close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }, { scope: 'worker' }],
  /** What went wrong in the page during a test. A test fails on any of it. */
  errors: [async ({ page, url }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

/** Goes to a screen by its address, the way a link does. */
export async function open(page: Page, screen: string, heading: string): Promise<void> {
  await page.evaluate(`location.hash = '#/${screen}'`);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}
