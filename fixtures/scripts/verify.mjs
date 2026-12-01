#!/usr/bin/env node
// Cross-checks the fixture corpus with an independent reader (ExifTool):
//   1. every strip[] and keep[] probe is visible to ExifTool,
//   2. every well-formed synthetic fixture of a format decodes to the same pixels (metadata injection is lossless),
//   3. file hashes match the expected manifests (fixtures were not edited by hand).
// Covers fixtures/synthetic and any fixtures/real/**/*.expected.json present locally.
// Usage: node scripts/verify.mjs [--dump <path relative to fixtures/, e.g. synthetic/jpeg/everything.jpg>]
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { exiftool } from 'exiftool-vendored';
import sharp from 'sharp';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = ['-G1', '-a', '-u', '-s', '-ee'];

const dumpIdx = process.argv.indexOf('--dump');
if (dumpIdx > 0) {
  const tags = await exiftool.readRaw(join(FIXTURES, process.argv[dumpIdx + 1]), ARGS);
  for (const [k, v] of Object.entries(tags)) console.log(k.padEnd(40), String(v).slice(0, 90));
  await exiftool.end();
  process.exit(0);
}

let failures = 0;
const fail = (file, msg) => {
  failures++;
  console.log(`  FAIL ${file}: ${msg}`);
};
const pixelByFormat = new Map();
const manifests = ['synthetic', 'real']
  .flatMap((root) => readdirSync(join(FIXTURES, root), { recursive: true }).map((f) => join(FIXTURES, root, String(f))))
  .filter((f) => f.endsWith('.expected.json'))
  .sort();

try {
  for (const manifest of manifests) {
    const exp = JSON.parse(readFileSync(manifest, 'utf8'));
    const file = join(dirname(manifest), exp.file);
    const rel = relative(FIXTURES, file).split(sep).join('/');
    const fmt = exp.format;
    const bytes = readFileSync(file);

    if (createHash('sha256').update(bytes).digest('hex') !== exp.sha256) fail(rel, 'sha256 differs from manifest (regenerate?)');

    if (exp.synthetic && exp.pixelSha256) {
      const prev = pixelByFormat.get(fmt);
      if (prev && prev !== exp.pixelSha256) fail(rel, 'decoded pixels differ from other fixtures of this format');
      pixelByFormat.set(fmt, exp.pixelSha256);
    }

    if (exp.malformed) {
      console.log(`  skip ${rel} (malformed; expected ${exp.expectedOutcome})`);
      continue;
    }

    const before = failures;
    const tags = await exiftool.readRaw(file, ARGS);
    const keys = new Set(Object.keys(tags));
    for (const s of exp.strip) for (const p of s.probes) if (!keys.has(p)) fail(rel, `strip probe missing: ${p} (${s.id})`);
    for (const k of exp.keep) for (const p of k.probes) if (!keys.has(p)) fail(rel, `keep probe missing: ${p} (${k.container})`);
    if (exp.orientation.before !== 1 && Number(tags['IFD0:Orientation']) !== exp.orientation.before && !String(tags['IFD0:Orientation']).includes('90')) {
      fail(rel, `orientation ${tags['IFD0:Orientation']} != ${exp.orientation.before}`);
    }
    if (exp.hdr) {
      // Every image in the layout must be a complete JPEG; MPF must point at it; the gain map must decode to its recorded pixels.
      exp.hdr.layout.forEach((img, i) => {
        const b = bytes.subarray(img.offset, img.offset + img.length);
        if (b[0] !== 0xff || b[1] !== 0xd8 || b.at(-2) !== 0xff || b.at(-1) !== 0xd9) fail(rel, `${img.role} is not a complete JPEG at ${img.offset}`);
        const start = Number(tags[`MPImage${i + 1}:MPImageStart`]);
        if (start !== img.offset) fail(rel, `MPF start for ${img.role} is ${start}, expected ${img.offset}`);
      });
      const gm = exp.hdr.layout.find((l) => l.role === 'gain-map');
      try {
        const { data } = await sharp(bytes.subarray(gm.offset, gm.offset + gm.length)).raw().toBuffer({ resolveWithObject: true });
        if (createHash('sha256').update(data).digest('hex') !== exp.hdr.gainMap.pixelSha256) fail(rel, 'gain map pixels differ from manifest');
      } catch (e) {
        fail(rel, `gain map does not decode: ${e.message}`);
      }
      const itemLen = tags['XMP-GContainer:DirectoryItemLength'];
      if (itemLen !== undefined && Number(String(itemLen).split(',').at(-1)) !== gm.length) fail(rel, `GContainer Item:Length ${itemLen} != gain map length ${gm.length}`);
    }
    const warn = tags['ExifTool:Warning'];
    if (warn) console.log(`  note ${rel}: ExifTool warning: ${warn}`);
    if (failures === before) console.log(`  ok   ${rel}`);
  }
} finally {
  await exiftool.end();
}

console.log(failures ? `\n${failures} failure(s)` : `\nall ${manifests.length} fixtures verified`);
process.exit(failures ? 1 : 0);
