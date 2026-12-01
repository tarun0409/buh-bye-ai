import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { dedupe } from './files';

/** True inside the Capacitor iOS/Android app, false in a browser (including an installed PWA). */
export const isNative = Capacitor.isNativePlatform();

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error ?? new Error('Could not read the cleaned file'));
    r.readAsDataURL(blob);
  });
}

/**
 * Hands cleaned files to the system share sheet, which offers "Save Image" (Photos), "Save to Files" and other apps.
 * The files are written to a private temporary folder first (the share sheet needs file URLs) and deleted afterwards.
 * Resolves false if the user closed the sheet without choosing anything.
 */
export async function shareNative(files: { name: string; blob: Blob }[]): Promise<boolean> {
  const dir = `share-${crypto.randomUUID()}`;
  try {
    const uris: string[] = [];
    const names = dedupe(files.map((f) => f.name));
    for (let i = 0; i < files.length; i++) {
      const path = `${dir}/${names[i]!}`;
      const { uri } = await Filesystem.writeFile({ directory: Directory.Cache, path, data: await toBase64(files[i]!.blob), recursive: true });
      uris.push(uri);
    }
    await Share.share({ files: uris });
    return true;
  } catch (e) {
    // The plugin rejects with "Share canceled" when the sheet is dismissed.
    if (/cancel/i.test(String((e as Error)?.message ?? e))) return false;
    throw e;
  } finally {
    await Filesystem.rmdir({ directory: Directory.Cache, path: dir, recursive: true }).catch(() => undefined);
  }
}
