import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { runContract } from './run-contract.mjs';

const repoRoot = process.cwd();

const entryPath = path.join(
  repoRoot,
  'scripts/contracts/local-scouting-change-ingress',
  'local-scouting-change-ingress-contract.ts'
);

const directMutationPattern =
  /\b(?:db\.)?scoutingData\.(?:put|bulkPut|add|bulkAdd|update|delete|bulkDelete|clear|modify)\s*\(/;
const databaseAdapterPath = 'src/core/db/database.ts';
for (const relativePath of await listTypeScriptFiles(path.join(repoRoot, 'src'))) {
  if (relativePath === databaseAdapterPath) continue;
  const source = await readFile(path.join(repoRoot, relativePath), 'utf8');
  assert.doesNotMatch(
    source,
    directMutationPattern,
    `${relativePath} must route accepted local changes through the canonical ingress`
  );
}

await runContract(entryPath);
console.log('Local scouting change ingress contract passed.');

function toVitePath(filePath) {
  return filePath.split(path.sep).join('/');
}

async function listTypeScriptFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listTypeScriptFiles(absolutePath)));
    } else if (/\.tsx?$/.test(entry.name)) {
      files.push(toVitePath(path.relative(repoRoot, absolutePath)));
    }
  }
  return files;
}
