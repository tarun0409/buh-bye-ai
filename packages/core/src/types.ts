import type { ImageFormat } from './detect.js';

export type Category = 'ai-provenance' | 'location' | 'device' | 'personal' | 'technical';

export type FindingKind =
  | 'exif'
  | 'xmp'
  | 'xmp-extended'
  | 'iptc'
  | 'c2pa'
  | 'comment'
  | 'text'
  | 'time'
  | 'mpf-image'
  | 'trailer'
  | 'unknown';

/** One metadata block found in the file. */
export interface Finding {
  kind: FindingKind;
  /** Human label of where it lives, e.g. "APP1 EXIF", "PNG tEXt \"parameters\"". */
  container: string;
  bytes: number;
  categories: Category[];
  /** Short human-readable facts, e.g. "GPS 37.7749, -122.4194", "Software: …". */
  details: string[];
}

export interface C2paSummary {
  manifests: number;
  claimGenerators: string[];
  softwareAgents: string[];
  actions: string[];
  digitalSourceTypes: string[];
  /** The manifest declares a pixel watermark (e.g. c2pa.watermarked). */
  declaresWatermark: boolean;
}

export interface ScanReport {
  format: ImageFormat;
  findings: Finding[];
  /** De-duplicated AI / provenance signals across all findings. */
  aiSignals: string[];
  c2pa: C2paSummary | null;
  /** A pixel watermark is declared or known to be used; cleaning metadata does not remove it. */
  pixelWatermark: string | null;
  /** EXIF orientation (1 = normal). */
  orientation: number;
  /** HDR gain map detected (Ultra HDR / ISO 21496-1). */
  hdrGainMap: boolean;
  /** Generator-style filename, if a filename was given and matches. */
  filenameSignal: string | null;
  warnings: string[];
}

export interface CleanOptions {
  /** Keep a minimal EXIF holding only Orientation when it is not 1 (default true). */
  keepOrientation?: boolean;
  /** Keep HDR gain maps and the minimum metadata they need (default true). */
  keepHdr?: boolean;
}

export interface CleanResult {
  bytes: Uint8Array;
  /** Report of the input. */
  before: ScanReport;
  /** Report of the output (should have no findings except what options deliberately keep). */
  after: ScanReport;
  /** Bytes removed. */
  removedBytes: number;
}
