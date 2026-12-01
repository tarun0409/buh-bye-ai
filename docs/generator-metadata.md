# What AI generators and devices write into image files

Reference for the scanner's detection rules and the fixture corpus. Last updated 2026-11-30.

**Confidence**
- ✅ **Verified**: inspected in a real file in `fixtures/real/`.
- 📄 **Documented**: vendor documentation or spec.
- ⚠️ **Reported**: third-party blogs or community tools; sources disagree or may be stale. Verify with a real file before relying on it.

## Summary

| Source | Container | Where | Key fields | Confidence |
|---|---|---|---|---|
| ChatGPT (gpt-image) | C2PA 2.2 | PNG `caBX` right after `IHDR`; nothing else | claim generator `OpenAI Media Service API` (c2pa-rs 0.79.2); actions `c2pa.created`, `c2pa.converted`, **`c2pa.watermarked.unbound`**; softwareAgent `ChatGPT` / `gpt-image`; DST `trainedAlgorithmicMedia`; per-action timestamps; `c2pa.icon` assertion | ✅ |
| Gemini | C2PA | PNG `caBX` right after `IHDR`; nothing else. RGBA output | claim generator `Google C2PA Core Generator Library`; action `c2pa.created`, description "Created by Google Generative AI."; DST `trainedAlgorithmicMedia`; **2-manifest chain** (`c2pa.ingredient.v3`, parent `image/jpeg`); embedded `validationResults`. Visible sparkle watermark bottom-right (pixels) | ✅ |
| Adobe Firefly / Photoshop Generative Fill | C2PA (+ XMP) | JPEG APP11, PNG; XMP `dcterms:provenance` | actions `c2pa.created` / `c2pa.edited`, softwareAgent `Adobe Firefly` | 📄 / ⚠️ field layout |
| Microsoft Designer / Copilot / Bing Image Creator / Paint | C2PA | | Signed by Microsoft; signer details unconfirmed | 📄 |
| FLUX (BFL hosted API) | C2PA | | Model name/version, creation time. Self-hosted FLUX writes nothing | 📄 |
| Midjourney | XMP / IPTC / EXIF, **no C2PA** (early 2026) | | Description = prompt + params + Job ID; `DigitalImageGUID` = job UUID; Author = username; DST possibly `trainedAlgorithmicMedia` | ⚠️ (conflicting) |
| Meta AI | XMP | | `Iptc4xmpExt:DigitalSourceType`; C2PA announced, not confirmed. Visible "Imagined with AI" mark when shared | ⚠️ |
| Google Photos (Magic Editor / Eraser / Zoom Enhance) | IPTC / XMP | | Credit + DigitalSourceType | 📄 |
| Samsung Galaxy AI edits (S25+) | C2PA | | Device, AI tool, edit time. Unedited photos have none. Visible "AI-generated content" corner mark | 📄 / ⚠️ |
| Apple Image Playground / Clean Up | EXIF/IPTC Credit | | "Made with Image Playground" / "Modified with Clean Up"; no C2PA found | ⚠️ |
| Grok (xAI) | XMP? | | Custom XMP with prompt data reported; visible corner logo | ⚠️ (unverified) |
| Ideogram, Leonardo | — | | No reliable information | — |

## Local Stable Diffusion family (PNG text chunks)

All ⚠️ (community parsers), but consistent across tools:

| Tool | Chunk keywords |
|---|---|
| A1111 / Forge / SD.Next | `parameters` (plain text) |
| ComfyUI | `prompt`, `workflow` (JSON) |
| InvokeAI 3+ | `invokeai_metadata`, `invokeai_workflow`, `invokeai_graph`; 2.x: `sd-metadata`, `Dream` |
| Fooocus | `parameters` (JSON) + `fooocus_scheme`; JPEG output: JSON in COM segment |
| NovelAI | `Title`, `Description`, `Software`, `Source`, `Comment` (JSON); WebP export: JSON in EXIF `UserComment`. Also hides data in alpha-channel LSBs (pixels, out of scope) |
| SwarmUI, Easy Diffusion, Draw Things | JSON in text chunk or XMP (key names not confirmed) |

**Design consequence:** a full clean removes **every** `tEXt`/`iTXt`/`zTXt` chunk, so detection by keyword only matters for the scan report, not for removal.

## Ultra HDR / gain-map JPEGs (Android, also iPhone HDR)

📄 Android Ultra HDR v1.1:

