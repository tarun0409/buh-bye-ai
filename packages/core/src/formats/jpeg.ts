// JPEG: segment-level scan and clean. Entropy-coded data is copied verbatim, so pixels never change.
import { be16, be32, concat, encodeLatin1, malformed, need, startsWith, truncated, u16be, utf8, view } from '../bytes.js';
import type { ReportBuilder } from '../report.js';
import { orientationOnlyTiff, readExif } from '../tiff.js';
import type { CleanOptions } from '../types.js';
import { gainMapXmp, primaryHdrXmp, readXmp } from '../xmp.js';

const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_ID = 'http://ns.adobe.com/xmp/extension/\0';
const ISO_21496_ID = 'urn:iso:std:iso:ts:21496:-1\0';

type SegKind = 'jfif' | 'jfxx' | 'exif' | 'xmp' | 'xmp-ext' | 'icc' | 'mpf' | 'iso21496' | 'c2pa' | 'iptc' | 'adobe' | 'comment' | 'app-other' | 'coding';

interface Seg {
  marker: number;
  start: number; // offset of 0xFF
  end: number; // exclusive
  data: Uint8Array; // payload after the 2-byte length
  kind: SegKind;
}

interface Parsed {
  segs: Seg[];
  eoiEnd: number;
}

function classify(marker: number, d: Uint8Array): SegKind {
  if (marker === 0xfe) return 'comment';
  if (marker < 0xe0 || marker > 0xef) return 'coding';
  if (marker === 0xe0 && startsWith(d, 'JFIF\0')) return 'jfif';
  if (marker === 0xe0 && startsWith(d, 'JFXX\0')) return 'jfxx';
  if (marker === 0xe1 && startsWith(d, 'Exif\0')) return 'exif';
  if (marker === 0xe1 && startsWith(d, XMP_ID)) return 'xmp';
  if (marker === 0xe1 && startsWith(d, XMP_EXT_ID)) return 'xmp-ext';
  if (marker === 0xe2 && startsWith(d, 'ICC_PROFILE\0')) return 'icc';
  if (marker === 0xe2 && startsWith(d, 'MPF\0')) return 'mpf';
  if (marker === 0xe2 && startsWith(d, ISO_21496_ID)) return 'iso21496';
  if (marker === 0xeb && startsWith(d, 'JP')) return 'c2pa';
  if (marker === 0xed && startsWith(d, 'Photoshop 3.0\0')) return 'iptc';
  if (marker === 0xee && startsWith(d, 'Adobe')) return 'adobe';
  return 'app-other';
}

/** Walk every marker from SOI to EOI. Throws MetadataError on anything malformed or truncated. */
export function parseJpeg(b: Uint8Array): Parsed {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) malformed('not a JPEG (missing SOI)');
  const segs: Seg[] = [];
  let p = 2;
  let sawSos = false;
  for (;;) {
    if (p + 1 >= b.length) truncated('JPEG ends before EOI');
    if (b[p] !== 0xff) malformed(`expected a marker at offset ${p}`);
    let m = b[p + 1]!;
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xd9) {
      if (!sawSos) malformed('EOI before any image data');
      return { segs, eoiEnd: p + 2 };
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += 2;
      continue;
    }
    if (m === 0xd8 || m === 0x00) malformed(`unexpected marker 0x${m.toString(16)} at ${p}`);
    need(b, p + 4, 'segment header');
    const len = u16be(b, p + 2);
    if (len < 2) malformed(`segment length ${len} at ${p}`);
    need(b, p + 2 + len, `segment 0x${m.toString(16)} at ${p}`);
    const data = b.subarray(p + 4, p + 2 + len);
    segs.push({ marker: m, start: p, end: p + 2 + len, data, kind: classify(m, data) });
    p += 2 + len;
    if (m === 0xda) {
      sawSos = true;
      // Entropy-coded data: advance to the next real marker (not stuffing FF00, not RSTn, not fill).
      for (;;) {
        if (p + 1 >= b.length) truncated('image data ends before EOI');
        if (b[p] === 0xff) {
          m = b[p + 1]!;
          if (m !== 0x00 && !(m >= 0xd0 && m <= 0xd7) && m !== 0xff) break;
        }
        p++;
      }
    }
  }
}

