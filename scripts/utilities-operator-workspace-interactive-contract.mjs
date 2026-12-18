import { installDomGlobals } from './dom-test-environment.mjs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/utilities-operator-workspace-interactive',
  'utilities-operator-workspace-contract.tsx'
);

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/utilities.html',
});
installDomGlobals(dom, { interactive: true });
globalThis.__utilitiesOperatorEvents = [];

try {
  await runContract(entryPath);
} finally {
  dom.window.close();
}
