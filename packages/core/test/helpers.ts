// Test helpers: fixture manifests, an independent reader (ExifTool) and a pixel decoder (sharp).
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { exiftool } from 'exiftool-vendored';
import sharp from 'sharp';

export const FIXTURES = join(import.meta.dirname, '../../../fixtures');

export interface Probe {
  id?: string;
  container: string;
  probes: string[];
}

export interface Expected {
  file: string;
  format: 'jpeg' | 'png' | 'webp';
  synthetic: boolean;
  pixelSha256?: string;
  expectedOutcome: 'clean' | 'reject' | 'clean-or-reject';
  malformed: boolean;
  filenameSignal: boolean;
  orientation: { before: number; afterFullClean: number };
  strip: (Probe & { id: string })[];
  keep: Probe[];
  hdr?: {
    layout: { role: string; offset: number; length: number }[];
    gainMap: { pixelSha256: string; keepXmp: string[]; stripXmp: string[]; keepSegments: string[] };
  };
  c2paValidation?: 'valid' | 'invalid' | 'none';
}

export interface Fixture {
  rel: string;
  path: string;
  bytes: Uint8Array;
  exp: Expected;
}

export function loadFixtures(): Fixture[] {
  return ['synthetic', 'real']
    .flatMap((root) => readdirSync(join(FIXTURES, root), { recursive: true }).map((f) => join(FIXTURES, root, String(f))))
    .filter((f) => f.endsWith('.expected.json'))
    .sort()
    .map((m) => {
      const exp = JSON.parse(readFileSync(m, 'utf8')) as Expected;
      const path = join(dirname(m), exp.file);
      return { rel: relative(FIXTURES, path).split(sep).join('/'), path, bytes: new Uint8Array(readFileSync(path)), exp };
    });
}

const tmp = mkdtempSync(join(tmpdir(), 'signal-remover-'));
let n = 0;

/** Write bytes to a temp file with the right extension (ExifTool reads files, not buffers). */
export function tempFile(bytes: Uint8Array, ext: string): string {
  const p = join(tmp, `out-${n++}.${ext}`);
  writeFileSync(p, bytes);
  return p;
}

export async function exifTags(bytes: Uint8Array, ext: string): Promise<Record<string, unknown>> {
  return (await exiftool.readRaw(tempFile(bytes, ext), ['-G1', '-a', '-u', '-s', '-n'])) as Record<string, unknown>;
}

export const endExiftool = () => exiftool.end();

export async function pixelHash(bytes: Uint8Array): Promise<string> {
  const { data } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return createHash('sha256').update(data).digest('hex');
}

/** Which report finding kinds satisfy each expected strip id. */
export const KIND_FOR: Record<string, string[]> = {
  exif: ['exif'],
  'exif-orientation': ['exif'],
  xmp: ['xmp'],
  'xmp-extended': ['xmp-extended'],
  iptc: ['iptc'],
  c2pa: ['c2pa'],
  comment: ['text'],
  'png-parameters': ['text'],
  'png-comfyui': ['text'],
  'png-novelai': ['text'],
  'png-text': ['text'],
  'png-time': ['time'],
  mpf: ['mpf-image'],
  trailer: ['trailer', 'mpf-image'],
};