// ---------------------------------------------------------------- MPF

interface MpEntry {
  attr: number;
  size: number;
  offset: number; // relative to the MPF TIFF header
}

function readMpf(seg: Seg): { entries: MpEntry[]; tiffStart: number } | null {
  const tiff = seg.data.subarray(4);
  const tiffStart = seg.start + 4 + 4;
  if (tiff.length < 8) return null;
  const le = tiff[0] === 0x49;
  if (!le && tiff[0] !== 0x4d) return null;
  const dv = view(tiff);
  const ok = (p: number, n: number) => p >= 0 && p + n <= tiff.length;
  const ifd = dv.getUint32(4, le);
  if (!ok(ifd, 2)) return null;
  const n = dv.getUint16(ifd, le);
  for (let i = 0; i < n; i++) {
    const p = ifd + 2 + i * 12;
    if (!ok(p, 12)) return null;
    if (dv.getUint16(p, le) !== 0xb002) continue;
    const count = dv.getUint32(p + 4, le);
    const off = dv.getUint32(p + 8, le);
    if (!ok(off, count)) return null;
    const entries: MpEntry[] = [];
    for (let k = 0; k + 16 <= count; k += 16) {
      entries.push({ attr: dv.getUint32(off + k, le), size: dv.getUint32(off + k + 4, le), offset: dv.getUint32(off + k + 8, le) });
    }
    return { entries, tiffStart };
  }
  return null;
}

function writeMpf(entries: MpEntry[]): Uint8Array {
  const ifdOff = 8;
  const dataOff = ifdOff + 2 + 3 * 12 + 4;
  const body = concat([
    encodeLatin1('MM'), be16(42), be32(ifdOff),
    be16(3),
    be16(0xb000), be16(7), be32(4), encodeLatin1('0100'),
    be16(0xb001), be16(4), be32(1), be32(entries.length),
    be16(0xb002), be16(7), be32(16 * entries.length), be32(dataOff),
    be32(0),
    ...entries.map((e) => concat([be32(e.attr), be32(e.size), be32(e.offset), be16(0), be16(0)])),
  ]);
  return segment(0xe2, concat([encodeLatin1('MPF\0'), body]));
}

function segment(marker: number, data: Uint8Array): Uint8Array {
  if (data.length + 2 > 0xffff) throw new Error('segment too large');
  return concat([new Uint8Array([0xff, marker]), be16(data.length + 2), data]);
}

// ---------------------------------------------------------------- HDR

interface Hdr {
  gainMap: { start: number; end: number; attr: number };
  primaryAttr: number;
  xmpVersion: string | null; // hdrgm:Version from the primary XMP (null if signalled by ISO only)
}

const xmpText = (s: Seg) => utf8(s.data.subarray(XMP_ID.length));

