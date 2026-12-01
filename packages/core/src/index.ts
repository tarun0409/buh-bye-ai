import { MetadataError } from './bytes.js';
import { detectFormat } from './detect.js';
import { cleanJpeg, scanJpeg } from './formats/jpeg.js';
import { cleanPng, scanPng } from './formats/png.js';
import { cleanWebp, scanWebp } from './formats/webp.js';
import { ReportBuilder } from './report.js';
import type { CleanOptions, CleanResult, ScanReport } from './types.js';

export { MetadataError } from './bytes.js';
export { detectFormat, type ImageFormat } from './detect.js';
export type { C2paSummary, Category, CleanOptions, CleanResult, Finding, FindingKind, ScanReport } from './types.js';

const DEFAULTS: Required<CleanOptions> = { keepOrientation: true, keepHdr: true };

/** List the metadata in an image. Throws MetadataError for unsupported or malformed files. */
export async function scan(bytes: Uint8Array, filename?: string): Promise<ScanReport> {
  const format = detectFormat(bytes);
  const rb = new ReportBuilder(format);
  switch (format) {
    case 'jpeg':
      scanJpeg(bytes, rb);
      break;
    case 'png':
      await scanPng(bytes, rb);
      break;
    case 'webp':
      scanWebp(bytes, rb);
      break;
    default:
      throw new MetadataError('unsupported', format === 'unknown' ? 'Not a supported image file' : `${format.toUpperCase()} is not supported yet`);
  }
  return rb.build(filename);
}

/**
 * Remove metadata without re-encoding. Pixels are untouched.
 * Keeps only what rendering needs (colour profiles, and by default orientation and HDR gain maps).
 */
export async function clean(bytes: Uint8Array, options: CleanOptions = {}, filename?: string): Promise<CleanResult> {
  const opts = { ...DEFAULTS, ...options };
  const before = await scan(bytes, filename);
  const out =
    before.format === 'jpeg' ? cleanJpeg(bytes, opts) : before.format === 'png' ? cleanPng(bytes, opts) : cleanWebp(bytes, opts);
  const after = await scan(out);
  return { bytes: out, before, after, removedBytes: bytes.length - out.length };
}
