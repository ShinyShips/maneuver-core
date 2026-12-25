import { installDomGlobals } from './dom-test-environment.mjs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const fakeAdapterPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-interactive-ui',
  'fake-remote-sync-adapter-factory.ts'
);
const fakeDatabasePath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-interactive-ui',
  'fake-database.ts'
);
const fakeGamificationPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-interactive-ui',
  'fake-gamification.ts'
);
const fakeScannerPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-interactive-ui',
  'fake-scanner.tsx'
);
const entryPath = path.join(
  repoRoot,
  'scripts/contracts/remote-sync-interactive-ui',
  'remote-sync-interactive-ui-contract.tsx'
);

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/remote-sync',
});
installDomGlobals(dom, { interactive: true, platform: 'TestOS' });

const downloads = [];
globalThis.__remoteSyncInteractiveDownloads = downloads;
let objectUrlSequence = 0;
Object.defineProperty(dom.window.URL, 'createObjectURL', {
  configurable: true,
  value: () => `blob:remote-sync-interactive-${++objectUrlSequence}`,
});
Object.defineProperty(dom.window.URL, 'revokeObjectURL', {
  configurable: true,
  value: () => undefined,
});
dom.window.HTMLAnchorElement.prototype.click = function click() {
  downloads.push({ filename: this.download, href: this.href });
};

const originalConsoleError = console.error;
console.error = (message, ...details) => {
  const expectedOnlineExportFailure =
    message === 'Failed to export data as JSON:' &&
    details[0] instanceof Error &&
    details[0].message === 'The Team dataset is temporarily unavailable.';
  if (!expectedOnlineExportFailure) {
    originalConsoleError(message, ...details);
  }
};

try {
  await runContract(entryPath, {
    aliases: [
      {
        find: '@/core/sync/remoteSyncClientFactory',
        replacement: fakeAdapterPath,
      },
      {
        find: './remoteSyncClientFactory',
        replacement: fakeAdapterPath,
      },
      {
        find: '@/core/db/database',
        replacement: fakeDatabasePath,
      },
      {
        find: '../db/database',
        replacement: fakeDatabasePath,
      },
      {
        find: '@/game-template/gamification',
        replacement: fakeGamificationPath,
      },
      {
        find: '@yudiel/react-qr-scanner',
        replacement: fakeScannerPath,
      },
    ],
  });
} finally {
  console.error = originalConsoleError;
  dom.window.close();
}
