// Byte-level builders for metadata payloads: TIFF/EXIF, XMP, IPTC-IIM (Photoshop IRB), CBOR, C2PA JUMBF.
// Everything here is deterministic: no clocks, no randomness.
import { createHash } from 'node:crypto';

export const utf8 = (s) => new Uint8Array(Buffer.from(s, 'utf8'));
export const latin1 = (s) => new Uint8Array(Buffer.from(s, 'latin1'));
export const concat = (...parts) => new Uint8Array(Buffer.concat(parts.flat().map((p) => Buffer.from(p))));
export const u16be = (n) => new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
export const u32be = (n) => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
export const u32le = (n) => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
export const md5Hex = (b) => createHash('md5').update(b).digest('hex').toUpperCase();
export const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');

/** Deterministic filler text so large payloads compress poorly and look realistic-ish. */
export function filler(bytes, seed = 'synthetic') {
  let out = '';
  let i = 0;
  while (out.length < bytes) out += createHash('sha256').update(`${seed}:${i++}`).digest('hex');
  return out.slice(0, bytes);
}

// ---------------------------------------------------------------- TIFF / EXIF

export const T = { ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5, UNDEFINED: 7 };
const TYPE_SIZE = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

function encodeValue(type, value) {
  switch (type) {
    case T.ASCII: {
      const b = latin1(`${value}\0`);
      return { count: b.length, bytes: b };
    }
    case T.SHORT: {
      const v = [value].flat();
      const b = new Uint8Array(v.length * 2);
      v.forEach((n, i) => new DataView(b.buffer).setUint16(i * 2, n, true));
      return { count: v.length, bytes: b };
    }
    case T.LONG: {
      const v = [value].flat();
      const b = new Uint8Array(v.length * 4);
      v.forEach((n, i) => new DataView(b.buffer).setUint32(i * 4, n, true));
      return { count: v.length, bytes: b };
    }
    case T.RATIONAL: {
      const v = value; // array of [num, den]
      const b = new Uint8Array(v.length * 8);
      const dv = new DataView(b.buffer);
      v.forEach(([n, d], i) => {
        dv.setUint32(i * 8, n, true);
        dv.setUint32(i * 8 + 4, d, true);
      });
      return { count: v.length, bytes: b };
    }
    case T.UNDEFINED: {
      const b = value instanceof Uint8Array ? value : latin1(value);
      return { count: b.length, bytes: b };
    }
    default:
      throw new Error(`unsupported TIFF type ${type}`);
  }
}

function ifdSize(entries) {
  const dir = 2 + entries.length * 12 + 4;
  let data = 0;
  for (const e of entries) {
    const { bytes } = encodeValue(e.type, e.value);
    if (bytes.length > 4) data += bytes.length + (bytes.length & 1);
  }
  return dir + data;
}

function writeIfd(dv, offset, entries) {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  dv.setUint16(offset, sorted.length, true);
  let dataOff = offset + 2 + sorted.length * 12 + 4;
  sorted.forEach((e, i) => {
    const p = offset + 2 + i * 12;
    const { count, bytes } = encodeValue(e.type, e.value);
    dv.setUint16(p, e.tag, true);
    dv.setUint16(p + 2, e.type, true);
    dv.setUint32(p + 4, count, true);
    if (bytes.length <= 4) {
      bytes.forEach((v, k) => dv.setUint8(p + 8 + k, v));
    } else {
      dv.setUint32(p + 8, dataOff, true);
      bytes.forEach((v, k) => dv.setUint8(dataOff + k, v));
      dataOff += bytes.length + (bytes.length & 1);
    }
  });
  dv.setUint32(offset + 2 + sorted.length * 12, 0, true); // no next IFD
}

/**
 * Build a little-endian TIFF structure (the body of an EXIF block).
 * @param {{ifd0: object[], exif?: object[], gps?: object[]}} ifds entries are {tag, type, value}
 */
