// Turns raw metadata blocks into report findings. Shared by all formats.
import { ascii, utf8 } from './bytes.js';
import { summarizeC2pa } from './c2pa.js';
import type { ImageFormat } from './detect.js';
import { readExif } from './tiff.js';
import type { C2paSummary, Category, Finding, FindingKind, ScanReport } from './types.js';
import { AI_SOURCE_TYPES, readXmp } from './xmp.js';

export const GENERATOR =
  /DALL[·.\s-]?E|ChatGPT|OpenAI|gpt-image|Midjourney|Stable ?Diffusion|SDXL|ComfyUI|Automatic1111|InvokeAI|Fooocus|NovelAI|Firefly|Imagen|Gemini|Google Generative|Bing Image|Microsoft Designer|Copilot|Leonardo|Ideogram|FLUX|Grok|Image Playground|Clean Up|Magic Editor|Galaxy AI|\bgenerat(?:ed|or|ive)\b/i;

export const FILENAME_SIGNAL = /Gemini_Generated_Image|DALL[·.]?E|ChatGPT Image|ComfyUI_|Firefly|Midjourney|^mj_|^grok|Image_fx|Designer|Copilot/i;

/** Known PNG text keywords written by local generators. */
export const AI_TEXT_KEYS = new Set([
  'parameters', 'prompt', 'workflow', 'invokeai_metadata', 'invokeai_workflow', 'invokeai_graph', 'sd-metadata', 'dream', 'fooocus_scheme',
  'negative_prompt', 'generation_data',
]);

