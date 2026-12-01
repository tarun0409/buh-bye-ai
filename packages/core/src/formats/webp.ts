// WebP: RIFF chunk-level scan and clean. Image chunks are copied verbatim.
import { ascii, concat, encodeLatin1, le32, malformed, startsWith, truncated, u32le } from '../bytes.js';
import type { ReportBuilder } from '../report.js';
import { orientationOnlyTiff, readExif } from '../tiff.js';
import type { CleanOptions } from '../types.js';

const IMAGE = new Set(['VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF']);
const F_EXIF = 0x08;
const F_XMP = 0x04;

interface Chunk {
  fourcc: string;
  start: number;
  end: number; // incl. padding
  data: Uint8Array;
}

export function parseWebp(b: Uint8Array): { chunks: Chunk[]; riffEnd: number } {
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 12) !== 'WEBP') malformed('not a WebP');
  const riffEnd = 8 + u32le(b, 4);
  if (riffEnd > b.length) truncated(`RIFF size says ${riffEnd} bytes but file has ${b.length}`);
  const chunks: Chunk[] = [];
  let p = 12;
  while (p < riffEnd) {
    if (p + 8 > riffEnd) malformed(`partial chunk header at ${p}`);
    const fourcc = ascii(b, p, p + 4);
    const size = u32le(b, p + 4);
    const dataEnd = p + 8 + size;
    if (dataEnd > riffEnd) malformed(`chunk ${fourcc} at ${p} runs past RIFF end`);
    const end = Math.min(dataEnd + (size & 1), riffEnd);
    chunks.push({ fourcc, start: p, end, data: b.subarray(p + 8, dataEnd) });
    p = end;
  }
  if (!chunks.some((c) => IMAGE.has(c.fourcc))) malformed('WebP has no image data');
  return { chunks, riffEnd };
}

const tiffOf = (d: Uint8Array) => (startsWith(d, 'Exif\0\0') ? d.subarray(6) : d);

export function scanWebp(b: Uint8Array, rb: ReportBuilder): void {
  const { chunks, riffEnd } = parseWebp(b);
  for (const c of chunks) {
    const size = c.end - c.start;
    switch (c.fourcc) {
      case 'EXIF':
        rb.exif(tiffOf(c.data), 'WebP EXIF', size);
        break;
      case 'XMP ':
        rb.xmp(new TextDecoder().decode(c.data), 'WebP XMP', size);
        break;
      case 'C2PA':
        rb.c2pa(c.data, 'WebP C2PA', size);
        break;
      case 'VP8X':
      case 'ICCP':
        break;
      default:
        if (!IMAGE.has(c.fourcc)) rb.add('unknown', `WebP ${c.fourcc.trim()} chunk`, size, ['technical']);
    }
  }
  if (b.length > riffEnd) rb.add('trailer', 'Data after RIFF end', b.length - riffEnd, ['technical'], [`${b.length - riffEnd} bytes`]);
}

export function cleanWebp(b: Uint8Array, opts: Required<CleanOptions>): Uint8Array {
  const { chunks } = parseWebp(b);
  const exif = chunks.find((c) => c.fourcc === 'EXIF');
  const orientation = exif ? readExif(tiffOf(exif.data)).orientation : 1;
  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  const keepOrientation = !!vp8x && opts.keepOrientation && orientation >= 2 && orientation <= 8;

  const body: Uint8Array[] = [];
  for (const c of chunks) {
    if (c.fourcc === 'VP8X') {
      const d = new Uint8Array(c.data);
      d[0] = (d[0]! & ~(F_EXIF | F_XMP)) | (keepOrientation ? F_EXIF : 0);
      body.push(riffChunk('VP8X', d));
    } else if (c.fourcc === 'ICCP' || IMAGE.has(c.fourcc)) {
      body.push(b.subarray(c.start, c.end));
    }
  }
  if (keepOrientation) body.push(riffChunk('EXIF', orientationOnlyTiff(orientation)));
  const payload = concat(body);
  return concat([encodeLatin1('RIFF'), le32(payload.length + 4), encodeLatin1('WEBP'), payload]);
}

function riffChunk(fourcc: string, data: Uint8Array): Uint8Array {
  return concat([encodeLatin1(fourcc), le32(data.length), data, data.length & 1 ? new Uint8Array([0]) : new Uint8Array(0)]);
}