export function buildTiff({ ifd0, exif = [], gps = [] }) {
  const ifd0Entries = [...ifd0];
  if (exif.length) ifd0Entries.push({ tag: 0x8769, type: T.LONG, value: 0 });
  if (gps.length) ifd0Entries.push({ tag: 0x8825, type: T.LONG, value: 0 });

  const off0 = 8;
  const offExif = off0 + ifdSize(ifd0Entries);
  const offGps = offExif + (exif.length ? ifdSize(exif) : 0);
  const total = offGps + (gps.length ? ifdSize(gps) : 0);

  for (const e of ifd0Entries) {
    if (e.tag === 0x8769) e.value = offExif;
    if (e.tag === 0x8825) e.value = offGps;
  }

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 0x2a, 0x00]); // "II*\0"
  dv.setUint32(4, off0, true);
  writeIfd(dv, off0, ifd0Entries);
  if (exif.length) writeIfd(dv, offExif, exif);
  if (gps.length) writeIfd(dv, offGps, gps);
  return out;
}

/** Degrees as three EXIF rationals (deg, min, sec*100/100). */
export const dms = (deg) => {
  const d = Math.floor(deg);
  const mFloat = (deg - d) * 60;
  const m = Math.floor(mFloat);
  const s = Math.round((mFloat - m) * 60 * 100);
  return [[d, 1], [m, 1], [s, 100]];
};

// --------------------------------------------------------------------- XMP

export const DST = 'http://cv.iptc.org/newscodes/digitalsourcetype/';

/** Build an XMP packet. `props` is a flat object of rdf:Description attributes plus optional element XML. */
export function xmpPacket({ attrs = {}, elements = '', ns = {} } = {}) {
  const nsXml = Object.entries(ns).map(([p, uri]) => `\n    xmlns:${p}="${uri}"`).join('');
  const attrXml = Object.entries(attrs)
    .map(([k, v]) => `\n    ${k}="${String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`)
    .join('');
  return utf8(
    `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Synthetic Fixture Generator">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:xmpNote="http://ns.adobe.com/xmp/note/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
    xmlns:plus="http://ns.useplus.org/ldf/xmp/1.0/"${nsXml}${attrXml}>${elements}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`,
  );
}

export const rdfAlt = (tag, text) =>
  `\n   <${tag}><rdf:Alt><rdf:li xml:lang="x-default">${text}</rdf:li></rdf:Alt></${tag}>`;
export const rdfSeq = (tag, items) =>
  `\n   <${tag}><rdf:Seq>${items.map((i) => `<rdf:li>${i}</rdf:li>`).join('')}</rdf:Seq></${tag}>`;
export const rdfBag = (tag, items) =>
  `\n   <${tag}><rdf:Bag>${items.map((i) => `<rdf:li>${i}</rdf:li>`).join('')}</rdf:Bag></${tag}>`;

// -------------------------------------------------------- IPTC-IIM in IRB

/** records: array of [record, dataset, string] */
export function iptcIim(records) {
  const parts = [];
  for (const [rec, ds, val] of records) {
    const data = typeof val === 'string' ? utf8(val) : val;
    parts.push(new Uint8Array([0x1c, rec, ds]), u16be(data.length), data);
  }
  return concat(parts);
}

/** Wrap an IIM block in a Photoshop "8BIM" image resource 0x0404. */
export function photoshopIrb(iim) {
  const pad = iim.length & 1 ? new Uint8Array([0]) : new Uint8Array(0);
  return concat(latin1('8BIM'), u16be(0x0404), new Uint8Array([0, 0]), u32be(iim.length), iim, pad);
}

// -------------------------------------------------------------------- CBOR

export const cborTag = (tag, value) => ({ __cborTag: tag, value });

