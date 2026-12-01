// Container writers: wrap metadata payloads as JPEG segments / PNG chunks / WebP chunks
// and insert them into a clean base image.
import { crc32, deflateSync } from 'node:zlib';
import { concat, latin1, md5Hex, u16be, u32be, u32le, utf8 } from './builders.mjs';

// ------------------------------------------------------------------- JPEG

const MAX_SEG_DATA = 0xffff - 2;

export function jpegSegment(marker, data) {
  if (data.length > MAX_SEG_DATA) throw new Error(`segment 0x${marker.toString(16)} too large: ${data.length}`);
  return concat(new Uint8Array([0xff, marker]), u16be(data.length + 2), data);
}

export const jpegExif = (tiff) => jpegSegment(0xe1, concat(latin1('Exif\0\0'), tiff));
export const jpegXmp = (packet) => jpegSegment(0xe1, concat(latin1('http://ns.adobe.com/xap/1.0/\0'), packet));
export const jpegIptc = (irb) => jpegSegment(0xed, concat(latin1('Photoshop 3.0\0'), irb));
export const jpegComment = (text) => jpegSegment(0xfe, utf8(text));

/** Extended XMP: returns { guid, segments[] }. Main packet must carry xmpNote:HasExtendedXMP=guid. */
export function jpegExtendedXmp(extPacket, chunkSize = 65000) {
  const guid = md5Hex(extPacket);
  const segments = [];
  for (let off = 0; off < extPacket.length; off += chunkSize) {
    const chunk = extPacket.subarray(off, off + chunkSize);
    segments.push(
      jpegSegment(
        0xe1,
        concat(latin1('http://ns.adobe.com/xmp/extension/\0'), latin1(guid), u32be(extPacket.length), u32be(off), chunk),
      ),
    );
  }
  return { guid, segments };
}

/** C2PA JUMBF in APP11 (ISO 19566-5 / JPEG XT box-in-segment), split across segments if needed. */
export function jpegApp11(jumbf, instance = 1) {
  const header = jumbf.subarray(0, 8); // LBox + TBox, repeated in every segment
  const body = jumbf.subarray(8);
  const perSeg = MAX_SEG_DATA - 2 - 2 - 4 - 8;
  const segs = [];
  for (let off = 0, seq = 1; off < body.length || seq === 1; off += perSeg, seq++) {
    segs.push(jpegSegment(0xeb, concat(latin1('JP'), u16be(instance), u32be(seq), header, body.subarray(off, off + perSeg))));
  }
  return segs;
}

/** List top-level segments up to SOS. */
export function jpegSegments(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  const segs = [];
  let p = 2;
  while (p < buf.length) {
    if (buf[p] !== 0xff) throw new Error(`bad marker at ${p}`);
    const marker = buf[p + 1];
    const len = (buf[p + 2] << 8) | buf[p + 3];
    segs.push({ marker, offset: p, length: len + 2 });
    if (marker === 0xda) break; // SOS: entropy-coded data follows
    p += len + 2;
  }
  return segs;
}

/** Insert segments right after SOI (+ APP0 JFIF if present). */
export function jpegInsert(base, newSegments) {
  const segs = jpegSegments(base);
  let at = 2;
  if (segs[0]?.marker === 0xe0) at = segs[0].offset + segs[0].length;
  return concat(base.subarray(0, at), ...newSegments, base.subarray(at));
}

// -------------------------------------------------------------------- PNG

export function pngChunk(type, data) {
  const td = concat(latin1(type), data);
  return concat(u32be(data.length), td, u32be(crc32(td) >>> 0));
}

export const pngText = (k, v) => pngChunk('tEXt', concat(latin1(k), new Uint8Array([0]), latin1(v)));
export const pngZtxt = (k, v) => pngChunk('zTXt', concat(latin1(k), new Uint8Array([0, 0]), deflateSync(Buffer.from(v, 'latin1'))));
export const pngItxt = (k, v, { compressed = false } = {}) =>
  pngChunk(
    'iTXt',
    concat(latin1(k), new Uint8Array([0, compressed ? 1 : 0, 0]), new Uint8Array([0]), new Uint8Array([0]), compressed ? deflateSync(Buffer.from(v, 'utf8')) : utf8(v)),
  );
export const pngExif = (tiff) => pngChunk('eXIf', tiff);
export const pngCabx = (jumbf) => pngChunk('caBX', jumbf);
export const pngTime = (y, mo, d, h, mi, s) => pngChunk('tIME', concat(u16be(y), new Uint8Array([mo, d, h, mi, s])));
export const pngGama = (g) => pngChunk('gAMA', u32be(g));
export const pngPhys = (ppm) => pngChunk('pHYs', concat(u32be(ppm), u32be(ppm), new Uint8Array([1])));

