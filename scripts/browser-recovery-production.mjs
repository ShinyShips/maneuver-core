import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';
import { preview } from 'vite';

const host = '127.0.0.1';
const port = 14174;
const origin = 'http://' + host + ':' + port;
const server = await preview({
  configFile: false,
  envFile: false,
  build: { outDir: resolve(process.argv[2] ?? 'dist') },
  preview: {
    host,
    port,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:",
    },
  },
});

try {
  for (const [engine, width, height] of [
    [chromium, 320, 680],
    [webkit, 390, 844],
    [chromium, 1366, 820],
  ]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const button = name => page.getByRole('button', { name, exact: true });
      const input = page.getByLabel('Firebase Web app settings');
      const change = button('Change Firebase project');
      const fits = async () => {
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
        );
      };
      console.log(engine.name(), width, 'checking redirect and setup');
      await page.goto(origin + '/utilities.html#scout-invite', { waitUntil: 'commit' });
      await page.waitForURL(origin + '/remote-sync/manage#scout-invite');
      await input.or(change).waitFor();
      if (await change.isVisible()) await change.click();
      await page.getByText('Setting up a new database?').click();
      await page.getByText('Command-line alternative for mentors').click();
      await fits();
      for (const name of ['firestore.rules', 'firebase.json', 'firestore.indexes.json']) {
        const [file] = await Promise.all([
          page.waitForEvent('download'),
          page.locator('a[download="' + name + '"]').click(),
        ]);
        assert.equal(file.suggestedFilename(), name);
        assert.ok(
          (await readFile(await file.path())).equals(await readFile(name)),
          name + ' differs from source'
        );
      }
      for (const [value, message] of [
        ['{"type":"service_account","private_key":"test"}', 'private key'],
        ['{authEmulator: {host: "localhost", port: 9099}}', 'hosted Firebase project'],
      ]) {
        await input.fill(value);
        await button('Use this project').click();
        await expect(page.getByRole('alert')).toContainText(message);
      }
      const projectId = 'demo-local-check';
      await input.fill(
        JSON.stringify({
          projectId,
          apiKey: 'example-key',
          appId: 'example-app',
          authDomain: projectId + '.firebaseapp.com',
        })
      );
      await button('Use this project').click();
      const checkSignIn = async () => {
        await button('Sign in with Google').waitFor();
        await expect(page.locator('strong', { hasText: projectId })).toBeVisible();
        await expect(page.getByLabel('Test email')).toHaveCount(0);
        await expect(button('Create test account')).toHaveCount(0);
        await fits();
      };
      await checkSignIn();
      if (engine === chromium) {
        await page.waitForFunction(
          async () => !!(await navigator.serviceWorker.getRegistration())?.active
        );
      }
      await page.reload();
      await checkSignIn();
      if (engine === chromium) {
        console.log('Checking offline bookmark');
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await page.context().setOffline(true);
        await page.goto(origin + '/utilities.html#scout-invite', { waitUntil: 'commit' });
        await page.waitForURL(origin + '/remote-sync/manage#scout-invite');
        await checkSignIn();
      }
      assert.deepEqual(errors, []);
      console.log(engine.name(), width, 'passed');
    } finally {
      await browser.close();
    }
  }
} finally {
  server.httpServer.close();
}
