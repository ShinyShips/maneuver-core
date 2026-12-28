import 'fake-indexeddb/auto';
import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/canonical-document-queue',
  'canonical-document-queue-contract.ts'
);

await runContract(entryPath);
