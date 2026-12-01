import { useEffect, useRef, useState } from 'react';
import { isNative } from '../lib/native';
import { Icon } from './ui';

// In the iOS app, list only formats we can read: the photo picker then converts HEIC photos to JPEG as they are
// picked instead of handing over HEIC we can't clean yet (v1.1). Browsers still accept HEIC so we can say why it fails.
const ACCEPT = isNative ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.heif,.avif';

export function DropZone({ onFiles, compact }: { onFiles: (files: File[]) => void; compact: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  // Paste images from the clipboard anywhere on the page.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) onFiles(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onFiles]);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Choose photos"
      onClick={() => input.current?.click()}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          input.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
      className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed text-center transition-colors focus-visible:outline-2 focus-visible:outline-violet-500 ${
        over ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/40' : 'border-slate-300 bg-white hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600'
      } ${compact ? 'px-4 py-5' : 'px-6 py-16 sm:py-20'}`}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        className="sr-only"
        data-testid="file-input"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
      {!compact && (
        <div className="mb-4 rounded-full bg-slate-100 p-3 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <Icon.upload className="size-6" />
        </div>
      )}
      <p className={`${compact ? 'text-sm' : 'text-base'} text-slate-700 dark:text-slate-300`}>
        <span className="font-semibold text-violet-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">
          Choose photos
        </span>{' '}
        {isNative ? 'from your library or camera' : `or drop them here${compact ? '' : ' — you can also paste'}`}
      </p>
      {!compact && <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">JPEG, PNG and WebP. Nothing is uploaded: processing happens on this device.</p>}
    </div>
  );
}