export function pngChunks(buf) {
  const chunks = [];
  let p = 8;
  while (p + 8 <= buf.length) {
    const len = ((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0;
    const type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    chunks.push({ type, offset: p, length: len + 12 });
    p += len + 12;
    if (type === 'IEND') break;
  }
  return chunks;
}

/** before: inserted just before the first IDAT; after: inserted just before IEND. */
export function pngInsert(base, { before = [], after = [] }) {
  const chunks = pngChunks(base);
  const idat = chunks.find((c) => c.type === 'IDAT');
  const iend = chunks.find((c) => c.type === 'IEND');
  return concat(base.subarray(0, idat.offset), ...before, base.subarray(idat.offset, iend.offset), ...after, base.subarray(iend.offset));
}

// ------------------------------------------------------------------- WebP

export function riffChunk(fourcc, data) {
  const pad = data.length & 1 ? new Uint8Array([0]) : new Uint8Array(0);
  return concat(latin1(fourcc), u32le(data.length), data, pad);
}

export function webpChunks(buf) {
  const chunks = [];
  let p = 12;
  while (p + 8 <= buf.length) {
    const fourcc = String.fromCharCode(...buf.subarray(p, p + 4));
    const size = (buf[p + 4] | (buf[p + 5] << 8) | (buf[p + 6] << 16) | (buf[p + 7] << 24)) >>> 0;
    chunks.push({ fourcc, data: buf.subarray(p + 8, p + 8 + size) });
    p += 8 + size + (size & 1);
  }
  return chunks;
}

function webpCanvas(chunks) {
  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  if (vp8x) {
    const d = vp8x.data;
    return { w: 1 + (d[4] | (d[5] << 8) | (d[6] << 16)), h: 1 + (d[7] | (d[8] << 8) | (d[9] << 16)), alpha: !!(d[0] & 0x10) };
  }
  const l = chunks.find((c) => c.fourcc === 'VP8L');
  if (l) {
    const d = l.data;
    const bits = (d[1] | (d[2] << 8) | (d[3] << 16) | (d[4] << 24)) >>> 0;
    return { w: (bits & 0x3fff) + 1, h: ((bits >>> 14) & 0x3fff) + 1, alpha: !!((bits >>> 28) & 1) };
  }
  const v = chunks.find((c) => c.fourcc === 'VP8 ');
  if (v) {
    const d = v.data;
    return { w: (d[6] | (d[7] << 8)) & 0x3fff, h: (d[8] | (d[9] << 8)) & 0x3fff, alpha: false };
  }
  throw new Error('no image chunk in WebP');
}

/**
 * Rebuild a WebP as extended (VP8X) format with the given metadata chunks.
 * Order per spec: VP8X, ICCP, ANIM, image (ALPH/VP8/VP8L/ANMF), EXIF, XMP, then unknown chunks (e.g. C2PA).
 */
export function webpWithMetadata(base, { exif, xmp, extra = [] }) {
  const chunks = webpChunks(base);
  const { w, h, alpha } = webpCanvas(chunks);
  const iccp = chunks.find((c) => c.fourcc === 'ICCP');
  const image = chunks.filter((c) => ['ALPH', 'VP8 ', 'VP8L', 'ANIM', 'ANMF'].includes(c.fourcc));

  let flags = 0;
  if (iccp) flags |= 0x20;
  if (alpha) flags |= 0x10;
  if (exif) flags |= 0x08;
  if (xmp) flags |= 0x04;
  const vp8x = new Uint8Array(10);
  vp8x[0] = flags;
  vp8x.set([(w - 1) & 0xff, ((w - 1) >> 8) & 0xff, ((w - 1) >> 16) & 0xff], 4);
  vp8x.set([(h - 1) & 0xff, ((h - 1) >> 8) & 0xff, ((h - 1) >> 16) & 0xff], 7);

  const body = concat(
    riffChunk('VP8X', vp8x),
    iccp ? riffChunk('ICCP', iccp.data) : new Uint8Array(0),
    ...image.map((c) => riffChunk(c.fourcc, c.data)),
    exif ? riffChunk('EXIF', exif) : new Uint8Array(0),
    xmp ? riffChunk('XMP ', xmp) : new Uint8Array(0),
    ...extra.map(([fourcc, data]) => riffChunk(fourcc, data)),
  );
  return concat(latin1('RIFF'), u32le(body.length + 4), latin1('WEBP'), body);
}

// ------------------------------------------------- HDR gain maps (MPF, ISO 21496-1)

export const HDR_NS = {
  hdrgm: 'http://ns.adobe.com/hdr-gain-map/1.0/',
  Container: 'http://ns.google.com/photos/1.0/container/',
  Item: 'http://ns.google.com/photos/1.0/container/item/',
};

const ISO_21496_ID = 'urn:iso:std:iso:ts:21496:-1\0';

/** APP2 ISO 21496-1 block. Primary images carry only the version; gain maps carry the full (here: approximate) metadata. */
export function jpegIso21496(full = false) {
  const version = concat(u16be(0), u16be(0)); // minimum_version, writer_version
  if (!full) return jpegSegment(0xe2, concat(latin1(ISO_21496_ID), version));
  const frac = (n, d) => concat(u32be(n >>> 0), u32be(d));
  const body = concat(
    version,
    new Uint8Array([0x00]), // flags: single channel, no common denominator
    frac(0, 1), // base_hdr_headroom
    frac(2, 1), // alternate_hdr_headroom (log2 4x)
    frac(0, 1), frac(2, 1), // gain_map_min, gain_map_max
    frac(1, 1), // gain_map_gamma
    frac(1, 64), frac(1, 64), // base_offset, alternate_offset
  );
  return jpegSegment(0xe2, concat(latin1(ISO_21496_ID), body));
}

/**
 * APP2 MPF index (CIPA DC-007), big-endian. entries: [{ attr, size, offset }].
 * Offsets are relative to the TIFF header ("MM") inside this segment; the primary uses 0.
 */
export function jpegMpf(entries) {
  const n = entries.length;
  const ifdOff = 8;
  const dataOff = ifdOff + 2 + 3 * 12 + 4;
  const tiff = new Uint8Array(dataOff + 16 * n);
  const dv = new DataView(tiff.buffer);
  tiff.set([0x4d, 0x4d, 0x00, 0x2a]);
  dv.setUint32(4, ifdOff);
  dv.setUint16(ifdOff, 3);
  const entry = (i, tag, type, count, value) => {
    const p = ifdOff + 2 + i * 12;
    dv.setUint16(p, tag);
    dv.setUint16(p + 2, type);
    dv.setUint32(p + 4, count);
    if (typeof value === 'string') tiff.set(latin1(value), p + 8);
    else dv.setUint32(p + 8, value);
  };
  entry(0, 0xb000, 7, 4, '0100'); // MPFVersion
  entry(1, 0xb001, 4, 1, n); // NumberOfImages
  entry(2, 0xb002, 7, 16 * n, dataOff); // MPEntry
  dv.setUint32(ifdOff + 2 + 3 * 12, 0);
  entries.forEach((e, i) => {
    const p = dataOff + i * 16;
    dv.setUint32(p, e.attr);
    dv.setUint32(p + 4, e.size);
    dv.setUint32(p + 8, e.offset);
  });
  return jpegSegment(0xe2, concat(latin1('MPF\0'), tiff));
}

/**
 * Assemble a multi-picture JPEG: primary (already carrying its other APP segments) + secondary JPEGs after EOI.
 * secondaries: [{ bytes, attr }]. Returns { bytes, layout } where layout lists each image's offset/length in the file.
 */
export function assembleMultiPicture(primaryWithoutMpf, secondaries) {
  const attrs = [0x00030000, ...secondaries.map((s) => s.attr)]; // 0x030000 = baseline MP primary image
  const placeholder = jpegMpf(attrs.map((attr) => ({ attr, size: 0, offset: 0 })));
  // Put MPF after the existing leading APP segments, just before the first coding segment.
  const segs = jpegSegments(primaryWithoutMpf);
  const firstCoding = segs.find((s) => !(s.marker >= 0xe0 && s.marker <= 0xef) && s.marker !== 0xfe);
  const at = firstCoding.offset;
  const build = (mpf) => concat(primaryWithoutMpf.subarray(0, at), mpf, primaryWithoutMpf.subarray(at));
  const primaryLen = build(placeholder).length;
  const tiffStart = at + 4 + 4; // marker(2) + length(2) + "MPF\0"(4)
  let cursor = primaryLen;
  const entries = [{ attr: attrs[0], size: primaryLen, offset: 0 }];
  const layout = [{ role: 'primary', offset: 0, length: primaryLen }];
  for (const s of secondaries) {
    entries.push({ attr: s.attr, size: s.bytes.length, offset: cursor - tiffStart });
    layout.push({ role: s.role, offset: cursor, length: s.bytes.length });
    cursor += s.bytes.length;
  }
  const primary = build(jpegMpf(entries));
  if (primary.length !== primaryLen) throw new Error('MPF size changed');
  return { bytes: concat(primary, ...secondaries.map((s) => s.bytes)), layout };
}
