// PNG: chunk-level scan and clean. IDAT and other image chunks are copied verbatim.
import { ascii, be32, concat, crc32, encodeLatin1, malformed, startsWith, truncated, u32be, utf8 } from '../bytes.js';
import type { ReportBuilder } from '../report.js';
import { orientationOnlyTiff, readExif } from '../tiff.js';
import type { CleanOptions } from '../types.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Chunks needed to render the image correctly (incl. colour management, HDR, APNG). Everything else is metadata. */
const KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT', 'pHYs', 'bKGD', 'hIST', 'cICP', 'mDCv', 'cLLi', 'acTL', 'fcTL', 'fdAT']);

interface Chunk {
  type: string;
  start: number;
  end: number;
  data: Uint8Array;
  crcOk: boolean;
}

export function parsePng(b: Uint8Array): { chunks: Chunk[]; iendEnd: number } {
  if (!SIGNATURE.every((v, i) => b[i] === v)) malformed('not a PNG (bad signature)');
  const chunks: Chunk[] = [];
  let p = 8;
  for (;;) {
    if (p + 8 > b.length) truncated('PNG ends before IEND');
    const len = u32be(b, p);
    const type = ascii(b, p + 4, p + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) malformed(`invalid chunk type at ${p}`);
    if (len > 0x7fffffff) malformed(`chunk ${type} length too large`);
    const end = p + 12 + len;
    if (end > b.length) truncated(`chunk ${type} at ${p} runs past end of file`);
    const crcOk = crc32(b, p + 4, p + 8 + len) === u32be(b, p + 8 + len);
    if (!crcOk && (KEEP.has(type) || type[0] === type[0]!.toUpperCase())) malformed(`bad CRC in ${type} chunk`);
    chunks.push({ type, start: p, end, data: b.subarray(p + 8, p + 8 + len), crcOk });
    p = end;
    if (type === 'IEND') return { chunks, iendEnd: p };
  }
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

export async function scanPng(b: Uint8Array, rb: ReportBuilder): Promise<void> {
  const { chunks, iendEnd } = parsePng(b);
  for (const c of chunks) {
    if (KEEP.has(c.type)) continue;
    const size = c.end - c.start;
    if (!c.crcOk) rb.warnings.push(`${c.type} chunk has a bad CRC; it will be removed`);
    const nul = c.data.indexOf(0);
    const keyword = nul > 0 ? ascii(c.data, 0, nul) : '';
    switch (c.type) {
      case 'tEXt':
        rb.text(keyword, ascii(c.data, nul + 1), `PNG tEXt "${keyword}"`, size);
        break;
      case 'zTXt': {
        const text = await inflate(c.data.subarray(nul + 2));
        rb.text(keyword, text ? ascii(text) : '(compressed)', `PNG zTXt "${keyword}"`, size);
        break;
      }
      case 'iTXt': {
        const compressed = c.data[nul + 1] === 1;
        let q = nul + 3;
        q = c.data.indexOf(0, q) + 1; // language tag
        q = c.data.indexOf(0, q) + 1; // translated keyword
        const raw = c.data.subarray(q);
        const body = compressed ? await inflate(raw) : raw;
        const text = body ? utf8(body) : '(compressed)';
        if (keyword === 'XML:com.adobe.xmp') rb.xmp(text, 'PNG iTXt XMP', size);
        else rb.text(keyword, text, `PNG iTXt "${keyword}"`, size);
        break;
      }
      case 'eXIf':
        rb.exif(startsWith(c.data, 'Exif\0\0') ? c.data.subarray(6) : c.data, 'PNG eXIf', size);
        break;
      case 'caBX':
        rb.c2pa(c.data, 'PNG caBX C2PA', size);
        break;
      case 'tIME':
        rb.add('time', 'PNG tIME', size, ['personal'], ['Last-modified timestamp']);
        break;
      default:
        rb.add('unknown', `PNG ${c.type}`, size, ['technical']);
    }
  }
  if (b.length > iendEnd) rb.add('trailer', 'Data after IEND', b.length - iendEnd, ['technical'], [`${b.length - iendEnd} bytes`]);
}

export function cleanPng(b: Uint8Array, opts: Required<CleanOptions>): Uint8Array {
  const { chunks } = parsePng(b);
  const exif = chunks.find((c) => c.type === 'eXIf');
  const orientation = exif ? readExif(startsWith(exif.data, 'Exif\0\0') ? exif.data.subarray(6) : exif.data).orientation : 1;
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let inserted = !(opts.keepOrientation && orientation >= 2 && orientation <= 8);
  for (const c of chunks) {
    if (!inserted && (c.type === 'IDAT' || c.type === 'IEND')) {
      parts.push(pngChunk('eXIf', orientationOnlyTiff(orientation)));
      inserted = true;
    }
    if (KEEP.has(c.type)) parts.push(b.subarray(c.start, c.end));
  }
  return concat(parts);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const td = concat([encodeLatin1(type), data]);
  return concat([be32(data.length), td, be32(crc32(td))]);
}
