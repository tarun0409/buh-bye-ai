# Real-world samples (local only)

Everything in this folder except this README and `manifest.example.json` is **gitignored**. Real files can carry
GPS, device serials, account IDs or third-party content, so they stay on your machine.

## What to collect

Put each file in a subfolder named after its source, e.g. `real/chatgpt/`, `real/pixel-camera/`.
Download the **original** file. Screenshots, chat-app forwards and "save image as" from a social feed usually remove the metadata we want to test.

| Source | Why it matters (check what you actually get, since vendors change this often) |
|---|---|
| ChatGPT / OpenAI image generation (PNG, WebP, JPEG) | C2PA manifest |
| Adobe Firefly; Photoshop with Generative Fill, exported with Content Credentials on | C2PA + XMP, edit actions |
| Microsoft Designer / Bing Image Creator | C2PA |
| Google Gemini / Imagen | IPTC/XMP DigitalSourceType; SynthID watermark lives in the pixels and is **out of scope** |
| Midjourney | XMP/IPTC DigitalSourceType + description/job info |
| Meta AI | IPTC / XMP AI labels |
| Stable Diffusion WebUI / ComfyUI / Fooocus / InvokeAI (local) | PNG text chunks with prompts and workflows |
| Phone photo with location on (iPhone as JPEG, Android) | GPS, serials, MakerNotes, MPF |
| Phone with camera C2PA (e.g. recent Pixel) or AI edit (e.g. Galaxy AI) | Camera-signed C2PA, AI-edit labels |
| C2PA-capable camera (Leica, Sony, Nikon) | Hardware-signed C2PA |
| Large files (20 MB+), progressive JPEG, CMYK JPEG, 16-bit PNG, animated WebP/APNG | Edge cases for the stripper |

Official C2PA test files (signed, permissively licensed) are also useful. Ask Claude to fetch them; nothing is downloaded automatically.

## Per-file manifest

Next to each sample, add `<filename>.expected.json` following [manifest.example.json](manifest.example.json).
It uses the synthetic schema plus `source`, `collectedOn` and `license`. Run
`node fixtures/scripts/verify.mjs --dump real/<folder>/<file>` to see which ExifTool keys to use as probes.

## Drafting manifests automatically (JPEG)

```powershell
node fixtures/scripts/describe-real.mjs <folder> --source "where it came from" --license "..."
```

Scans segments (including data after EOI) and ExifTool output, then writes draft `*.expected.json` files. Review them by hand.

## Currently collected

| Folder | Contents |
|---|---|
| `c2pa-public/` | 26 signed C2PA 1.4 JPEGs from [c2pa-org/public-testfiles](https://github.com/c2pa-org/public-testfiles) (`legacy/1.4/image/jpeg`), CC BY-SA 4.0, plus their c2patool reports in `reports/`. Includes valid chains (up to 25 APP11 segments), deliberately broken manifests (`E-*`, `X*`), a Nikon camera file with GPS, MakerNotes and MPF preview images after EOI, and Truepic camera captures. The 2.2 image folders upstream are still empty. |
| `chatgpt/` | 2 ChatGPT PNGs: C2PA 2.2 in `caBX` only; manifest declares a pixel watermark. |
| `gemini/` | 2 Gemini PNGs (RGBA): C2PA in `caBX` only, 2-manifest chain. |
