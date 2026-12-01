# Fixture corpus

Two parts:

| Folder | What | In git? |
|---|---|---|
| `synthetic/` | 33 deterministic fixtures built by `scripts/generate.mjs`. Made-up values, real structures. | Yes |
| `real/` | Real files you collect from AI tools and cameras. See [real/README.md](real/README.md). | **No** (gitignored) |

```powershell
npm run fixtures:generate   # rebuild synthetic/ (byte-identical for the same sharp version)
npm run fixtures:verify     # cross-check every fixture with ExifTool
node fixtures/scripts/verify.mjs --dump synthetic/jpeg/everything.jpg   # list every tag ExifTool sees
```

## Synthetic coverage

| Signal | JPEG | PNG | WebP |
|---|---|---|---|
| EXIF (camera, serial, GPS, author, `Software`, prompt in `ImageDescription`) | APP1 | `eXIf` | `EXIF` |
| EXIF Orientation = 6 (must survive cleaning) | APP1 | | |
| XMP with `DigitalSourceType = trainedAlgorithmicMedia`, `CreatorTool`, prompt | APP1 | `iTXt` (plain + zlib) | `XMP ` |
| Extended XMP across 2 segments | APP1 | | |
| IPTC-IIM (by-line, caption, OriginatingProgram) | APP13 IRB | | |
| C2PA manifest store (JUMBF, **unsigned**) | APP11 (1 and 3 segments) | `caBX` | `C2PA` |
| Comment | COM | | |
| Stable Diffusion WebUI-style `parameters` | | `tEXt` | |
| ComfyUI-style `prompt` + `workflow` (before and after IDAT) | | `tEXt` | |
| NovelAI-style `Software`/`Source`/`Comment` | | `tEXt` + `zTXt` | |
| `tIME` | | ✓ | |
| Generator-style filename | `DALL·E …` | `Gemini_Generated_Image_…` | |
| Must keep: JFIF, ICC, gAMA, pHYs | JFIF + ICC | iCCP + gAMA + pHYs | ICCP |
| Malformed input | truncated, segment overrun | bad CRC, no IEND | bad RIFF size |
| Simple → extended (VP8X) container | | | ✓ |
| HDR gain map (Ultra HDR: MPF + GContainer/hdrgm XMP + ISO 21496-1 + gain-map JPEG + an MPF preview to drop) | ✓ | | |
| HDR gain map signalled only by MPF + ISO 21496-1 | ✓ | | |

## `*.expected.json`

Each fixture has a sibling manifest. The core library's tests should read these.

| Field | Meaning |
|---|---|
| `strip[]` | Metadata blocks a full clean must remove. `probes` are ExifTool `-G1` keys that are present now and **must be absent after cleaning**. |
| `keep[]` | Blocks that must survive. Their `probes` must be present before **and** after. |
| `pixelSha256` | SHA-256 of decoded pixels. A cleaned file must decode to exactly this hash. All well-formed fixtures of one format share it. |
| `orientation.afterFullClean` | Orientation value that must still apply after cleaning. |
| `expectedOutcome` | `clean`, `reject` (must fail safely and write nothing) or `clean-or-reject`. |
| `hdr` | Gain-map files only. `layout` gives each embedded image's offset and length; `gainMap.pixelSha256` must survive; `keepXmp`/`stripXmp` say which XMP fields stay in the gain map; `afterFullClean.images` lists the images that must remain (MPF previews go). |
| `filenameSignal` | The filename itself is an AI signal; the UI should offer a rename. |

The C2PA manifests have the right structure (ExifTool fully decodes the JUMBF and CBOR), but the signature is all zeros. `c2patool` will report them as invalid. That is expected: they test parsing and removal, not validation. Use `real/` samples for signed manifests.