function cborHead(major, n) {
  if (n < 24) return new Uint8Array([(major << 5) | n]);
  if (n < 0x100) return new Uint8Array([(major << 5) | 24, n]);
  if (n < 0x10000) return concat(new Uint8Array([(major << 5) | 25]), u16be(n));
  return concat(new Uint8Array([(major << 5) | 26]), u32be(n));
}

export function cbor(v) {
  if (v === null) return new Uint8Array([0xf6]);
  if (v === true) return new Uint8Array([0xf5]);
  if (v === false) return new Uint8Array([0xf4]);
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new Error('floats not supported');
    return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  }
  if (typeof v === 'string') {
    const b = utf8(v);
    return concat(cborHead(3, b.length), b);
  }
  if (v instanceof Uint8Array) return concat(cborHead(2, v.length), v);
  if (Array.isArray(v)) return concat(cborHead(4, v.length), ...v.map(cbor));
  if (v && typeof v === 'object' && '__cborTag' in v) return concat(cborHead(6, v.__cborTag), cbor(v.value));
  const entries = Object.entries(v);
  return concat(cborHead(5, entries.length), ...entries.flatMap(([k, val]) => [cbor(k), cbor(val)]));
}

// ---------------------------------------------------------- JUMBF / C2PA

const jumbfUuid = (fourcc) => concat(latin1(fourcc), new Uint8Array([0x00, 0x11, 0x00, 0x10, 0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71]));

export const box = (type, payload) => concat(u32be(8 + payload.length), latin1(type), payload);
const jumd = (fourcc, label) => box('jumd', concat(jumbfUuid(fourcc), new Uint8Array([0x03]), utf8(label), new Uint8Array([0])));
const superbox = (fourcc, label, children) => box('jumb', concat(jumd(fourcc, label), ...children));

/**
 * Build a structurally valid (but UNSIGNED / NOT CRYPTOGRAPHICALLY VALID) C2PA manifest store.
 * Good for parser and stripper tests; c2patool will report it as invalid, which is expected.
 */
export function c2paManifestStore({
  generator = 'Synthetic Image Generator/1.0',
  digitalSourceType = `${DST}trainedAlgorithmicMedia`,
  manifestId = 'urn:c2pa:00000000-0000-4000-8000-000000000001',
  paddingBytes = 0,
} = {}) {
  const actions = {
    actions: [
      {
        action: 'c2pa.created',
        digitalSourceType,
        softwareAgent: { name: generator },
      },
    ],
  };
  const creativeWork = {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    author: [{ '@type': 'Organization', name: 'Synthetic Fixture Org' }],
    ...(paddingBytes ? { 'x-fixture-padding': filler(paddingBytes, manifestId) } : {}),
  };
  const zeroHash = new Uint8Array(32);
  const claim = {
    instanceID: 'xmp:iid:00000000-0000-4000-8000-000000000002',
    claim_generator_info: { name: generator },
    signature: 'self#jumbf=/c2pa/' + manifestId + '/c2pa.signature',
    created_assertions: [
      { url: 'self#jumbf=c2pa.assertions/c2pa.actions.v2', hash: zeroHash },
      { url: 'self#jumbf=c2pa.assertions/stds.schema-org.CreativeWork', hash: zeroHash },
    ],
    alg: 'sha256',
  };
  // COSE_Sign1 shape (tag 18) with an all-zero signature.
  const cose = cborTag(18, [new Uint8Array(0), {}, null, new Uint8Array(64)]);

  return superbox('c2pa', 'c2pa', [
    superbox('c2ma', manifestId, [
      superbox('c2as', 'c2pa.assertions', [
        superbox('cbor', 'c2pa.actions.v2', [box('cbor', cbor(actions))]),
        superbox('json', 'stds.schema-org.CreativeWork', [box('json', utf8(JSON.stringify(creativeWork)))]),
      ]),
      superbox('c2cl', 'c2pa.claim.v2', [box('cbor', cbor(claim))]),
      superbox('c2cs', 'c2pa.signature', [box('cbor', cbor(cose))]),
    ]),
  ]);
}
