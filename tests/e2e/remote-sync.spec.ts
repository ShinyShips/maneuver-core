import { expect, test } from '@playwright/test';

test('Data Actions offers both Remote Sync pages inside the shell', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/');
  const sidebar = page.locator('[data-sidebar="trigger"]');
  await sidebar.click();
  await page.getByRole('button', { name: 'Data Actions' }).click();
  await page.getByRole('button', { name: 'Remote Sync', exact: true }).click();
  const device = page.getByRole('link', { name: 'My Device' });
  const manage = page.getByRole('link', { name: 'Manage Sync' });
  const back = page.getByRole('link', { name: 'Back to Remote Sync' });
  await expect(manage).toBeVisible();
  await device.click();
  await expect(page).toHaveURL(/\/remote-sync\/device$/);
  await expect(page.getByText('Paste invite instead')).toBeVisible();
  await back.click();
  await manage.click();
  await expect(page).toHaveURL(/\/remote-sync\/manage$/);
  await expect(page.getByRole('heading', { name: 'Manage Sync', exact: true })).toBeVisible();
  await expect(page.locator('#utilities-root')).toBeVisible();
  await expect(sidebar).toBeVisible();
  await page.goBack();
  await expect(device).toBeVisible();
  await expect(page.locator('#utilities-root')).toHaveCount(0);
  await page.goto('/utilities.html#scout-invite');
  await expect(page).toHaveURL(/\/remote-sync\/manage#scout-invite$/);
  await back.click();
  await expect(device).toBeVisible();
});

test('joined scouts skip the chooser but can still reach both choices', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.route('https://**/*', route => route.abort());
  const payload = Buffer.from(
    JSON.stringify({
      firebase: { projectId: 'example-project', appId: 'example-app', apiKey: 'example-key' },
    })
  ).toString('base64url');
  await page.addInitScript(payload => {
    localStorage.setItem(
      'maneuver.remoteSync.connection',
      JSON.stringify({
        connectionVersion: 2,
        datasetId: '00000000-0000-4000-8000-000000000001',
        datasetName: 'Practice scouting',
        supportedBackend: { adapterId: 'maneuver.firebase.firestore.v1', descriptor: { payload } },
        deviceId: '00000000-0000-4000-8000-000000000002',
        deviceDisplayName: 'Scout B',
        eventSyncScope: { mode: 'all', eventKeys: [] },
        joinedAt: Date.now(),
        queueState: 'ready',
      })
    );
  }, payload);
  await page.goto('/remote-sync');
  await expect(page).toHaveURL(/\/remote-sync\/device$/);
  await expect(page.getByText('Connected to Practice scouting')).toBeVisible();
  await page.getByRole('link', { name: 'Manage Sync' }).click();
  await expect(page.locator('#utilities-root')).toBeVisible();
  await page.getByRole('link', { name: 'Back to Remote Sync' }).click();
  await expect(page.getByRole('navigation', { name: 'Remote Sync' })).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 320);
  await page.getByRole('link', { name: 'My Device' }).click();
  await expect(page.getByText('Connected to Practice scouting')).toBeVisible();
});

test('team leads can choose and change their Firebase project in Utilities', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.route('https://**/*', route => route.abort());
  await page.goto('/remote-sync/manage');
  const change = page.getByRole('button', { name: 'Change Firebase project' });
  const input = page.getByLabel('Firebase Web app settings');
  await expect(input.or(change)).toBeVisible();
  if (await change.isVisible()) await change.click();
  const save = page.getByRole('button', { name: 'Use this project' });
  await page.getByText('Setting up a new database?').click();
  await expect(page.locator('a[download]')).toHaveCount(3);
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 320);
  await input.fill('{"type":"service_account","private_key":"test"}');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('private key');
  await input.fill('{authEmulator: {host: "localhost", port: 9099}}');
  await save.click();
  await expect(page.getByRole('alert')).toContainText('hosted Firebase project');
  for (const id of ['red-team', 'blue-team']) {
    await input.fill(`const firebaseConfig = {
      projectId: "${id}", apiKey: "example-key", appId: "example-app",
      authDomain: "${id}.firebaseapp.com",
    };`);
    await save.click();
    await expect(change).toBeEnabled();
    await expect(page.locator('strong', { hasText: id })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
    await expect(page.getByText('Create test account')).toHaveCount(0);
    await expect(page.locator('strong', { hasText: id })).toBeVisible();
    await change.click();
  }
  await page.getByRole('button', { name: 'Forget this project on this browser' }).click();
  await expect(
    page.getByRole('button', { name: 'Forget this project on this browser' })
  ).toHaveCount(0);
});

