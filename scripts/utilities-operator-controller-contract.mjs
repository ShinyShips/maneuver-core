import { installDomGlobals } from './dom-test-environment.mjs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/utilities-operator-controller',
  'utilities-operator-controller-contract.ts'
);

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/utilities.html',
});
installDomGlobals(dom, { localStorage: true });

try {
  await runContract(entryPath);
} finally {
  dom.window.close();
}
