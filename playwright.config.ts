import { defineConfig, devices } from '@playwright/test';

/** The screens in a real browser. The names end in .ui.ts, so that vitest leaves them alone. */
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } };
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };

/** These look at sizes and colours, so they run in every theme and on a phone too. */
const LOOKS = ['layout.ui.ts', 'live.ui.ts', 'map.ui.ts'];

export default defineConfig({
  testDir: 'test/ui',
  testMatch: '*.ui.ts',
  outputDir: 'test-results',
  fullyParallel: true,
  workers: 4,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: { screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop light', use: { ...desktop, colorScheme: 'light' } },
    { name: 'desktop dark', testMatch: LOOKS, use: { ...desktop, colorScheme: 'dark' } },
    { name: 'phone light', testMatch: LOOKS, use: { ...phone, colorScheme: 'light' } },
    { name: 'phone dark', testMatch: LOOKS, use: { ...phone, colorScheme: 'dark' } },
  ],
});
