import { zipSync } from 'fflate';

export const MIME: Record<string, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const EXT: Record<string, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Neutral replacement name, e.g. "image-k3f9x2.jpg". */
export function neutralName(format: string): string {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 6);
  return `image-${id}.${EXT[format] ?? 'img'}`;
}

/** Keep the user's name, but make sure the extension matches the real format. */
export function keptName(original: string, format: string): string {
  const base = original.replace(/\.[^.]+$/, '');
  return `${base}.${EXT[format] ?? 'img'}`;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Unique names inside one ZIP or share batch. */
export function dedupe(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const k = n.toLowerCase();
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    return c === 0 ? n : n.replace(/(\.[^.]+)?$/, ` (${c})$1`);
  });
}

export async function zipFiles(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const names = dedupe(files.map((f) => f.name));
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (let i = 0; i < files.length; i++) entries[names[i]!] = [new Uint8Array(await files[i]!.blob.arrayBuffer()), { level: 0 }]; // images are already compressed
  // Fixed timestamp so the archive carries no time information. ZIP stores local time, so use local midnight:
  // a UTC date would be shifted by the user's offset and reveal their timezone.
  const zipped = zipSync(entries, { mtime: new Date(1980, 0, 1, 0, 0, 0) });
  return new Blob([zipped as BlobPart], { type: 'application/zip' });
}

export function canShareFiles(files: File[]): boolean {
  return typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files });
}
