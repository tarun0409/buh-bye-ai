# @signal-remover/core

Pure TypeScript, zero runtime dependencies, browser-safe (`Uint8Array`, `DataView`, `DecompressionStream`). Runs in a Web Worker, Node 20+ or a WebView.

```ts
import { scan, clean, MetadataError } from '@signal-remover/core';

const report = await scan(bytes, file.name);
// report.findings      blocks found, each with categories (ai-provenance / location / device / personal / technical) and details
// report.c2pa          signer, software agent, actions, DigitalSourceType, declared watermark
// report.pixelWatermark  non-null when a pixel watermark remains after cleaning (C2PA-declared or SynthID)
// report.filenameSignal  generator-style filename, if any
// report.hdrGainMap, report.orientation, report.warnings

const { bytes: cleaned, after, removedBytes } = await clean(bytes, { keepOrientation: true, keepHdr: true });
// after.findings contains only 'technical' items that were deliberately kept (orientation EXIF, HDR XMP)
```

`scan` and `clean` throw `MetadataError` (`code`: `unsupported` | `malformed` | `truncated`) and never return a partial file.

## What `clean` guarantees (tested on every fixture)

- **Lossless:** image data is copied byte for byte; decoded pixels hash the same.
- **Complete:** ExifTool finds none of the stripped metadata in the output.
- **Keeps rendering data:** ICC/colour chunks, JFIF, APP14 Adobe, orientation (as a one-tag EXIF), HDR gain maps.
- **Idempotent:** cleaning a cleaned file returns identical bytes; files with nothing to remove come back unchanged.

| Format | Removed |
|---|---|
| JPEG | EXIF, XMP, Extended XMP, IPTC/Photoshop IRB, C2PA (APP11), COM, JFXX thumbnails, other APPn, MPF previews, data after EOI |
| PNG | `tEXt`/`zTXt`/`iTXt` (incl. XMP), `eXIf`, `caBX` (C2PA), `tIME`, unknown ancillary chunks, data after IEND |
| WebP | `EXIF`, `XMP `, `C2PA`, unknown chunks (VP8X flags and RIFF size fixed), data after RIFF end |

HDR gain-map JPEGs keep the gain map, a rebuilt MPF index, the ISO 21496-1 blocks and a minimal XMP (`hdrgm:Version` + GContainer directory on the primary, `hdrgm:*` on the gain map). Rules: [SPEC.md](../../SPEC.md).

## Tests

`npm test` runs every fixture in `fixtures/synthetic` and any local samples in `fixtures/real` through scan + clean, then checks the output with ExifTool and sharp (dev dependencies only).
