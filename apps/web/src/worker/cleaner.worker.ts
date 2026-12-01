/// <reference lib="webworker" />
import { clean, MetadataError, scan } from '@signal-remover/core';
import type { Request, Response } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = async (e: MessageEvent<Request>) => {
  const req = e.data;
  const reply = (r: Response, transfer: Transferable[] = []) => self.postMessage(r, transfer);
  try {
    const bytes = new Uint8Array(req.bytes);
    if (req.type === 'scan') {
      reply({ id: req.id, ok: true, type: 'scan', report: await scan(bytes, req.filename) });
    } else {
      const r = await clean(bytes, req.options, req.filename);
      // Copy into a standalone buffer so it can be transferred without copying again.
      const out = r.bytes.slice().buffer;
      reply({ id: req.id, ok: true, type: 'clean', result: { bytes: out, before: r.before, after: r.after, removedBytes: r.removedBytes } }, [out]);
    }
  } catch (err) {
    const code = err instanceof MetadataError ? err.code : 'internal';
    const message = err instanceof Error ? err.message : String(err);
    reply({ id: req.id, ok: false, error: { code, message } });
  }
};
