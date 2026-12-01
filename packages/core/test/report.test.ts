import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clean, MetadataError, scan } from '../src/index.js';
import { endExiftool, exifTags, FIXTURES } from './helpers.js';

const load = (rel: string) => new Uint8Array(readFileSync(join(FIXTURES, rel)));
const has = (rel: string) => existsSync(join(FIXTURES, rel));
const CHATGPT = 'real/chatgpt/Dusk Football Match on the Astroturf Field.png';
const GEMINI = 'real/gemini/Gemini_Generated_Image_5h2n395h2n395h2n.png';

afterAll(endExiftool);

describe('scan report', () => {
  it('groups everything.jpg into all four categories', async () => {
    const r = await scan(load('synthetic/jpeg/everything.jpg'));
    const cats = new Set(r.findings.flatMap((f) => f.categories));
    for (const c of ['ai-provenance', 'location', 'device', 'personal']) expect(cats.has(c as never), c).toBe(true);
    expect(r.c2pa?.digitalSourceTypes.some((t) => t.endsWith('trainedAlgorithmicMedia'))).toBe(true);
    expect(r.findings.find((f) => f.kind === 'exif')?.details).toContain('GPS 37.77490, -122.41940');
  });

  it('reads multi-segment C2PA and Extended XMP', async () => {
    const r = await scan(load('synthetic/jpeg/c2pa-multisegment.jpg'));
    expect(r.c2pa?.manifests).toBe(1);
    const x = await scan(load('synthetic/jpeg/xmp-extended.jpg'));
    expect(x.findings.map((f) => f.kind)).toContain('xmp-extended');
  });

  it('decodes compressed PNG text (zTXt / compressed iTXt)', async () => {
    const r = await scan(load('synthetic/png/novelai-style.png'));
    expect(r.findings.find((f) => f.container.includes('zTXt'))?.details[0]).toMatch(/"prompt"/);
    expect(r.findings.find((f) => f.container.includes('zTXt'))?.categories).toEqual(['ai-provenance']);
  });

  it('flags generator filenames', async () => {
    expect((await scan(load('synthetic/png/Gemini_Generated_Image_synthetic.png'), 'Gemini_Generated_Image_synthetic.png')).filenameSignal).not.toBeNull();
    expect((await scan(load('synthetic/png/clean.png'), 'holiday.png')).filenameSignal).toBeNull();
  });

  it.skipIf(!has(CHATGPT))('reads the ChatGPT manifest and its declared watermark', async () => {
    const r = await scan(load(CHATGPT));
    expect(r.c2pa?.claimGenerators).toContain('OpenAI Media Service API');
    expect(r.c2pa?.softwareAgents).toContain('ChatGPT');
    expect(r.c2pa?.declaresWatermark).toBe(true);
    expect(r.pixelWatermark).toMatch(/watermark/);
  });

  it.skipIf(!has(GEMINI))('reads the Gemini manifest chain and notes SynthID', async () => {
    const r = await scan(load(GEMINI), 'Gemini_Generated_Image_5h2n395h2n395h2n.png');
    expect(r.c2pa?.claimGenerators.join(' ')).toMatch(/Google/);
    expect(r.c2pa!.manifests).toBeGreaterThan(1);
    expect(r.pixelWatermark).toMatch(/SynthID/);
    expect(r.filenameSignal).not.toBeNull();
  });

  it('rejects unsupported input', async () => {
    await expect(scan(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'unsupported' });
    await expect(scan(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(MetadataError);
  });
});

describe('clean options', () => {
  it('keepOrientation: false drops all EXIF', async () => {
    const out = (await clean(load('synthetic/jpeg/exif-orientation-6.jpg'), { keepOrientation: false })).bytes;
    expect((await exifTags(out, 'jpg'))['IFD0:Orientation']).toBeUndefined();
  });

  it('keepHdr: false removes the gain map and every HDR block', async () => {
    const src = load('synthetic/jpeg/ultrahdr-gainmap.jpg');
    const { bytes, after } = await clean(src, { keepHdr: false });
    const tags = await exifTags(bytes, 'jpg');
    expect(tags['MPF0:NumberOfImages']).toBeUndefined();
    expect(Object.keys(tags).some((k) => k.startsWith('XMP-'))).toBe(false);
    expect(after.hdrGainMap).toBe(false);
    expect(after.findings).toEqual([]);
    expect(bytes.at(-2)).toBe(0xff);
    expect(bytes.at(-1)).toBe(0xd9);
  });

  it('reports removed bytes', async () => {
    const r = await clean(load('synthetic/jpeg/everything.jpg'));
    expect(r.removedBytes).toBeGreaterThan(3000);
    expect(r.after.findings).toEqual([]);
  });
});
