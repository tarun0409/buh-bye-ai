// Minimal TIFF/EXIF reader (for the scan report) and writer (for the orientation-only EXIF we keep).
import { be16, be32, concat, encodeLatin1 } from './bytes.js';

export interface ExifSummary {
  orientation: number;
  make?: string;
  model?: string;
  software?: string;
  artist?: string;
  copyright?: string;
  description?: string;
  userComment?: string;
  serial?: string;
  lens?: string;
  dateTime?: string;
  gps?: { lat?: number; lon?: number };
  tagCount: number;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

interface Entry {
  tag: number;
  type: number;
  count: number;
  valueOffset: number; // absolute offset of the value bytes within the TIFF block
}

/** Parse a TIFF block (no "Exif\0\0" prefix). Never throws: returns what it could read. */
export function readExif(tiff: Uint8Array): ExifSummary {
  const out: ExifSummary = { orientation: 1, tagCount: 0 };
  if (tiff.length < 8) return out;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!le && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return out;
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ok = (p: number, n: number) => p >= 0 && p + n <= tiff.length;
  const r16 = (p: number) => (ok(p, 2) ? dv.getUint16(p, le) : 0);
  const r32 = (p: number) => (ok(p, 4) ? dv.getUint32(p, le) : 0);

  const readIfd = (off: number): Entry[] => {
    if (!ok(off, 2)) return [];
    const n = r16(off);
    if (n > 1000 || !ok(off + 2, n * 12)) return [];
    const entries: Entry[] = [];
    for (let i = 0; i < n; i++) {
      const p = off + 2 + i * 12;
      const type = r16(p + 2);
      const count = r32(p + 4);
      const size = (TYPE_SIZE[type] ?? 1) * count;
      entries.push({ tag: r16(p), type, count, valueOffset: size <= 4 ? p + 8 : r32(p + 8) });
    }
    out.tagCount += n;
    return entries;
  };
  const str = (e: Entry | undefined): string | undefined => {
    if (!e || !ok(e.valueOffset, e.count)) return undefined;
    let s = '';
    for (let i = 0; i < e.count; i++) {
      const c = tiff[e.valueOffset + i]!;
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim() || undefined;
  };
  const rational = (e: Entry, i: number) => {
    const p = e.valueOffset + i * 8;
    const d = r32(p + 4);
    return d ? r32(p) / d : 0;
  };
  const find = (es: Entry[], tag: number) => es.find((e) => e.tag === tag);

  const ifd0 = readIfd(r32(4));
  const orient = find(ifd0, 0x0112);
  if (orient) out.orientation = r16(orient.valueOffset) || 1;
  out.make = str(find(ifd0, 0x010f));
  out.model = str(find(ifd0, 0x0110));
  out.software = str(find(ifd0, 0x0131));
  out.artist = str(find(ifd0, 0x013b));
  out.copyright = str(find(ifd0, 0x8298));
  out.description = str(find(ifd0, 0x010e));
  out.dateTime = str(find(ifd0, 0x0132));

  const exifPtr = find(ifd0, 0x8769);
  if (exifPtr) {
    const exif = readIfd(r32(exifPtr.valueOffset));
    out.serial = str(find(exif, 0xa431));
    out.lens = str(find(exif, 0xa434));
    out.dateTime ??= str(find(exif, 0x9003));
    const uc = find(exif, 0x9286);
    if (uc && uc.count > 8 && ok(uc.valueOffset, uc.count)) {
      const body = tiff.subarray(uc.valueOffset + 8, uc.valueOffset + uc.count);
      const s = new TextDecoder('latin1').decode(body).replace(/\0+$/, '').trim();
      if (s) out.userComment = s;
    }
  }
  const gpsPtr = find(ifd0, 0x8825);
  if (gpsPtr) {
    const gps = readIfd(r32(gpsPtr.valueOffset));
    const dms = (e: Entry | undefined) => (e && e.type === 5 && e.count >= 3 && ok(e.valueOffset, 24) ? rational(e, 0) + rational(e, 1) / 60 + rational(e, 2) / 3600 : undefined);
    const lat = dms(find(gps, 2));
    const lon = dms(find(gps, 4));
    out.gps = {
      lat: lat === undefined ? undefined : str(find(gps, 1)) === 'S' ? -lat : lat,
      lon: lon === undefined ? undefined : str(find(gps, 3)) === 'W' ? -lon : lon,
    };
    if (out.gps.lat === undefined && out.gps.lon === undefined && gps.length === 0) delete out.gps;
  }
  return out;
}

/** A big-endian TIFF block holding only IFD0 Orientation. */
export function orientationOnlyTiff(orientation: number): Uint8Array {
  return concat([
    encodeLatin1('MM'),
    be16(42),
    be32(8),
    be16(1), // one entry
    be16(0x0112), be16(3), be32(1), be16(orientation), be16(0),
    be32(0), // no next IFD
  ]);
}