test('the mobile header leaves the start of each page visible after scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 560 });
  const inset = page.locator('main[data-slot="sidebar-inset"]');
  const header = inset.locator(':scope > header');
  for (const path of ['/remote-sync/device', '/match-validation']) {
    await page.goto(path);
    const first = page.getByRole('heading', { level: 1 }).first();
    await expect(first).toBeVisible();
    const top = await header.evaluate(el => el.getBoundingClientRect().top);
    const bottom = await header.evaluate(el => el.getBoundingClientRect().bottom);
    expect(await first.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(bottom);
    await inset.evaluate(el => {
      el.scrollTop = 180;
    });
    await expect
      .poll(() => header.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(top);
    await inset.evaluate(el => {
      el.scrollTop = 0;
    });
    await expect.poll(() => header.evaluate(el => el.getBoundingClientRect().top)).toBe(top);
    expect(await first.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(bottom);
  }
});

test('a pasted join artifact stays within the phone viewport through review', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 390 });
  await page.goto('/remote-sync/device');
  await page.getByText('Paste invite instead').click();
  const input = page.getByLabel('Invite text');
  const originalHeight = await input.evaluate(field => field.clientHeight);
  const longLine = 'x'.repeat(16_384);
  await input.fill(longLine);
  await expect(input).toHaveValue(longLine);
  const metrics = await input.evaluate(field => {
    field.scrollTop = 0;
    field.scrollTop = field.scrollHeight;
    return {
      height: field.clientHeight,
      scrolled: field.scrollTop,
      pageWidth: document.documentElement.scrollWidth,
      extraWidth: field.scrollWidth - field.clientWidth,
    };
  });
  expect(metrics.height).toBe(originalHeight);
  expect(metrics.height).toBeLessThanOrEqual(130);
  expect(metrics.scrolled).toBeGreaterThan(0);
  expect(metrics.pageWidth).toBeLessThanOrEqual(320);
  expect(metrics.extraWidth).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 360, height: 780 });
  const payload = Buffer.from(
    JSON.stringify({
      firebase: { projectId: 'example-project', appId: 'example-app', apiKey: 'example-key' },
    })
  ).toString('base64url');
  await input.fill(
    JSON.stringify(
      {
        protocolVersion: 2,
        artifactKind: 'maneuver-team-dataset-join',
        datasetId: '00000000-0000-4000-8000-000000000001',
        datasetName: 'Practice scouting',
        credentialId: 'example-credential',
        credentialSecret: 'test-only',
        supportedBackend: { adapterId: 'maneuver.firebase.firestore.v1', descriptor: { payload } },
      },
      null,
      2
    )
  );

  const expectNoOverflow = async () => {
    await expect
      .poll(() =>
        input.evaluate(field => {
          for (let node: HTMLElement | null = field; node; node = node.parentElement) {
            if (node.scrollWidth > node.clientWidth + 1) {
              return {
                element: node.className,
                width: node.clientWidth,
                scroll: node.scrollWidth,
                viewport: innerWidth,
              };
            }
          }
          return null;
        })
      )
      .toBeNull();
  };

  await expectNoOverflow();
  await page.getByRole('button', { name: 'Check invite' }).click();
  const review = page.getByRole('heading', { name: 'Check your team' });
  await expect(review).toBeFocused();
  await expect(review).toBeInViewport();
  await page.mouse.move(0, 0);
  await expect(page.getByText('Practice scouting', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 620 });
  const picker = page.getByLabel('Events to sync', { exact: true });
  await expect(picker).toHaveText('All events');
  const gameEvent = await page.evaluate(() => localStorage.getItem('eventKey'));
  await picker.click();
  const dialog = page.getByRole('dialog');
  const search = dialog.getByPlaceholder('Search events...');
  await search.fill('Tech Valley');
  await dialog.getByRole('option', { name: /New York Tech Valley Regional/ }).click();
  await search.fill('2026alhu');
  await dialog.getByRole('option', { name: /Rocket City Regional/ }).click();
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(picker).toContainText('New York Tech Valley Regional, Rocket City Regional');
  await expect(page.getByLabel('Event codes')).toHaveValue('2026nytr, 2026alhu');
  await picker.click();
  await dialog.getByRole('button', { name: 'All events' }).click();
  await page.keyboard.press('Escape');
  await expect(picker).toContainText('Rocket City Regional');
  expect(await page.evaluate(() => localStorage.getItem('eventKey'))).toBe(gameEvent);
  for (const width of [320, 390, 570, 1024]) {
    await page.setViewportSize({ width, height: 780 });
    await expectNoOverflow();
    const join = page.getByRole('button', { name: 'Join team space' });
    const bounds = await join.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
  }
});
