import { JSDOM } from 'jsdom';
import { installDomGlobals } from './dom-test-environment.mjs';
import { runContract } from './run-contract.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/remote-sync',
});
installDomGlobals(dom, { interactive: true });
try {
  await runContract('scripts/contracts/remote-sync/browserRecoveryPanel.test.tsx');
} finally {
  dom.window.close();
}