function detectHdr(b: Uint8Array, p: Parsed): Hdr | null {
  const mpfSeg = p.segs.find((s) => s.kind === 'mpf');
  if (!mpfSeg) return null;
  const mpf = readMpf(mpfSeg);
  if (!mpf || mpf.entries.length < 2) return null;
  const xmpSeg = p.segs.find((s) => s.kind === 'xmp');
  const x = xmpSeg ? readXmp(xmpText(xmpSeg)) : null;
  const primaryIso = p.segs.some((s) => s.kind === 'iso21496');
  const directoryLen = xmpSeg ? /Item:Semantic\s*=\s*["']GainMap["'][^>]*?Item:Length\s*=\s*["'](\d+)["']/.exec(xmpText(xmpSeg))?.[1] : undefined;
  if (!x?.hdrgmVersion && !x?.hasGainMapItem && !primaryIso) return null;

  let chosen: { start: number; end: number; attr: number } | null = null;
  for (const e of mpf.entries.slice(1)) {
    const start = mpf.tiffStart + e.offset;
    const end = start + e.size;
    if (e.offset === 0 || end > b.length || b[start] !== 0xff || b[start + 1] !== 0xd8) continue;
    let own: Parsed;
    try {
      own = parseJpeg(b.subarray(start, end));
    } catch {
      continue;
    }
    const hasHdrMeta = own.segs.some((s) => s.kind === 'iso21496' || (s.kind === 'xmp' && /hdrgm:/.test(xmpText(s))));
    if (hasHdrMeta || (directoryLen && Number(directoryLen) === e.size)) {
      chosen = { start, end, attr: e.attr };
      break;
    }
  }
  if (!chosen) return null;
  return { gainMap: chosen, primaryAttr: mpf.entries[0]!.attr, xmpVersion: x?.hdrgmVersion ?? (x?.hasGainMapItem ? '1.0' : null) };
}

// ---------------------------------------------------------------- scan

function c2paStreams(segs: Seg[]): Uint8Array[] {
  // APP11: "JP" CI, En (instance), Z (sequence), then box. Box header repeats in every segment.
  const byInstance = new Map<number, { z: number; d: Uint8Array }[]>();
  for (const s of segs) {
    if (s.kind !== 'c2pa' || s.data.length < 16) continue;
    const dv = view(s.data);
    const en = dv.getUint16(2);
    const z = dv.getUint32(4);
    const list = byInstance.get(en) ?? [];
    list.push({ z, d: s.data.subarray(8) });
    byInstance.set(en, list);
  }
  return [...byInstance.values()].map((parts) => {
    parts.sort((a, b) => a.z - b.z);
    const first = parts[0]!.d;
    const hdr = view(first).getUint32(0) === 1 ? 16 : 8;
    return concat([first, ...parts.slice(1).map((x) => x.d.subarray(hdr))]);
  });
}

export function scanJpeg(b: Uint8Array, rb: ReportBuilder, prefix = '', isPrimary = true): void {
  const p = parseJpeg(b);
  const hdr = isPrimary ? detectHdr(b, p) : null;
  if (hdr) rb.hdrGainMap = true;
  const label = (s: string) => prefix + s;

  for (const s of p.segs) {
    const size = s.end - s.start;
    switch (s.kind) {
      case 'exif':
        rb.exif(s.data.subarray(6), label('APP1 EXIF'), size, isPrimary);
        break;
      case 'xmp':
        rb.xmp(xmpText(s), label('APP1 XMP'), size);
        break;
      case 'iptc':
        rb.photoshopIrb(s.data.subarray(14), label('APP13 Photoshop / IPTC'), size);
        break;
      case 'comment':
        rb.text('Comment', utf8(s.data), label('COM comment'), size);
        break;
      case 'jfxx':
        rb.add('unknown', label('APP0 JFXX thumbnail'), size, ['technical'], ['Embedded thumbnail']);
        break;
      case 'app-other': {
        const id = String.fromCharCode(...s.data.subarray(0, 24)).split('\0')[0]!.replace(/[^\x20-\x7e]/g, '');
        rb.add('unknown', label(`APP${s.marker - 0xe0}${id ? ` (${id})` : ''}`), size, ['technical']);
        break;
      }
      case 'iso21496':
        if (!hdr && isPrimary) rb.add('unknown', label('APP2 ISO 21496-1 (orphan)'), size, ['technical']);
        break;
      default:
        break;
    }
  }
  const ext = p.segs.filter((s) => s.kind === 'xmp-ext');
  if (ext.length) {
    const text = utf8(concat(ext.map((s) => s.data.subarray(XMP_EXT_ID.length + 40))));
    rb.xmp(text, label(`APP1 Extended XMP (${ext.length} segments)`), ext.reduce((a, s) => a + s.end - s.start, 0), 'xmp-extended');
  }
  const app11 = p.segs.filter((s) => s.kind === 'c2pa');
  if (app11.length) {
    const streams = c2paStreams(p.segs);
    const bytes = app11.reduce((a, s) => a + s.end - s.start, 0);
    streams.forEach((jumbf, i) => rb.c2pa(jumbf, label(`APP11 C2PA / JUMBF${app11.length > 1 ? ` (${app11.length} segments)` : ''}`), i === 0 ? bytes : 0));
  }

  // Embedded images and trailing data.
  if (!isPrimary) return;
  const mpfSeg = p.segs.find((s) => s.kind === 'mpf');
  const mpf = mpfSeg ? readMpf(mpfSeg) : null;
  let covered = p.eoiEnd;
  for (const e of mpf?.entries.slice(1) ?? []) {
    const start = mpf!.tiffStart + e.offset;
    if (e.offset === 0 || start + e.size > b.length) continue;
    covered = Math.max(covered, start + e.size);
    if (hdr && start === hdr.gainMap.start) {
      scanJpeg(b.subarray(start, start + e.size), rb, 'Gain map: ', false);
      continue;
    }
    rb.add('mpf-image', 'Embedded image (MPF)', e.size, ['device'], [`${e.size} bytes; previews carry their own copy of camera metadata`]);
  }
  if (b.length > covered) rb.add('trailer', 'Data after end of image', b.length - covered, ['technical'], [`${b.length - covered} bytes`]);
}

// ---------------------------------------------------------------- clean

export function cleanJpeg(b: Uint8Array, opts: Required<CleanOptions>, mode: 'primary' | 'gainmap' = 'primary'): Uint8Array {
  const p = parseJpeg(b);
  const hdr = mode === 'primary' && opts.keepHdr ? detectHdr(b, p) : null;
  const exifSeg = p.segs.find((s) => s.kind === 'exif');
  const orientation = mode === 'primary' && exifSeg ? readExif(exifSeg.data.subarray(6)).orientation : 1;
  const orientationSeg =
    opts.keepOrientation && orientation >= 2 && orientation <= 8 ? segment(0xe1, concat([encodeLatin1('Exif\0\0'), orientationOnlyTiff(orientation)])) : null;

  const gain = hdr ? cleanJpeg(b.subarray(hdr.gainMap.start, hdr.gainMap.end), opts, 'gainmap') : null;

  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let outLen = 2;
  const push = (x: Uint8Array) => (parts.push(x), (outLen += x.length));
  let mpfAt = -1; // output offset of the MPF segment placeholder
  let mpfPartIndex = -1;
  let cursor = 2;
  let xmpDone = false;
  if (orientationSeg && p.segs[0]?.kind !== 'jfif') push(orientationSeg);

  for (const s of p.segs) {
    if (s.start > cursor) push(b.subarray(cursor, s.start)); // entropy-coded data between segments
    cursor = s.end;
    let keep = false;
    let replacement: Uint8Array | null = null;
    switch (s.kind) {
      case 'coding':
      case 'jfif':
      case 'icc':
      case 'adobe':
        keep = true;
        break;
      case 'iso21496':
        keep = !!hdr || (mode === 'gainmap' && opts.keepHdr);
        break;
      case 'xmp': {
        if (xmpDone) break;
        // HDR: the primary keeps hdrgm:Version + the GContainer directory; the gain map keeps hdrgm:* only.
        let packet: Uint8Array | null = null;
        if (hdr?.xmpVersion) packet = primaryHdrXmp(hdr.xmpVersion, gain!.length);
        else if (mode === 'gainmap' && opts.keepHdr) packet = gainMapXmp(xmpText(s));
        if (packet) {
          replacement = segment(0xe1, concat([encodeLatin1(XMP_ID), packet]));
          xmpDone = true;
        }
        break;
      }
      case 'mpf':
        if (hdr) {
          mpfAt = outLen;
          replacement = writeMpf([
            { attr: hdr.primaryAttr, size: 0, offset: 0 },
            { attr: hdr.gainMap.attr, size: 0, offset: 0 },
          ]);
          mpfPartIndex = parts.length;
        }
        break;
      default:
        break; // exif, xmp-ext, c2pa, iptc, comment, jfxx, app-other: removed
    }
    if (keep) push(b.subarray(s.start, s.end));
    else if (replacement) push(replacement);
    if (s.kind === 'jfif' && orientationSeg && s === p.segs[0]) push(orientationSeg);
  }
  push(b.subarray(cursor, p.eoiEnd));

  if (!hdr || !gain) return concat(parts);
  if (mpfAt < 0) return concat(parts); // unreachable: detectHdr requires MPF
  const primaryLen = outLen;
  const tiffStart = mpfAt + 8;
  parts[mpfPartIndex] = writeMpf([
    { attr: hdr.primaryAttr, size: primaryLen, offset: 0 },
    { attr: hdr.gainMap.attr, size: gain.length, offset: primaryLen - tiffStart },
  ]);
  return concat([...parts, gain]);
}
