import { defineConfig, devices } from '@playwright/test';

/** The screens in a real browser. The names end in .ui.ts, so that vitest leaves them alone. */
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } };
const phone = { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } };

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
    { name: 'desktop dark', testMatch: 'layout.ui.ts', use: { ...desktop, colorScheme: 'dark' } },
    { name: 'phone light', testMatch: 'layout.ui.ts', use: { ...phone, colorScheme: 'light' } },
    { name: 'phone dark', testMatch: 'layout.ui.ts', use: { ...phone, colorScheme: 'dark' } },
  ],
});
