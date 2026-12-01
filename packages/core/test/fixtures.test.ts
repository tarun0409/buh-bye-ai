// Runs every fixture (synthetic + locally collected real samples) through scan + clean and checks the
// output with independent tools: ExifTool for metadata, sharp for pixels.
import { afterAll, describe, expect, it } from 'vitest';
import { clean, MetadataError } from '../src/index.js';
import { endExiftool, exifTags, type Fixture, KIND_FOR, loadFixtures, pixelHash } from './helpers.js';

const fixtures = loadFixtures();
const EXT = { jpeg: 'jpg', png: 'png', webp: 'webp' } as const;
const ISO_21496 = new TextEncoder().encode('urn:iso:std:iso:ts:21496:-1\0');
const contains = (hay: Uint8Array, needle: Uint8Array) => Buffer.from(hay).includes(Buffer.from(needle));

afterAll(endExiftool);

describe.each(fixtures.map((f) => [f.rel, f] as const))('%s', (_rel, f: Fixture) => {
  const { exp, bytes } = f;

  if (exp.expectedOutcome === 'reject') {
    it('is rejected safely', async () => {
      await expect(clean(bytes)).rejects.toBeInstanceOf(MetadataError);
    });
    return;
  }

  it('is cleaned losslessly and completely', async () => {
    let result;
    try {
      result = await clean(bytes, {}, exp.file);
    } catch (e) {
      if (exp.expectedOutcome === 'clean-or-reject' && e instanceof MetadataError) return;
      throw e;
    }
    const out = result.bytes;
    const ext = EXT[exp.format];

    // 1. The scanner found every block the manifest lists.
    for (const s of exp.strip) {
      const kinds = KIND_FOR[s.id];
      expect(kinds, `no kind mapping for ${s.id}`).toBeDefined();
      expect(result.before.findings.some((x) => kinds!.includes(x.kind)), `scan missed ${s.id} (${s.container})`).toBe(true);
    }
    expect(result.before.filenameSignal !== null).toBe(exp.filenameSignal);

    // 2. Pixels unchanged.
    if (exp.pixelSha256) expect(await pixelHash(out)).toBe(exp.pixelSha256);

    // 3. ExifTool: stripped probes gone, kept probes still there.
    const tags = await exifTags(out, ext);
    for (const s of exp.strip) for (const p of s.probes) expect(tags[p], `${p} (${s.id}) still present`).toBeUndefined();
    for (const k of exp.keep) for (const p of k.probes) expect(tags[p], `${p} (${k.container}) was removed`).toBeDefined();

    // 4. Our own re-scan finds nothing but deliberately kept technical data.
    for (const x of result.after.findings) expect(x.categories, `${x.container} survived`).toEqual(['technical']);

    // 5. Orientation survives as the only EXIF tag.
    if (exp.orientation.afterFullClean !== 1) {
      expect(Number(tags['IFD0:Orientation'])).toBe(exp.orientation.afterFullClean);
      expect(Object.keys(tags).filter((k) => /^(IFD0|ExifIFD|GPS):/.test(k))).toEqual(['IFD0:Orientation']);
    } else {
      expect(tags['IFD0:Orientation']).toBeUndefined();
    }

    // 6. Idempotent.
    expect(Buffer.from((await clean(out)).bytes).equals(Buffer.from(out))).toBe(true);

    // 7. Files with nothing to remove come back byte-identical.
    if (exp.strip.length === 0 && !exp.hdr && exp.orientation.before === 1) expect(Buffer.from(out).equals(Buffer.from(bytes))).toBe(true);

    // 8. HDR gain map preserved, re-indexed and cleaned.
    if (exp.hdr) {
      expect(Number(tags['MPF0:NumberOfImages'])).toBe(2);
      const start = Number(tags['MPImage2:MPImageStart']);
      const length = Number(tags['MPImage2:MPImageLength']);
      expect(start + length).toBe(out.length);
      const gain = out.subarray(start, start + length);
      expect(await pixelHash(gain)).toBe(exp.hdr.gainMap.pixelSha256);
      expect(contains(out.subarray(0, start), ISO_21496), 'primary ISO 21496-1 block').toBe(true);
      expect(contains(gain, ISO_21496), 'gain-map ISO 21496-1 block').toBe(true);
      const gt = await exifTags(gain, 'jpg');
      expect(Object.keys(gt).filter((k) => /^(IFD0|ExifIFD|GPS|JUMBF|IPTC):/.test(k)), 'gain map metadata').toEqual([]);
      for (const x of exp.hdr.gainMap.stripXmp) expect(gt[`XMP-${x.replace(':', ':')}`]).toBeUndefined();
      expect(gt['XMP-xmp:CreatorTool']).toBeUndefined();
      if (exp.hdr.gainMap.keepXmp.length) {
        expect(gt['XMP-hdrgm:Version']).toBeDefined();
        expect(gt['XMP-hdrgm:GainMapMax']).toBeDefined();
        expect(Number(String(tags['XMP-GContainer:DirectoryItemLength']).split(',').at(-1))).toBe(length);
      }
    }
  });
});
