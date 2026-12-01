import { useState } from 'react';
import { DropZone } from './components/DropZone';
import { FileCard } from './components/FileCard';
import { Button, Icon, Toggle } from './components/ui';
import { downloadBlob, zipFiles } from './lib/files';
import { isNative, shareNative } from './lib/native';
import { outputName, useCleaner } from './state';

export function App() {
  const c = useCleaner();
  const [zipping, setZipping] = useState(false);
  const ready = c.items.filter((i) => i.status === 'ready').length;
  const busy = c.items.some((i) => i.status === 'scanning' || i.status === 'cleaning');
  const cleaned = c.items.filter((i) => i.status === 'cleaned' && i.result);

  const downloadAll = async () => {
    if (isNative) {
      // Separate files, not a ZIP: the share sheet can then save them all straight to Photos.
      setZipping(true);
      try {
        await shareNative(cleaned.map((it) => ({ name: outputName(it), blob: it.result!.blob })));
      } catch {
        /* nothing useful to show; each card can still be shared on its own */
      } finally {
        setZipping(false);
      }
      return;
    }
    if (cleaned.length === 1) {
      const it = cleaned[0]!;
      downloadBlob(it.result!.blob, outputName(it));
      return;
    }
    setZipping(true);
    try {
      downloadBlob(await zipFiles(cleaned.map((it) => ({ name: outputName(it), blob: it.result!.blob }))), 'cleaned-images.zip');
    } finally {
      setZipping(false);
    }
  };

  return (
    // Safe-area padding keeps content clear of the notch, Dynamic Island and home indicator on iPhones
    // (the page uses viewport-fit=cover, so it draws edge to edge). It is 0 on desktop browsers.
    <div className="min-h-dvh bg-slate-50 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/80 pt-[env(safe-area-inset-top)] backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-8" />
            <div>
              <h1 className="text-base font-semibold leading-tight">Signal Remover</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">Strip AI labels, location and camera data from photos</p>
            </div>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200 sm:inline-flex dark:bg-emerald-950 dark:text-emerald-200 dark:ring-emerald-900">
            <Icon.shield className="size-3.5" /> Works offline · nothing uploaded
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
        <DropZone onFiles={c.addFiles} compact={c.items.length > 0} />

        {c.items.length > 0 && (
          <section className="flex flex-col gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200 sm:flex-row sm:items-center sm:justify-between dark:bg-slate-900 dark:ring-slate-800">
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
              <Toggle checked={c.options.keepOrientation} onChange={(v) => c.setOptions({ ...c.options, keepOrientation: v })} label="Keep rotation" hint="So photos stay upright" />
              <Toggle checked={c.options.keepHdr} onChange={(v) => c.setOptions({ ...c.options, keepHdr: v })} label="Keep HDR" hint="For HDR phone photos" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={c.clear} disabled={busy}>Clear</Button>
              {cleaned.length > 0 && (
                <Button onClick={downloadAll} disabled={zipping} data-testid="download-all">
                  {zipping ? <Icon.spinner className="size-4" /> : <Icon.download className="size-4" />}
                  {isNative
                    ? cleaned.length > 1
                      ? `Save all (${cleaned.length})`
                      : 'Save or share'
                    : cleaned.length > 1
                      ? `Download all (${cleaned.length}) as ZIP`
                      : 'Download'}
                </Button>
              )}
              <Button variant="primary" onClick={c.cleanAll} disabled={!ready} data-testid="clean-all">
                <Icon.shield className="size-4" /> {ready > 1 ? `Clean all ${ready}` : 'Remove metadata'}
              </Button>
            </div>
          </section>
        )}

        <div className="space-y-4">
          {c.items.map((it) => (
            <FileCard key={it.id} item={it} onClean={() => c.cleanOne(it.id)} onRemove={() => c.remove(it.id)} onRename={(v) => c.setRename(it.id, v)} />
          ))}
        </div>

        <section className="rounded-2xl p-4 text-sm text-slate-600 ring-1 ring-slate-200 dark:text-slate-400 dark:ring-slate-800">
          <h2 className="mb-2 font-semibold text-slate-900 dark:text-slate-100">What this does — and doesn't — remove</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li><span className="font-medium text-slate-800 dark:text-slate-200">Removes</span> file metadata: C2PA Content Credentials, EXIF (camera, serial number, GPS), IPTC, XMP, AI prompt and workflow text, embedded previews.</li>
            <li><span className="font-medium text-slate-800 dark:text-slate-200">Doesn't touch pixels.</span> The image is not re-compressed, so quality is identical.</li>
            <li><span className="font-medium text-slate-800 dark:text-slate-200">Can't remove</span> invisible watermarks hidden in the pixels (such as SynthID), visible logos, or anything a detector reads from the image itself. A C2PA manifest may also be recoverable from a cloud record.</li>
          </ul>
        </section>
      </main>
    </div>
  );
}
