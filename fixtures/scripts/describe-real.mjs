#!/usr/bin/env node
// Drafts <file>.expected.json for real-world JPEG / PNG / WebP samples by combining a structural
// container scan with ExifTool's view. Review the drafts by hand; they are a starting point, not ground truth.
//
// Usage: node scripts/describe-real.mjs <folder under fixtures/real> [--source "..."] [--license "..."] [--force]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { exiftool } from 'exiftool-vendored';

const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', 'real');
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const target = args[0] && !args[0].startsWith('--') ? join(REAL, args[0]) : null;
if (!target) {
  console.error('usage: describe-real.mjs <folder under fixtures/real> [--source ...] [--license ...] [--force]');
  process.exit(2);
}
const source = opt('--source') ?? 'unknown';
const license = opt('--license') ?? 'unknown';
const force = args.includes('--force');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const ascii = (b, s, e) => Buffer.from(b.subarray(s, e)).toString('latin1');
const startsWith = (data, s) => ascii(data, 0, s.length) === s;

// ------------------------------------------------------------------- JPEG

/** Walk every marker until EOI, including multi-scan (progressive) files. */
function scanJpeg(buf) {
  const units = [];
  let p = 2;
  for (;;) {
    if (p + 1 >= buf.length) throw new Error('no EOI');
    if (buf[p] !== 0xff) throw new Error(`expected marker at ${p}`);
    let m = buf[p + 1];
    if (m === 0xff) { p++; continue; } // fill byte
    if (m === 0xd9) return { units, trailing: buf.length - (p + 2) };
    const len = (buf[p + 2] << 8) | buf[p + 3];
    units.push({ kind: classifyJpeg(m, buf.subarray(p + 4, p + 2 + len)), bytes: len + 2 });
    p += len + 2;
    if (m === 0xda) {
      // entropy-coded data: skip to the next marker that is not stuffing (FF00), RSTn or fill
      while (p + 1 < buf.length) {
        if (buf[p] === 0xff) {
          m = buf[p + 1];
          if (m !== 0x00 && !(m >= 0xd0 && m <= 0xd7) && m !== 0xff) break;
        }
        p++;
      }
    }
  }
}

function classifyJpeg(m, data) {
  if (m === 0xe0 && startsWith(data, 'JFIF\0')) return 'jfif';
  if (m === 0xe1 && startsWith(data, 'Exif\0')) return 'exif';
  if (m === 0xe1 && startsWith(data, 'http://ns.adobe.com/xap/1.0/\0')) return 'xmp';
  if (m === 0xe1 && startsWith(data, 'http://ns.adobe.com/xmp/extension/\0')) return 'xmp-extended';
  if (m === 0xe2 && startsWith(data, 'ICC_PROFILE\0')) return 'icc';
  if (m === 0xe2 && startsWith(data, 'MPF\0')) return 'mpf';
  if (m === 0xeb && startsWith(data, 'JP')) return 'c2pa';
  if (m === 0xed && startsWith(data, 'Photoshop 3.0\0')) return 'iptc';
  if (m === 0xee && startsWith(data, 'Adobe')) return 'adobe';
  if (m === 0xfe) return 'comment';
  if (m >= 0xe0 && m <= 0xef) return `app${m - 0xe0}-unknown`;
  return null; // coding segment
}

// -------------------------------------------------------------------- PNG

const PNG_CRITICAL = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'bKGD', 'acTL', 'fcTL', 'fdAT']);
const PNG_COLOR = new Set(['sRGB', 'gAMA', 'cHRM', 'sBIT', 'pHYs', 'cICP', 'mDCv', 'cLLi']);

function scanPng(buf) {
  const units = [];
  let p = 8;
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = ascii(buf, p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    let kind = null;
    if (type === 'iCCP') kind = 'icc';
    else if (PNG_COLOR.has(type)) kind = 'png-color';
    else if (type === 'caBX') kind = 'c2pa';
    else if (type === 'eXIf') kind = 'exif';
    else if (type === 'tIME') kind = 'png-time';
    else if (['tEXt', 'iTXt', 'zTXt'].includes(type)) kind = ascii(data, 0, data.indexOf(0)) === 'XML:com.adobe.xmp' ? 'xmp' : 'png-text';
    else if (!PNG_CRITICAL.has(type)) kind = `png-${type}-unknown`;
    units.push({ kind, bytes: len + 12, detail: kind === 'png-text' ? ascii(data, 0, data.indexOf(0)) : undefined });
    p += len + 12;
    if (type === 'IEND') return { units, trailing: buf.length - p };
  }
  throw new Error('no IEND');
}

// ------------------------------------------------------------------- WebP