```
Primary JPEG (SDR)
  APP1 XMP   GContainer directory (http://ns.google.com/photos/1.0/container/)
  APP2 ISO 21496-1 gain-map metadata (binary)
  APP2 ICC
  APP2 MPF   offsets to the secondary image
  ...scan... EOI
Gain-map JPEG (appended after EOI)
  APP1 XMP   hdrgm:* (http://ns.adobe.com/hdr-gain-map/1.0/) GainMapMin/Max, Gamma, Offsets, HDRCapacity
  ...scan... EOI
```

A plain "strip MPF + everything after EOI" rule would turn every HDR photo into SDR, so these files get special handling (decision below).

## Implications for the product

1. **C2PA is now the main signal from big generators**, and in PNG it sits in `caBX`. Both verified samples carry *only* C2PA, so removing `caBX` gives a fully clean file.
2. **Declared watermarks.** ChatGPT declares `c2pa.watermarked.unbound`, and Gemini uses SynthID. The scan report should show "This image also carries an invisible watermark in its pixels that metadata cleaning cannot remove." Read this from the manifest before deleting it.
3. **Visible watermarks** (Gemini sparkle, Samsung corner label, Grok logo, Meta "Imagined with AI") are pixels. Out of scope: say so, don't offer to remove them.
4. **Unsigned XMP/IPTC is the main signal elsewhere** (Midjourney, Meta, Google Photos, Apple). It's already covered by stripping XMP/IPTC/EXIF.
5. **Filenames.** Gemini uses `Gemini_Generated_Image_<id>.png`. ChatGPT downloads now use a generated *title* (no tool name), so there's no filename signal.

## Decision: HDR gain maps — keep HDR

Decided 2026-11-30: gain-map JPEGs keep their HDR layer. Only the container directory, `hdrgm:*` and ISO 21496-1 metadata survive; everything else is stripped as usual. Exact rules: [SPEC.md](../SPEC.md). Real Ultra HDR samples (Pixel / recent Samsung) are needed to test this; a synthetic fixture can cover the structure in the meantime.

## Sources

- [Ultra HDR Image Format v1.1 (Android)](https://developer.android.com/media/platform/hdr-image-format)
- [OpenAI: provenance signals](https://help.openai.com/en/articles/8912793) · [BFL: C2PA in FLUX](https://help.bfl.ai/articles/3705384267-c2pa-in-flux-generated-images)
- [Microsoft Designer Content Credentials](https://create.microsoft.com/en-us/learn/articles/designer-content-credentials) · [IPTC: Microsoft signalling with IPTC and C2PA](https://iptc.org/news/microsoft-announces-signalling-of-generative-ai-content-using-iptc-and-c2pa-metadata/)
- [Adobe Content Credentials overview](https://helpx.adobe.com/in/creative-cloud/apps/adobe-content-authenticity/content-credentials/overview.html) · [Adobe community: generative AI and metadata](https://community.adobe.com/t5/photoshop-ecosystem-discussions/generative-ai-and-metadata/m-p/14680990/highlight/true)
- [Google Photos AI info (Android Authority)](https://www.androidauthority.com/google-photos-ai-info-section-3493930/) · [9to5Google](https://9to5google.com/2024/10/24/google-photos-ai-edit-info/) · [IPTC photo metadata user guide](https://www.iptc.org/std/photometadata/documentation/userguide/)
- [Samsung S25 C2PA (PetaPixel)](https://petapixel.com/2025/02/13/samsungs-image-authenticity-approach-is-backward-and-its-ais-fault/) · [CO/AI](https://getcoai.com/news/galaxy-s25-becomes-first-android-device-to-track-photo-edits-made-by-ai/)
- [Apple Image Playground labelling (PetaPixel)](https://petapixel.com/2024/06/18/image-playground-heres-how-apple-will-mark-its-ai-generated-images) · [9to5Mac](https://9to5mac.com/2024/06/14/apple-image-playground-ai-metadata/)
- [Midjourney metadata (numonic.ai)](https://www.numonic.ai/blog/midjourney-metadata-what-survives) · [Which generators embed C2PA (viovenia)](https://www.viovenia.com/en/blog/detect-ai-images-c2pa-metadata) · [fast.io detection guide](https://fast.io/resources/ai-generated-image-metadata-detection-tools/)
- [Meta labelling (arXiv 2505.22845)](https://arxiv.org/html/2505.22845v1)
- SD-family keys: [sd-webui-forge-model-manager #429](https://github.com/therestlesscat/sd-webui-forge-model-manager/issues/429) · [@enslo/sd-metadata](https://www.npmjs.com/package/@enslo/sd-metadata) · [ai-image-metadata-viewer](https://github.com/Techsorcist/ai-image-metadata-viewer)
