import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/utilities-operator-service',
  'utilities-operator-service-contract.ts'
);

await runContract(entryPath);