function scanWebp(buf) {
  const units = [];
  const end = 8 + buf.readUInt32LE(4);
  let p = 12;
  while (p + 8 <= Math.min(end, buf.length)) {
    const type = ascii(buf, p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    const kind = { ICCP: 'icc', EXIF: 'exif', 'XMP ': 'xmp', C2PA: 'c2pa' }[type]
      ?? (['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF'].includes(type) ? null : `webp-${type.trim()}-unknown`);
    units.push({ kind, bytes: 8 + size + (size & 1) });
    p += 8 + size + (size & 1);
  }
  return { units, trailing: Math.max(0, buf.length - end) };
}

// --------------------------------------------------------- classification

// ExifTool -G1 groups that belong to each block, used to pick probes.
const PNG_HEADER = /^PNG:(ImageWidth|ImageHeight|BitDepth|ColorType|Compression|Filter|Interlace|Gamma|SRGBRendering|WhitePoint.*|Red.*|Green.*|Blue.*)$/;
const GROUPS = {
  exif: (k) => /^(IFD\d|ExifIFD|GPS|InteropIFD|SubIFD|MakerNotes|Nikon|Canon|Sony|Apple|Samsung|Panasonic|Olympus|Fujifilm|Pentax|Leica)/.test(k),
  xmp: (k) => k.startsWith('XMP-'),
  'xmp-extended': (k) => k.startsWith('XMP-'),
  iptc: (k) => k.startsWith('IPTC:') || k.startsWith('Photoshop:'),
  c2pa: (k) => k.startsWith('JUMBF:') || k.startsWith('CBOR:'),
  mpf: (k) => k.startsWith('MPF0:'),
  'png-text': (k) => k.startsWith('PNG:') && !PNG_HEADER.test(k),
  'png-time': (k) => k === 'PNG:ModifyDate',
  jfif: (k) => k.startsWith('JFIF:'),
  icc: (k) => k.startsWith('ICC-header:'),
  adobe: (k) => k.startsWith('Adobe:'),
};
const PREFERRED = [
  'IFD0:Make', 'IFD0:Model', 'IFD0:Software', 'GPS:GPSLatitude', 'ExifIFD:SerialNumber', 'XMP-xmp:CreatorTool', 'XMP-iptcExt:DigitalSourceType',
  'XMP-dcterms:Provenance', 'IPTC:By-line', 'Photoshop:XResolution', 'JUMBF:JUMDLabel', 'CBOR:ActionsAction', 'CBOR:ActionsDigitalSourceType',
  'CBOR:Claim_Generator_InfoName', 'CBOR:Claim_generator', 'MPF0:NumberOfImages', 'JFIF:JFIFVersion', 'ICC-header:ProfileVersion', 'Adobe:DCTEncodeVersion',
];

function probesFor(kind, keys) {
  const inBlock = keys.filter((k) => GROUPS[kind]?.(k));
  const preferred = PREFERRED.filter((k) => inBlock.includes(k));
  return (preferred.length ? preferred : inBlock).slice(0, 3);
}

const KEEP = new Set(['jfif', 'icc', 'adobe', 'png-color']);
const LABEL = {
  jpeg: {
    jfif: 'APP0 JFIF', exif: 'APP1 EXIF', xmp: 'APP1 XMP', 'xmp-extended': 'APP1 Extended XMP', icc: 'APP2 ICC profile', mpf: 'APP2 MPF index',
    c2pa: 'APP11 C2PA JUMBF', iptc: 'APP13 Photoshop IRB / IPTC', adobe: 'APP14 Adobe', comment: 'COM',
  },
  png: { icc: 'iCCP', 'png-color': 'Colour chunks (sRGB/gAMA/cHRM/pHYs/...)', c2pa: 'caBX C2PA JUMBF', exif: 'eXIf', xmp: 'iTXt XML:com.adobe.xmp', 'png-text': 'Text chunks', 'png-time': 'tIME' },
  webp: { icc: 'ICCP', exif: 'EXIF chunk', xmp: 'XMP chunk', c2pa: 'C2PA chunk' },
};
const TRAILER = { jpeg: 'Data after EOI', png: 'Data after IEND', webp: 'Data after RIFF end' };

// C2PA public-testfile naming: E-* and X* cases are deliberately invalid.
const c2paValidity = (name) => (/E-[a-z]{3}-|-X/.test(name) ? 'invalid' : 'valid');
const FILENAME_SIGNAL = /Gemini_Generated_Image|DALL[·.]?E|ChatGPT Image|ComfyUI_|Firefly|Midjourney|^mj_|^grok|Image_fx|Designer|Copilot/i;

function detect(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpeg';
  if (ascii(buf, 1, 4) === 'PNG') return 'png';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'webp';
  return null;
}

try {
  const files = readdirSync(target, { recursive: true }).map(String).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  for (const rel of files.sort()) {
    const file = join(target, rel);
    const out = `${file}.expected.json`;
    if (existsSync(out) && !force) { console.log(`  keep ${rel} (exists; --force to overwrite)`); continue; }
    const buf = readFileSync(file);
    const format = detect(buf);
    if (!format) { console.log(`  skip ${rel} (unrecognised format)`); continue; }
    const { units, trailing } = { jpeg: scanJpeg, png: scanPng, webp: scanWebp }[format](buf);
    const tags = await exiftool.readRaw(file, ['-G1', '-a', '-u', '-s', '-n']); // -n: numeric values (e.g. Orientation 6, not "Rotate 90 CW")
    const keys = Object.keys(tags);

    const blocks = new Map();
    for (const u of units) {
      if (!u.kind) continue;
      const b = blocks.get(u.kind) ?? { kind: u.kind, segments: 0, bytes: 0, details: [] };
      b.segments++;
      b.bytes += u.bytes;
      if (u.detail) b.details.push(u.detail);
      blocks.set(u.kind, b);
    }

    const aiSignals = [];
    const dst = tags['XMP-iptcExt:DigitalSourceType'] ?? tags['CBOR:ActionsDigitalSourceType'];
    if (dst) aiSignals.push(`DigitalSourceType = ${dst}`);
    if (blocks.has('c2pa')) aiSignals.push('C2PA manifest present');
    if (tags['CBOR:Claim_Generator_InfoName']) aiSignals.push(`C2PA claim generator = ${tags['CBOR:Claim_Generator_InfoName']}`);
    if (tags['CBOR:ActionsSoftwareAgentName']) aiSignals.push(`C2PA softwareAgent = ${tags['CBOR:ActionsSoftwareAgentName']}`);
    if (String(tags['CBOR:ActionsAction'] ?? '').includes('watermarked')) aiSignals.push('C2PA declares a pixel watermark (not removable by metadata stripping)');
    if (tags['XMP-dcterms:Provenance']) aiSignals.push('XMP dcterms:provenance points at a C2PA manifest');
    if (blocks.has('png-text')) aiSignals.push(`PNG text keywords: ${blocks.get('png-text').details.join(', ')}`);

    const strip = [];
    const keep = [];
    for (const b of blocks.values()) {
      const entry = { id: b.kind, container: LABEL[format][b.kind] ?? b.kind, segments: b.segments, bytes: b.bytes, probes: probesFor(b.kind, keys) };
      if (b.details.length) entry.keywords = b.details;
      if (KEEP.has(b.kind)) { keep.push({ container: entry.container, probes: entry.probes }); continue; }
      entry.categories = [
        ...(b.kind === 'c2pa' || b.kind === 'png-text' || (b.kind.startsWith('xmp') && aiSignals.length) ? ['ai-provenance'] : []),
        ...(b.kind === 'exif' && keys.some((k) => k.startsWith('GPS:GPSLatitude')) ? ['location'] : []),
        ...(b.kind === 'exif' && (tags['IFD0:Make'] || keys.some((k) => /SerialNumber/.test(k))) ? ['device'] : []),
        ...(['xmp', 'iptc', 'comment', 'png-time'].includes(b.kind) ? ['personal'] : []),
      ];
      strip.push(entry);
    }
    if (trailing > 0) {
      strip.push({
        id: 'trailer', container: TRAILER[format], bytes: trailing, categories: ['device'], probes: [],
        note: blocks.has('mpf') ? 'MPF secondary images (previews / gain map) with their own metadata' : 'Unknown trailing data',
      });
    }

    const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    const orientation = Number(tags['IFD0:Orientation'] ?? 1) || 1;
    const expected = {
      file: basename(file),
      format,
      synthetic: false,
      source,
      license,
      collectedOn: new Date().toISOString().slice(0, 10),
      description: 'Drafted by describe-real.mjs; review before relying on it.',
      sizeBytes: buf.length,
      sha256: sha256(buf),
      dimensions: { width: info.width, height: info.height },
      decoded: `${info.width}x${info.height}x${info.channels}`,
      pixelSha256: sha256(data),
      expectedOutcome: 'clean',
      malformed: false,
      filenameSignal: FILENAME_SIGNAL.test(basename(file)),
      orientation: { before: orientation, afterFullClean: orientation },
      ...(source.includes('C2PA public test files') ? { c2paValidation: blocks.has('c2pa') ? c2paValidity(basename(file)) : 'none' } : {}),
      aiSignals,
      strip,
      keep,
    };
    writeFileSync(out, `${JSON.stringify(expected, null, 2)}\n`);
    console.log(`  wrote ${relative(REAL, out)}  strip=[${strip.map((s) => `${s.id}×${s.segments ?? 1}`).join(' ')}] keep=[${keep.map((k) => k.container).join(', ')}]`);
  }
} finally {
  await exiftool.end();
}
