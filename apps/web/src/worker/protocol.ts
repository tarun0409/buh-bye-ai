import type { CleanOptions, ScanReport } from '@signal-remover/core';

export type Request =
  | { id: number; type: 'scan'; bytes: ArrayBuffer; filename: string }
  | { id: number; type: 'clean'; bytes: ArrayBuffer; filename: string; options: CleanOptions };

export interface CleanPayload {
  bytes: ArrayBuffer;
  before: ScanReport;
  after: ScanReport;
  removedBytes: number;
}

export type Response =
  | { id: number; ok: true; type: 'scan'; report: ScanReport }
  | { id: number; ok: true; type: 'clean'; result: CleanPayload }
  | { id: number; ok: false; error: { code: string; message: string } };
