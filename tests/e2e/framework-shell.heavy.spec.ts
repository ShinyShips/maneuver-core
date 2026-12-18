import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function loadBrowserFixture(
  page: Page,
  fixtureExportName: string,
): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (fixtureName) => {
    const fixturesModule = await import('/src/core/testing/fixtures.ts');
    const fixture = fixturesModule[fixtureName as keyof typeof fixturesModule];

    if (!fixture || typeof fixture !== 'object') {
      throw new Error(`Unknown browser fixture: ${fixtureName}`);
    }

    await fixturesModule.loadTestHarnessFixture(
      fixture as Parameters<typeof fixturesModule.loadTestHarnessFixture>[0],
    );
  }, fixtureExportName);
}

test.describe('framework shell heavy lane', () => {
  test('captures the home route visual baseline', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('main').last()).toHaveScreenshot('framework-shell-home.png');
    await page.goto('/');
  });

  test('captures the JSON transfer visual baseline', async ({ page }) => {
    await loadBrowserFixture(page, 'persistedOfflineDataFixture');
    await page.goto('/json-transfer');

    await expect(page.getByRole('main').last()).toHaveScreenshot('framework-shell-json-transfer.png');
    await page.goto('/');
  });

  test('captures the QR transfer visual baseline', async ({ page }) => {
    await loadBrowserFixture(page, 'persistedOfflineDataFixture');
    await page.goto('/qr-transfer');

    await expect(page.getByRole('main').last()).toHaveScreenshot('framework-shell-qr-transfer.png');
    await page.goto('/');
  });

  test('exports persisted scouting data from the JSON transfer surface', async ({ page }) => {
    await loadBrowserFixture(page, 'persistedOfflineDataFixture');
    await page.goto('/json-transfer');

    await page.getByRole('button', { name: "Download current device's local replica as JSON" }).click();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Continue with local export' }).click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^ManeuverScoutingData-device-local-/);
    const data = JSON.parse(await readFile(await download.path(), 'utf8'));
    expect(data.scope.kind).toBe('device-local');
    expect(data.entries.map((entry: { id: string }) => entry.id).sort()).toEqual([
      'fixture-entry-1',
      'fixture-entry-2',
    ]);
    await page.goto('/');
  });

  test('generates QR fountain packets from persisted scouting data', async ({ page }) => {
    await loadBrowserFixture(page, 'persistedOfflineDataFixture');
    await page.goto('/qr-transfer');

    await page.getByRole('button', { name: 'Generate Fountain Codes' }).click();
    await page.getByRole('button', { name: 'Generate & Start Auto-Cycling' }).click();

    await expect(page.getByText(/Packet #1/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Generate More Packets/ })).toBeVisible();
    await page.getByRole('button', { name: 'Pause' }).click();
    await page.goto('/');
  });
});
