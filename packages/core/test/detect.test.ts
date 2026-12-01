import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectFormat } from '../src/index.js';

const synthetic = join(import.meta.dirname, '../../../fixtures/synthetic');

describe('detectFormat', () => {
  for (const fmt of ['jpeg', 'png', 'webp'] as const) {
    it(`detects every synthetic ${fmt} fixture`, () => {
      const dir = join(synthetic, fmt);
      const files = readdirSync(dir).filter((f) => !f.endsWith('.json') && !f.startsWith('malformed'));
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) expect(detectFormat(readFileSync(join(dir, f))), f).toBe(fmt);
    });
  }

  it('returns unknown for junk', () => {
    expect(detectFormat(new Uint8Array([1, 2, 3]))).toBe('unknown');
  });
});
