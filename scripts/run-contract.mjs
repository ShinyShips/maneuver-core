import path from 'node:path';
import { createServer } from 'vite';

/** Load a checked-in TypeScript contract with isolated, per-contract aliases. */
export async function runContract(entryPath, { aliases = [] } = {}) {
  const root = process.cwd();
  const server = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'error',
    root,
    resolve: { alias: [...aliases, { find: '@', replacement: path.join(root, 'src') }] },
    optimizeDeps: { noDiscovery: true },
    server: { hmr: false, middlewareMode: true, ws: false },
  });
  try {
    const modulePath = '/' + path.relative(root, entryPath).split(path.sep).join('/');
    await server.ssrLoadModule(modulePath);
  } finally {
    await server.close();
  }
}
