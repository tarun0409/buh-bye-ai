# Signal Remover — Specification

Working name. On-device tool that removes AI-provenance and other metadata
(C2PA Content Credentials, EXIF, IPTC, XMP, generator text chunks) from photos.

## Decisions (v1)

| Decision | Choice |
|---|---|
| Platform | PWA first (web, installable, offline); Capacitor iOS/Android shells in v1.5 |
| v1 formats | JPEG, PNG, WebP. HEIC/AVIF in v1.1 |
| v1 mode | **Full clean** (strip everything except rendering essentials). "AI & provenance only" selective mode in v1.1 |
| Processing | 100% on-device. No uploads, no accounts, no content analytics |
| HDR gain maps | **Keep HDR.** Gain-map JPEGs (Ultra HDR, ISO 21496-1) keep their HDR layer; only the metadata HDR needs survives (see per-format rules) |

## Scope

**Removes:** metadata carried in the file container.

**Does not remove** (must be stated in the UI):
- Invisible pixel watermarks (SynthID, Video Seal, Digimarc, TrustMark, …).
- C2PA *soft bindings* — a manifest may be recoverable via watermark/fingerprint lookup.
- Signals that pixel-based AI detectors use.

Positioning: privacy / metadata-cleaning tool. No "undetectable" claims.

## Per-format rules

| Format | Strip | Keep |
|---|---|---|
| JPEG | APP1 EXIF, APP1 XMP + Extended XMP, APP13 Photoshop IRB / IPTC-IIM, APP11 JUMBF (C2PA), COM, APP2 MPF, other unknown APPn | APP0 JFIF, APP2 ICC_PROFILE, APP14 Adobe, all non-APP coding segments (DQT, SOFn, DHT, SOS, DRI, …) |
| PNG | `tEXt`, `iTXt`, `zTXt`, `eXIf`, `caBX`, `tIME`, unknown ancillary chunks | `IHDR`, `PLTE`, `IDAT`, `IEND`, `tRNS`, `iCCP`, `sRGB`, `gAMA`, `cHRM`, `sBIT`, `pHYs`, `bKGD`, HDR colour chunks (`cICP`, `mDCv`, `cLLi`), APNG chunks (`acTL`,`fcTL`,`fdAT`) |
| WebP | `EXIF`, `XMP `, `C2PA`, unknown chunks; clear VP8X EXIF/XMP flags; fix RIFF size | `VP8X`, `ICCP`, `ANIM`, `ANMF`, `ALPH`, `VP8 `, `VP8L` |
| HEIC/AVIF (v1.1) | Exif item, XMP (`mime`) item, C2PA `uuid` box; rewrite `iinf`/`iloc`/`iref` | `colr`, image items, grid/derivation |

## Requirements

1. **Lossless** — container-level edits only; never re-encode. Decoded pixels must hash identical before/after (tested).
2. **Orientation preserved** — keep a minimal EXIF containing only `Orientation` when it is ≠ 1 (option to drop it instead).
3. **Scan report** before cleaning, grouped into:
   - AI & provenance: C2PA manifest (generator, signer, actions), XMP `DigitalSourceType` (`trainedAlgorithmicMedia`, `compositeWithTrainedAlgorithmicMedia`, …), `Software`/`CreatorTool` naming a generator, SD/ComfyUI prompt chunks
   - Location: GPS
   - Device: make, model, serial numbers, lens
   - Personal: artist/author, copyright, comments, captions
   - Declared watermarks: if a C2PA manifest declares one (e.g. `c2pa.watermarked.unbound`), or the generator is known to use one (Gemini/SynthID), say that a pixel watermark remains after cleaning
4. **Filename hygiene** — flag & offer to rename names like `DALL·E …`, `Gemini_Generated_Image_…`, `ComfyUI_…`.
5. **Batch** — multi-select / drag-drop; ZIP on web; Photos/Files on mobile.
6. **Verify** — re-scan output, show "0 metadata blocks remaining".
7. **Offline** — installable PWA, works without network.
8. **Robustness** — malformed/truncated input must fail safely with a clear message, never emit a corrupted file.

**HDR gain-map JPEGs (decided: keep HDR).** Detected when the primary image has an MPF index pointing at a secondary image *and* either XMP `hdrgm:Version` / a GContainer `Item:Semantic="GainMap"` entry, or an APP2 ISO 21496-1 block. Then, instead of the plain JPEG rule:

| Part | Action |
|---|---|
| Primary: APP2 MPF | Keep, with offsets/sizes recomputed after the primary shrinks |
| Primary: APP1 XMP | Replace with a **minimal packet** holding only `hdrgm:Version` and the `GContainer:Directory` (`Item:Semantic`, `Item:Mime`, `Item:Length`) |
| Primary: APP2 ISO 21496-1 | Keep |
| Primary: everything else | Same as the plain JPEG rule (EXIF, IPTC, C2PA, COM… stripped) |
| Gain-map image (after EOI) | Keep its pixels. Clean it with the same rules, keeping its XMP reduced to `hdrgm:*` and its ISO 21496-1 block. `Item:Length` in the primary's directory is updated to its new size |
| Other secondary images (MPF previews/thumbnails, unknown trailing data) | Strip; drop their MPF entries |

Pixel check: the primary *and* the gain map must decode identically before and after. Details: [docs/generator-metadata.md](docs/generator-metadata.md#ultra-hdr--gain-map-jpegs-android-also-iphone-hdr). iPhone HEIC gain maps are handled the same way in v1.1.

Non-goals (v1): video, watermark removal, cloud sync, accounts.

## Architecture

```
packages/core     Pure TS, zero runtime deps. Format detect, scan, strip. Runs in Web Worker / Node / WebView.
apps/web          React + Vite PWA. UI only; calls core in a Worker.
apps/web/ios      Capacitor iOS shell around apps/web (built in CI on macOS; see apps/web/ios/README.md).
fixtures          Test corpus: deterministic synthetic fixtures + locally collected real samples.
```

## Test strategy

- Every fixture has an `*.expected.json` describing what metadata it carries, what must be stripped and kept, and the SHA-256 of its decoded RGBA pixels.
- Core tests: after strip, an independent reader (ExifTool via `exiftool-vendored`) must report no stripped groups remaining, and the pixel hash must match.
- `c2patool` cross-check on real C2PA samples where available.
- Fuzzing with mutated fixtures (phase 3).

## Plan

| Phase | Deliverable | Est. |
|---|---|---|
| 0 Fixture corpus ✅ | Synthetic generator + expected manifests; real-sample collection guide | done in setup |
| 1 Core engine ✅ | JPEG/PNG/WebP scan + strip, orientation, HDR gain-map preservation, full test suite. Done 2026-11-30; HDR still unverified on real Ultra HDR photos | 2–2.5 wk |
| 2 Web PWA ✅ | Upload/drop/paste → report → clean → verify → download/ZIP/share, neutral rename, offline PWA with CSP. Done 2026-11-30; Android share-target deferred to v1.5 (Capacitor) | 1–1.5 wk |
| 3 Hardening | Fuzzing, large files, worker memory, a11y, disclaimers | 3–5 d |
| 4 v1.1 | HEIC/AVIF, selective "AI only" mode | 1.5 wk |
| 5 Mobile v1.5 | Capacitor iOS/Android, share sheet, save to Photos, store submission. Started 2026-12-01: iOS shell, share-sheet saving, unsigned .ipa built by GitHub Actions for sideloading; not yet run on a device. Next: Android, share-extension input, TestFlight | 1.5–2 wk |
| 6 Video v2 | MP4/MOV/WebM container stripping | 2–3 wk |