const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class ReportBuilder {
  readonly findings: Finding[] = [];
  readonly warnings: string[] = [];
  orientation = 1;
  hdrGainMap = false;
  private c2paSummary: C2paSummary | null = null;

  constructor(readonly format: ImageFormat) {}

  add(kind: FindingKind, container: string, bytes: number, categories: Category[], details: string[] = []): Finding {
    const f: Finding = { kind, container, bytes, categories: [...new Set(categories)], details };
    this.findings.push(f);
    return f;
  }

  exif(tiff: Uint8Array, container: string, bytes: number, isPrimary = true): void {
    const e = readExif(tiff);
    if (isPrimary) this.orientation = e.orientation;
    const cats: Category[] = [];
    const d: string[] = [];
    if (e.make || e.model) (cats.push('device'), d.push(`Camera: ${[e.make, e.model].filter(Boolean).join(' ')}`));
    if (e.serial) (cats.push('device'), d.push(`Serial number: ${e.serial}`));
    if (e.lens) (cats.push('device'), d.push(`Lens: ${e.lens}`));
    if (e.gps) {
      cats.push('location');
      d.push(e.gps.lat !== undefined && e.gps.lon !== undefined ? `GPS ${e.gps.lat.toFixed(5)}, ${e.gps.lon.toFixed(5)}` : 'GPS block');
    }
    if (e.artist) (cats.push('personal'), d.push(`Artist: ${e.artist}`));
    if (e.copyright) (cats.push('personal'), d.push(`Copyright: ${e.copyright}`));
    if (e.dateTime) (cats.push('personal'), d.push(`Date: ${e.dateTime}`));
    for (const [label, v] of [['Software', e.software], ['Description', e.description], ['User comment', e.userComment]] as const) {
      if (!v) continue;
      d.push(`${label}: ${clip(v)}`);
      cats.push(GENERATOR.test(v) ? 'ai-provenance' : 'personal');
    }
    if (e.orientation !== 1) d.push(`Orientation: ${e.orientation}`);
    if (!cats.length) cats.push('technical');
    this.add('exif', container, bytes, cats, d);
  }

  xmp(text: string, container: string, bytes: number, kind: 'xmp' | 'xmp-extended' = 'xmp'): void {
    const x = readXmp(text);
    const cats: Category[] = [];
    const d: string[] = [];
    if (x.digitalSourceType) {
      d.push(`DigitalSourceType: ${x.digitalSourceType}`);
      cats.push(AI_SOURCE_TYPES.some((t) => x.digitalSourceType!.endsWith(t)) ? 'ai-provenance' : 'technical');
    }
    if (x.creatorTool) (d.push(`CreatorTool: ${clip(x.creatorTool)}`), cats.push(GENERATOR.test(x.creatorTool) ? 'ai-provenance' : 'technical'));
    if (x.provenance) (d.push(`Provenance link: ${clip(x.provenance)}`), cats.push('ai-provenance'));
    if (x.credit) (d.push(`Credit: ${clip(x.credit)}`), cats.push(GENERATOR.test(x.credit) || /\bAI\b/.test(x.credit) ? 'ai-provenance' : 'personal'));
    if (x.description) (d.push(`Description: ${clip(x.description)}`), cats.push('personal'));
    if (x.creator) (d.push(`Creator: ${clip(x.creator)}`), cats.push('personal'));
    if (x.hasGps) (d.push('GPS'), cats.push('location'));
    if (x.make) (d.push(`Camera: ${x.make}`), cats.push('device'));
    if (x.hdrgmVersion) d.push(`HDR gain map version ${x.hdrgmVersion}`);
    if (!cats.length) cats.push(kind === 'xmp-extended' ? 'personal' : 'technical');
    this.add(kind, container, bytes, cats, d);
  }

  /** Photoshop IRB (APP13): IPTC-IIM lives in resource 0x0404. */
  photoshopIrb(irb: Uint8Array, container: string, bytes: number): void {
    const d: string[] = [];
    const cats: Category[] = ['personal'];
    let p = 0;
    while (p + 12 <= irb.length && ascii(irb, p, p + 4) === '8BIM') {
      const id = (irb[p + 4]! << 8) | irb[p + 5]!;
      const nameLen = irb[p + 6]!;
      let q = p + 6 + 1 + nameLen;
      if ((1 + nameLen) & 1) q++;
      if (q + 4 > irb.length) break;
      const size = ((irb[q]! << 24) | (irb[q + 1]! << 16) | (irb[q + 2]! << 8) | irb[q + 3]!) >>> 0;
      const data = irb.subarray(q + 4, q + 4 + size);
      if (id === 0x0404) {
        for (const [ds, v] of iim(data)) {
          const label = { 5: 'Title', 25: 'Keyword', 65: 'Program', 80: 'By-line', 116: 'Copyright', 120: 'Caption' }[ds];
          if (!label) continue;
          d.push(`${label}: ${clip(v)}`);
          if (GENERATOR.test(v) || /\bAI\b/i.test(v)) cats.push('ai-provenance');
        }
      }
      p = q + 4 + size + (size & 1);
    }
    this.add('iptc', container, bytes, cats, d);
  }

  c2pa(jumbf: Uint8Array, container: string, bytes: number): void {
    const s = summarizeC2pa(jumbf);
    const d: string[] = [];
    if (s) {
      this.mergeC2pa(s);
      d.push(`${s.manifests} manifest${s.manifests === 1 ? '' : 's'}`);
      if (s.claimGenerators.length) d.push(`Signed by: ${s.claimGenerators.join(', ')}`);
      if (s.softwareAgents.length) d.push(`Software: ${s.softwareAgents.join(', ')}`);
      if (s.actions.length) d.push(`Actions: ${s.actions.join(', ')}`);
      if (s.digitalSourceTypes.length) d.push(`DigitalSourceType: ${s.digitalSourceTypes.join(', ')}`);
    } else {
      d.push('JUMBF box (could not read manifest)');
    }
    this.add('c2pa', container, bytes, ['ai-provenance'], d);
  }

  text(keyword: string, value: string, container: string, bytes: number): void {
    const ai = AI_TEXT_KEYS.has(keyword.toLowerCase()) || GENERATOR.test(value) || (keyword === 'Comment' && /"(prompt|seed|steps|sampler)"/.test(value));
    this.add('text', container, bytes, [ai ? 'ai-provenance' : 'personal'], [`${keyword}: ${clip(value.replace(/\s+/g, ' '))}`]);
  }

  private mergeC2pa(s: C2paSummary): void {
    if (!this.c2paSummary) {
      this.c2paSummary = { ...s, claimGenerators: [...s.claimGenerators], softwareAgents: [...s.softwareAgents], actions: [...s.actions], digitalSourceTypes: [...s.digitalSourceTypes] };
      return;
    }
    const c = this.c2paSummary!;
    c.manifests += s.manifests;
    c.declaresWatermark ||= s.declaresWatermark;
    for (const k of ['claimGenerators', 'softwareAgents', 'actions', 'digitalSourceTypes'] as const) for (const v of s[k]) if (!c[k].includes(v)) c[k].push(v);
  }

  build(filename?: string): ScanReport {
    const ai: string[] = [];
    for (const f of this.findings) if (f.categories.includes('ai-provenance')) ai.push(`${f.container}: ${f.details.join('; ') || 'present'}`);
    const c = this.c2paSummary;
    const generatorText = [...(c?.claimGenerators ?? []), ...(c?.softwareAgents ?? []), ...this.findings.flatMap((f) => f.details)].join(' ');
    const pixelWatermark = c?.declaresWatermark
      ? 'The C2PA manifest declares an invisible watermark in the pixels.'
      : /Google|Gemini|Imagen/i.test(generatorText) && this.findings.some((f) => f.categories.includes('ai-provenance'))
        ? 'Google AI images carry a SynthID watermark in the pixels.'
        : null;
    const fname = filename?.split(/[\\/]/).pop() ?? '';
    return {
      format: this.format,
      findings: this.findings,
      aiSignals: [...new Set(ai)],
      c2pa: c,
      pixelWatermark,
      orientation: this.orientation,
      hdrGainMap: this.hdrGainMap,
      filenameSignal: fname && FILENAME_SIGNAL.test(fname) ? fname : null,
      warnings: this.warnings,
    };
  }
}

function* iim(b: Uint8Array): Generator<[number, string]> {
  let p = 0;
  while (p + 5 <= b.length && b[p] === 0x1c) {
    const rec = b[p + 1]!;
    const ds = b[p + 2]!;
    let len = (b[p + 3]! << 8) | b[p + 4]!;
    let q = p + 5;
    if (len & 0x8000) {
      // extended dataset length
      const n = len & 0x7fff;
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + (b[q + i] ?? 0);
      q += n;
    }
    if (rec === 2) yield [ds, utf8(b.subarray(q, q + len))];
    p = q + len;
  }
}
