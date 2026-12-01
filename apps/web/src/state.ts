import type { CleanOptions, ScanReport } from '@signal-remover/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { keptName, MIME, neutralName } from './lib/files';
import { cleaner, WorkerError } from './worker/client';

export type Status = 'scanning' | 'ready' | 'cleaning' | 'cleaned' | 'error';

export interface CleanedOutput {
  blob: Blob;
  url: string;
  after: ScanReport;
  removedBytes: number;
}

export interface Item {
  id: string;
  file: File;
  previewUrl: string;
  status: Status;
  report?: ScanReport;
  error?: { code: string; message: string };
  /** Save under a neutral name instead of the original. */
  rename: boolean;
  neutral?: string;
  result?: CleanedOutput;
}

export const outputName = (it: Item): string => {
  const format = it.report?.format ?? 'jpeg';
  return it.rename && it.neutral ? it.neutral : keptName(it.file.name, format);
};

const friendlyError = (e: unknown): { code: string; message: string } => {
  if (e instanceof WorkerError) {
    if (e.code === 'unsupported') return { code: e.code, message: e.message.includes('HEIC') || e.message.includes('AVIF') ? `${e.message}. Coming in the next version.` : 'Not a JPEG, PNG or WebP image.' };
    if (e.code === 'truncated') return { code: e.code, message: `This file looks incomplete or damaged, so it was left untouched. (${e.message})` };
    if (e.code === 'malformed') return { code: e.code, message: `This file isn't structured the way an image should be, so it was left untouched. (${e.message})` };
    return { code: e.code, message: e.message };
  }
  return { code: 'internal', message: e instanceof Error ? e.message : String(e) };
};

export function useCleaner() {
  const [items, setItems] = useState<Item[]>([]);
  const [options, setOptionsState] = useState<Required<CleanOptions>>({ keepOrientation: true, keepHdr: true });
  const optionsRef = useRef(options);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const patch = useCallback((id: string, p: Partial<Item> | ((it: Item) => Partial<Item>)) => {
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...(typeof p === 'function' ? p(it) : p) } : it)));
  }, []);

  const addFiles = useCallback(
    (files: File[]) => {
      const fresh: Item[] = files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
        status: 'scanning',
        rename: false,
      }));
      setItems((list) => [...list, ...fresh]);
      for (const it of fresh) {
        cleaner
          .scan(it.file)
          .then((report) => patch(it.id, { status: 'ready', report, rename: report.filenameSignal !== null, neutral: neutralName(report.format) }))
          .catch((e) => patch(it.id, { status: 'error', error: friendlyError(e) }));
      }
    },
    [patch],
  );

  const cleanOne = useCallback(
    async (id: string) => {
      const it = itemsRef.current.find((x) => x.id === id);
      if (!it || (it.status !== 'ready' && it.status !== 'cleaned')) return;
      patch(id, { status: 'cleaning' });
      try {
        const r = await cleaner.clean(it.file, optionsRef.current);
        const blob = new Blob([r.bytes], { type: MIME[r.after.format] });
        patch(id, (cur) => {
          if (cur.result) URL.revokeObjectURL(cur.result.url);
          return { status: 'cleaned', result: { blob, url: URL.createObjectURL(blob), after: r.after, removedBytes: r.removedBytes } };
        });
      } catch (e) {
        patch(id, { status: 'error', error: friendlyError(e) });
      }
    },
    [patch],
  );

  const cleanAll = useCallback(async () => {
    for (const it of itemsRef.current) if (it.status === 'ready') await cleanOne(it.id);
  }, [cleanOne]);

  const setOptions = useCallback((o: Required<CleanOptions>) => {
    optionsRef.current = o;
    setOptionsState(o);
    // Results made with the old options are stale.
    setItems((list) =>
      list.map((it) => {
        if (it.status !== 'cleaned') return it;
        if (it.result) URL.revokeObjectURL(it.result.url);
        return { ...it, status: 'ready', result: undefined };
      }),
    );
  }, []);

  const remove = useCallback((id: string) => {
    setItems((list) => {
      const it = list.find((x) => x.id === id);
      if (it) {
        URL.revokeObjectURL(it.previewUrl);
        if (it.result) URL.revokeObjectURL(it.result.url);
      }
      return list.filter((x) => x.id !== id);
    });
  }, []);

  const clear = useCallback(() => {
    for (const it of itemsRef.current) {
      URL.revokeObjectURL(it.previewUrl);
      if (it.result) URL.revokeObjectURL(it.result.url);
    }
    setItems([]);
  }, []);

  useEffect(() => clear, [clear]);

  return { items, options, setOptions, addFiles, cleanOne, cleanAll, remove, clear, setRename: (id: string, rename: boolean) => patch(id, { rename }) };
}
