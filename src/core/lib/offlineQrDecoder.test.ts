import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { ZXING_WASM_SHA256 } from 'barcode-detector';
import { describe, expect, it } from 'vitest';

describe('offline QR decoder', () => {
  it('bundles the exact decoder file the scanner was built for', async () => {
    const decoderPath = createRequire(import.meta.url).resolve(
      'zxing-wasm/reader/zxing_reader.wasm'
    );
    const hash = createHash('sha256')
      .update(await readFile(decoderPath))
      .digest('hex');

    // If this fails after upgrading the scanner, update zxing-wasm in package.json to match.
    expect(hash).toBe(ZXING_WASM_SHA256);
  });
});
