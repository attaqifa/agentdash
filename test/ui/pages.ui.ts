import { expect, open, test } from './fixtures.js';

test('Recap says what was done and what was left', async ({ page }) => {
  await open(page, 'recap', 'Recap');
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.locator('.lede')).toContainText('in 2 sessions and made 1 commit');
  await expect(page.locator('.lede')).toContainText('1 of 2 test runs failed.');
  await expect(page.getByText('Keep people logged in')).toBeVisible();
  const left = page.locator('#left');
  await expect(left).toContainText('Move the prices to a table');
  await expect(left.getByRole('button', { name: 'Copy resume command' })).toBeVisible();
  await page.getByRole('button', { name: 'Week' }).click();
  await expect(page.getByRole('button', { name: 'Previous week' })).toBeVisible();
});

test('a day without work offers the day before', async ({ page }) => {
  await open(page, 'recap', 'Recap');
  await expect(page.locator('.lede')).toContainText('No agent worked today yet.');
  await page.getByRole('button', { name: 'Show yesterday' }).click();
  await expect(page.locator('.lede')).toContainText('Agents worked');
});

test('Usage keeps the parts open that were opened with the keyboard', async ({ page }) => {
  await open(page, 'usage', 'Usage');
  await expect(page.getByRole('heading', { name: 'Most work went into' })).toBeVisible();
  const tools = page.locator('[data-fold=tools]');
  await expect(tools).not.toHaveAttribute('open');
  await tools.locator('summary').first().focus();
  await page.keyboard.press('Enter');
  await expect(tools).toHaveAttribute('open');
  await expect(tools).toContainText('calendar');
  await page.reload();
  await expect(tools).toHaveAttribute('open');
  await expect(page.locator('[data-fold=quota]')).not.toHaveAttribute('open');
});

test('Config explains a part and shows the file behind it', async ({ page }) => {
  await open(page, 'config', 'Config');
  const skills = page.getByRole('button', { name: 'Skills' });
  await skills.focus();
  await page.keyboard.press('Enter');
  await expect(skills).toBeFocused();
  await expect(page.locator('.moments li.on')).toHaveCount(2);
  await page.getByRole('button', { name: 'release-notes' }).click();
  await expect(page.locator('#doc')).toContainText('Start with what people notice.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#doc')).toBeHidden();
  await page.reload();
  await expect(skills).toHaveAttribute('aria-pressed', 'true');
});

test('a warning is switched off and on with the space bar', async ({ page }) => {
  await open(page, 'settings?part=notifications', 'Settings');
  const stuck = page.getByRole('switch', { name: 'An agent seems stuck' });
  await expect(stuck).toBeChecked();
  await stuck.focus();
  await page.keyboard.press('Space');
  await expect(stuck).not.toBeChecked();
  await expect(stuck).toBeFocused();
  await page.reload();
  await expect(stuck).not.toBeChecked();
  await stuck.click();
  await expect(stuck).toBeChecked();
});

test('a limit out of range is corrected, and that can be undone', async ({ page }) => {
  await open(page, 'settings?part=notifications', 'Settings');
  const limit = page.getByRole('spinbutton', { name: 'A conversation is almost full' });
  await limit.fill('200');
  await limit.press('Tab');
  await expect(limit).toHaveValue('99');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(limit).toHaveValue('80');
});

test('asking Anthropic for the quota needs a tick first', async ({ page }) => {
  await open(page, 'settings?part=connections', 'Settings');
  await page.getByRole('button', { name: 'Turn it on' }).click();
  const on = page.getByRole('button', { name: 'Turn it on' });
  await expect(on).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expect(on).toBeEnabled();
  // Not pressed: that would ask Anthropic.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
});

test('the question mark shows the keys, and Connect the connections', async ({ page }) => {
  await page.keyboard.press('?');
  await expect(page.locator('#keys')).toBeFocused();
  await page.getByRole('link', { name: 'Connect' }).first().click();
  await expect(page.getByRole('heading', { name: 'See your Claude quota' })).toBeVisible();
});
