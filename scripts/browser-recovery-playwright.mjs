import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit, expect } from '@playwright/test';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { matchScoutingPayload } from './remote-sync-document-fixtures.mjs';

const host = '127.0.0.1';
const projectId = 'demo-browser-ui';
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, host + ':18084');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, host + ':19095');
Object.assign(process.env, {
  VITE_FIREBASE_PROJECT_ID: projectId,
  VITE_FIREBASE_API_KEY: 'local-dev-api-key',
  VITE_FIREBASE_APP_ID: 'browser-ui',
  VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: host,
  VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '18084',
  VITE_FIREBASE_AUTH_EMULATOR_HOST: host,
  VITE_FIREBASE_AUTH_EMULATOR_PORT: '19095',
});
const server = await createServer({
  configFile: false,
  envDir: resolve('node_modules/.vite/recovery-test-env'),
  plugins: [
    tailwindcss(),
    {
      name: 'isolated-replica',
      configureServer(vite) {
        vite.middlewares.use('/replica', (_request, response) => {
          response.setHeader('Content-Type', 'text/html');
          response.end('<!doctype html><title>Replica</title>');
        });
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@/game': resolve('src/game-template'), '@': resolve('src') } },
  server: {
    host,
    port: 14173,
    strictPort: true,
    hmr: false,
    headers: {
      'Content-Security-Policy':
        "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:19095 http://127.0.0.1:18084",
    },
  },
  logLevel: 'error',
});
try {
  assert.equal(server.config.env.VITE_FIREBASE_PROJECT_ID, projectId);
  await server.listen();
  const replicaBrowser = await chromium.launch();
  try {
    const replica = await replicaBrowser.newPage({ serviceWorkers: 'block' });
    await replica.goto('http://' + host + ':14173/replica');
    const run = method =>
      replica.evaluate(async name => {
        let timeout;
        try {
          return await Promise.race([
            import('/scripts/browser-reconciliation-replica.mjs').then(steps => steps[name]()),
            new Promise((_, reject) => {
              timeout = setTimeout(() => reject(new Error('Replica timed out in ' + name)), 60000);
            }),
          ]);
        } finally {
          clearTimeout(timeout);
        }
      }, method);
    assert.equal(await run('queueCorrection'), 1);
    await replica.reload();
    await assert.rejects(run('loseReviewResponse'), /Lost browser review response/);
    await replica.reload();
    assert.deepEqual(await run('queueRescout'), {
      local: 'Original',
      reviews: ['Offline'],
      queued: 1,
    });
    await replica.reload();
    assert.deepEqual(await run('checkRescout'), {
      noShow: true,
      revision: 5,
      reviews: 1,
      queued: 0,
    });
    console.log(
      'IndexedDB correction, cleanup, repair, lost response and rescout across reloads passed.'
    );
  } finally {
    await replicaBrowser.close();
  }
  const { makeBackup, serializeBackup, parseBackup } = await server.ssrLoadModule(
    '/src/core/sync/browserBackup.ts'
  );
  const name = 'Mustangs 2026';
  const fixture = makeBackup({
    source: 'demo-original',
    dataset: {
      datasetId: 'original',
      displayName: name,
      createdAt: 1,
      createdByDeviceId: 'original-owner',
      teamNumber: 6328,
      season: 2026,
    },
    cutoff: 1000,
    cursor: 3,
    documents: ['a', 'b', 'c'].map(documentId => ({
      datasetId: 'original',
      documentId,
      documentType: 'match-scouting-entry',
      scopeKey: '2026miket',
      revision: 1,
      updatedAt: 10,
      updatedByDeviceId: 'original-scout',
      tombstone: false,
      payload: matchScoutingPayload(documentId),
    })),
  });
  const input = {
    name: 'team.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(fixture)),
  };
  for (const [engine, width, height] of [
    [webkit, 390, 844],
    [chromium, 320, 680],
    [chromium, 1366, 820],
  ]) {
    const label = engine.name() + '-' + width;
    const browser = await engine.launch();
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 600,
      hasTouch: width < 600,
      serviceWorkers: 'block',
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(45000);
    const button = name => page.getByRole('button', { name, exact: true });
    const fits = async stage => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      assert.ok(overflow <= 1, label + ' ' + stage + ' overflows by ' + overflow + 'px');
    };
    async function download(action, safety = false) {
      const [file] = await Promise.all([page.waitForEvent('download'), button(action).click()]);
      assert.ok(
        file
          .suggestedFilename()
          .startsWith(safety ? 'maneuver-safety-backup-6328-' : 'maneuver-backup-6328-')
      );
      const buffer = await readFile(await file.path());
      const data = parseBackup(buffer.toString());
      assert.equal(data.source, projectId);
      assert.equal(data.counts.matches, safety ? 2 : 3);
      assert.equal(data.counts.deleted, safety ? 1 : 0);
      assert.notEqual(data.snapshot.dataset.datasetId, 'original');
      if (!safety)
        assert.deepEqual(
          data.snapshot.documents.map(d => d.payload),
          fixture.snapshot.documents.map(d => d.payload)
        );
      return {
        data,
        upload: { name: file.suggestedFilename(), mimeType: 'application/json', buffer },
      };
    }
    try {
      console.log('Opening', label);
      await page.goto('http://' + host + ':14173/remote-sync/manage', {
        waitUntil: 'domcontentloaded',
        timeout: 90000,
      });
      await page
        .getByLabel('Test email')
        .or(page.getByLabel('Firebase Web app settings'))
        .waitFor({ timeout: 60000 });
      await page.getByLabel('Test email').fill(label + '@example.test');
      await page.getByLabel('Test password').fill('local-test-password');
      await button('Create test account').click();
      await button('Create from backup').click();
      await page.getByLabel('Select a browser backup').setInputFiles(input);
      const create = button('Create new space and get QR code');
      await create.waitFor();
      await fits('import');
      console.log(label, 'preview ready');
      await create.click();
      await page.getByLabel('Invite text for scouts', { exact: true }).waitFor();
      console.log(label, 'import complete');
      await button('Open team space').click();
      await button('Backup & Restore').click();
      const first = await download('Download backup');
      console.log(label, 'backup saved');
      await fits('backup');
      await button('Delete records or disconnect devices').click();
      await button('Browse records').click();
      await page
        .getByRole('checkbox', { name: /Team 3314.*Match 1/ })
        .first()
        .check();
      await page.getByLabel('Reason for deleting').fill('Synthetic restore check');
      await page.getByLabel(/I understand this deletes/).check();
      await button('Delete shared records from Mustangs 2026').click();
      await page.getByText('Removed 1 shared record.', { exact: true }).waitFor();
      await fits('cleanup');
      const picker = page.getByLabel(/Choose a JSON backup/);
      await picker.setInputFiles(input);
      await page.getByText(/belongs to a different team space/).waitFor();
      await picker.setInputFiles(first.upload);
      const confirm = page.getByLabel(/Type Mustangs 2026 exactly/);
      const start = 'Start restore and download safety backup';
      await confirm.fill(name);
      await button('Cancel').click();
      await expect(confirm).toHaveCount(0);
      await picker.setInputFiles(first.upload);
      await confirm.fill('Mustangs');
      await expect(button(start)).toBeDisabled();
      await confirm.fill(name);
      await fits('confirmation');
      const safety = await download(start, true);
      assert.equal(safety.data.snapshot.dataset.datasetId, first.data.snapshot.dataset.datasetId);
      const replace = button('Replace team data');
      await expect(replace).toBeDisabled();
      await fits('safety');
      const retry = await download('Download safety backup again', true);
      assert.deepEqual(retry.data, safety.data);
      await expect(replace).toBeDisabled();
      await page.getByLabel('I confirmed the safety file was saved.').check();
      await replace.click();
      await page.getByText(/Restore completed/).waitFor();
      const final = await download('Download backup');
      assert.equal(safety.data.snapshot.cursor, first.data.snapshot.cursor + 1);
      assert.equal(
        final.data.snapshot.cursor,
        safety.data.snapshot.cursor + 1,
        'repair publishes only the deleted report'
      );
      const before = new Map(first.data.snapshot.documents.map(row => [row.documentId, row]));
      for (const row of final.data.snapshot.documents) {
        const removed = safety.data.snapshot.documents.find(
          d => d.documentId === row.documentId
        ).tombstone;
        assert.equal(row.revision, before.get(row.documentId).revision + (removed ? 2 : 0));
      }
      const reset = page.getByRole('button', { name: /Disconnect all devices from Mustangs/ });
      await expect(reset).toBeDisabled();
      await page.getByLabel('Type the team space name to disconnect everyone').fill(name);
      await reset.click();
      await page.getByText('Your new invite is ready', { exact: true }).waitFor();
      await fits('reset');
      assert.deepEqual(errors, []);
      console.log(label, 'import, JSON download, cleanup, safety retry, restore and reset passed.');
    } catch (error) {
      console.error(
        label,
        errors.slice(0, 3),
        (await page.locator('body').innerText({ timeout: 2000 }))
          .replace(/\{[^]*?\}/g, '')
          .slice(-950)
      );
      throw error;
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
