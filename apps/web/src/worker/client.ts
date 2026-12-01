import type { CleanOptions, ScanReport } from '@signal-remover/core';
import type { CleanPayload, Request, Response } from './protocol';

export class WorkerError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Pending = { resolve: (r: Response) => void };
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** Runs the core library off the main thread. One worker, requests queued in order. */
class CleanerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./cleaner.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<Response>) => {
        this.pending.get(e.data.id)?.resolve(e.data);
        this.pending.delete(e.data.id);
      };
      this.worker.onerror = (e) => {
        for (const p of this.pending.values()) p.resolve({ id: 0, ok: false, error: { code: 'internal', message: e.message || 'Worker crashed' } });
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private send(req: WithoutId<Request>, transfer: Transferable[]): Promise<Response> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, { resolve });
      this.w.postMessage({ ...req, id }, transfer);
    });
  }

  async scan(file: File): Promise<ScanReport> {
    const bytes = await file.arrayBuffer();
    const r = await this.send({ type: 'scan', bytes, filename: file.name }, [bytes]);
    if (!r.ok) throw new WorkerError(r.error.code, r.error.message);
    if (r.type !== 'scan') throw new WorkerError('internal', 'unexpected reply');
    return r.report;
  }

  async clean(file: File, options: CleanOptions): Promise<CleanPayload> {
    const bytes = await file.arrayBuffer();
    const r = await this.send({ type: 'clean', bytes, filename: file.name, options }, [bytes]);
    if (!r.ok) throw new WorkerError(r.error.code, r.error.message);
    if (r.type !== 'clean') throw new WorkerError('internal', 'unexpected reply');
    return r.result;
  }
}

export const cleaner = new CleanerClient();
