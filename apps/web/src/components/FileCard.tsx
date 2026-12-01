import type { Finding } from '@signal-remover/core';
import { useState } from 'react';
import { canShareFiles, downloadBlob, formatBytes, MIME } from '../lib/files';
import { isNative, shareNative } from '../lib/native';
import { type Item, outputName } from '../state';
import { CategorySummary, FindingList } from './Findings';
import { Button, Icon, Notice, Toggle } from './ui';

/** Plain-language names for the technical blocks a clean file deliberately keeps. */
const keptLabels = (kept: Finding[]) =>
  [...new Set(kept.map((k) => (k.kind === 'exif' ? 'rotation flag' : k.kind === 'xmp' ? 'HDR settings' : k.container)))].join(', ');

interface Props {
  item: Item;
  onClean: () => void;
  onRemove: () => void;
  onRename: (v: boolean) => void;
}

export function FileCard({ item, onClean, onRemove, onRename }: Props) {
  const { file, report, result, status } = item;
  const [broken, setBroken] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const removable = report?.findings.filter((f) => !(f.categories.length === 1 && f.categories[0] === 'technical' && f.kind !== 'trailer' && f.kind !== 'unknown')) ?? [];
  const leftover = result?.after.findings.filter((f) => f.categories.some((c) => c !== 'technical')) ?? [];
  const kept = result?.after.findings ?? [];
  const name = outputName(item);

  const share = async () => {
    if (!result) return;
    const f = new File([result.blob], name, { type: MIME[result.after.format] });
    try {
      await navigator.share({ files: [f] });
    } catch {
      /* user cancelled */
    }
  };

  return (
    <article className="overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-800" data-testid="file-card" data-status={status}>
      <div className="flex gap-4 p-4">
        <div className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-slate-100 sm:size-24 dark:bg-slate-800">
          {broken ? (
            <Icon.image className="absolute inset-0 m-auto size-8 text-slate-400" />
          ) : (
            <img src={item.previewUrl} alt="" className="size-full object-cover" onError={() => setBroken(true)} />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100" title={file.name}>{file.name}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {formatBytes(file.size)}
                {report && ` · ${report.format.toUpperCase()}`}
                {report?.hdrGainMap && ' · HDR'}
              </p>
            </div>
            <Button variant="ghost" className="-mr-2 -mt-1 !p-1.5" onClick={onRemove} aria-label={`Remove ${file.name}`}>
              <Icon.x className="size-4" />
            </Button>
          </div>

          <div className="mt-2">
            {status === 'scanning' && (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Icon.spinner className="size-4" /> Reading metadata…</p>
            )}
            {status === 'error' && item.error && <Notice tone="error">{item.error.message}</Notice>}
            {report && status !== 'error' && (
              removable.length ? (
                <div className="space-y-1.5">
                  <p className="text-sm text-slate-700 dark:text-slate-300">
                    <span className="font-semibold">{removable.length}</span> metadata block{removable.length === 1 ? '' : 's'} found
                  </p>
                  <CategorySummary findings={removable} />
                </div>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-400">No metadata found{report.filenameSignal ? ' (but the filename gives it away)' : ''}.</p>
              )
            )}
          </div>
        </div>
      </div>

      {report && status !== 'error' && (
        <div className="space-y-3 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          {removable.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer select-none text-sm font-medium text-slate-700 marker:text-slate-400 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                What's in this file
              </summary>
              <div className="mt-1">
                <FindingList findings={removable} />
              </div>
            </details>
          )}

          {report.pixelWatermark && (
            <Notice tone="warn" icon={<Icon.warn className="size-4" />}>
              {report.pixelWatermark} Removing metadata does not remove it.
            </Notice>
          )}
          {report.hdrGainMap && <Notice icon={<Icon.check className="size-4" />}>HDR photo: the HDR layer is kept; only its technical settings stay attached.</Notice>}
          {report.orientation !== 1 && <Notice>This photo is stored rotated. Only the rotation flag is kept so it still displays upright.</Notice>}

          {report.filenameSignal ? (
            <Toggle checked={item.rename} onChange={onRename} label="Save with a neutral name" hint={`The current name "${report.filenameSignal}" reveals the tool that made it. New name: ${name}`} />
          ) : (
            <Toggle checked={item.rename} onChange={onRename} label="Save with a neutral name" hint={item.rename ? `New name: ${name}` : 'Keep the original file name'} />
          )}

          {status === 'cleaned' && result && (
            <div className="space-y-2">
              {leftover.length === 0 ? (
                <Notice tone="ok" icon={<Icon.shield className="size-4" />}>
                  <span className="font-medium">Verified clean.</span> Re-scanned the output: no metadata left
                  {kept.length > 0 && ` except what's needed to display it correctly (${keptLabels(kept)})`}. {formatBytes(result.removedBytes)} removed.
                </Notice>
              ) : (
                <Notice tone="error">Some metadata could not be removed: {leftover.map((f) => f.container).join(', ')}.</Notice>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {status !== 'cleaned' ? (
              <Button variant="primary" onClick={onClean} disabled={status !== 'ready'} data-testid="clean-one">
                {status === 'cleaning' ? <Icon.spinner className="size-4" /> : <Icon.shield className="size-4" />}
                {status === 'cleaning' ? 'Cleaning…' : 'Remove metadata'}
              </Button>
            ) : isNative ? (
              <Button variant="primary" onClick={() => result && shareNative([{ name, blob: result.blob }]).catch(() => setShareFailed(true))} data-testid="download-one">
                <Icon.share className="size-4" /> Save or share
              </Button>
            ) : (
              <>
                <Button variant="primary" onClick={() => result && downloadBlob(result.blob, name)} data-testid="download-one">
                  <Icon.download className="size-4" /> Download
                </Button>
                {result && canShareFiles([new File([result.blob], name, { type: MIME[result.after.format] })]) && (
                  <Button onClick={share}>
                    <Icon.share className="size-4" /> Share / Save to Photos
                  </Button>
                )}
              </>
            )}
          </div>
          {shareFailed && <Notice tone="error">Couldn't open the share sheet. Try again.</Notice>}
        </div>
      )}
    </article>
  );
}
