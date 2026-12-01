// C2PA manifest reading for the scan report: JUMBF box walk + a small CBOR decoder.
// Read-only and best-effort: never validates signatures, never throws.
import { ascii, utf8 } from './bytes.js';
import type { C2paSummary } from './types.js';

// ------------------------------------------------------------------- CBOR

type Cbor = number | bigint | string | boolean | null | undefined | Uint8Array | Cbor[] | { [k: string]: Cbor };
const BREAK = Symbol('break');

class CborReader {
  p = 0;
  constructor(private readonly b: Uint8Array) {}
  private byte(): number {
    const v = this.b[this.p++];
    if (v === undefined) throw new Error('cbor: eof');
    return v;
  }
  private len(info: number): number {
    if (info < 24) return info;
    if (info === 24) return this.byte();
    if (info === 25) return (this.byte() << 8) | this.byte();
    if (info === 26) return ((this.byte() << 24) | (this.byte() << 16) | (this.byte() << 8) | this.byte()) >>> 0;
    if (info === 27) {
      let n = 0;
      for (let i = 0; i < 8; i++) n = n * 256 + this.byte();
      return n;
    }
    if (info === 31) return -1; // indefinite
    throw new Error('cbor: bad length');
  }
  private take(n: number): Uint8Array {
    if (n < 0 || this.p + n > this.b.length) throw new Error('cbor: eof');
    const out = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return out;
  }
  read(depth = 0): Cbor | typeof BREAK {
    if (depth > 64) throw new Error('cbor: too deep');
    const ib = this.byte();
    const major = ib >> 5;
    const info = ib & 31;
    if (ib === 0xff) return BREAK;
    switch (major) {
      case 0: return this.len(info);
      case 1: return -1 - this.len(info);
      case 2:
      case 3: {
        const n = this.len(info);
        let bytes: Uint8Array;
        if (n === -1) {
          const parts: Uint8Array[] = [];
          for (;;) {
            const c = this.read(depth + 1);
            if (c === BREAK) break;
            if (c instanceof Uint8Array) parts.push(c);
            else if (typeof c === 'string') parts.push(new TextEncoder().encode(c));
          }
          bytes = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
          let o = 0;
          for (const x of parts) bytes.set(x, (o += x.length) - x.length);
        } else bytes = this.take(n);
        return major === 2 ? bytes : utf8(bytes);
      }
      case 4: {
        const n = this.len(info);
        const arr: Cbor[] = [];
        for (let i = 0; n === -1 || i < n; i++) {
          const v = this.read(depth + 1);
          if (v === BREAK) break;
          arr.push(v);
        }
        return arr;
      }
      case 5: {
        const n = this.len(info);
        const obj: { [k: string]: Cbor } = {};
        for (let i = 0; n === -1 || i < n; i++) {
          const k = this.read(depth + 1);
          if (k === BREAK) break;
          const v = this.read(depth + 1);
          if (v === BREAK) break;
          obj[String(k)] = v;
        }
        return obj;
      }
      case 6:
        this.len(info);
        return this.read(depth + 1); // ignore tag, keep value
      default:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        if (info === 25) { this.take(2); return 0; } // half float (value not needed)
        if (info === 26) { const d = this.take(4); return new DataView(d.buffer, d.byteOffset, 4).getFloat32(0); }
        if (info === 27) { const d = this.take(8); return new DataView(d.buffer, d.byteOffset, 8).getFloat64(0); }
        return undefined;
    }
  }
}

export function decodeCbor(b: Uint8Array): Cbor {
  const v = new CborReader(b).read();
  return v === BREAK ? undefined : v;
}

// ------------------------------------------------------------------- JUMBF

interface Box {
  type: string;
  label?: string;
  children: Box[];
  payload: Uint8Array;
}

function parseBoxes(b: Uint8Array, depth = 0): Box[] {
  const out: Box[] = [];
  let p = 0;
  while (p + 8 <= b.length && depth < 32) {
    let len = ((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!) >>> 0;
    const type = ascii(b, p + 4, p + 8);
    let hdr = 8;
    if (len === 1) {
      if (p + 16 > b.length) break;
      len = Number(new DataView(b.buffer, b.byteOffset + p + 8, 8).getBigUint64(0));
      hdr = 16;
    } else if (len === 0) len = b.length - p;
    if (len < hdr || p + len > b.length) break;
    const payload = b.subarray(p + hdr, p + len);
    const box: Box = { type, children: [], payload };
    if (type === 'jumb') {
      const kids = parseBoxes(payload, depth + 1);
      const jumd = kids[0];
      if (jumd?.type === 'jumd' && jumd.payload.length > 17) {
        const toggles = jumd.payload[16]!;
        if (toggles & 0x02) {
          const end = jumd.payload.indexOf(0, 17);
          box.label = utf8(jumd.payload.subarray(17, end < 0 ? undefined : end));
        }
      }
      box.children = kids.slice(1);
    }
    out.push(box);
    p += len;
  }
  return out;
}

const asObj = (v: Cbor): { [k: string]: Cbor } | undefined => (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array) ? v : undefined);
const asStr = (v: Cbor): string | undefined => (typeof v === 'string' ? v : undefined);

/** Summarise a C2PA manifest store (the JUMBF superbox labelled "c2pa"). Returns null if it is not one. */
export function summarizeC2pa(jumbf: Uint8Array): C2paSummary | null {
  let store: Box | undefined;
  try {
    store = parseBoxes(jumbf).find((x) => x.type === 'jumb');
  } catch {
    return null;
  }
  if (!store || store.label !== 'c2pa') return null;

  const s: C2paSummary = { manifests: 0, claimGenerators: [], softwareAgents: [], actions: [], digitalSourceTypes: [], declaresWatermark: false };
  const add = (list: string[], v: string | undefined) => v && !list.includes(v) && list.push(v);
  const cborOf = (box: Box) => {
    const c = box.children.find((x) => x.type === 'cbor');
    if (!c) return undefined;
    try {
      return decodeCbor(c.payload);
    } catch {
      return undefined;
    }
  };

  for (const manifest of store.children.filter((x) => x.type === 'jumb')) {
    s.manifests++;
    const walk = (box: Box) => {
      const label = box.label ?? '';
      if (/^c2pa\.claim/.test(label)) {
        const claim = asObj(cborOf(box) ?? null);
        if (claim) {
          add(s.claimGenerators, asStr(claim['claim_generator']));
          const info = claim['claim_generator_info'];
          for (const i of Array.isArray(info) ? info : [info]) add(s.claimGenerators, asStr(asObj(i ?? null)?.['name'] ?? null));
        }
      } else if (/^c2pa\.actions/.test(label)) {
        const actions = asObj(cborOf(box) ?? null)?.['actions'];
        for (const a of Array.isArray(actions) ? actions : []) {
          const o = asObj(a);
          if (!o) continue;
          const act = asStr(o['action'] ?? null);
          add(s.actions, act);
          if (act && /watermark/i.test(act)) s.declaresWatermark = true;
          add(s.digitalSourceTypes, asStr(o['digitalSourceType'] ?? null));
          const agent = o['softwareAgent'];
          add(s.softwareAgents, asStr(agent ?? null) ?? asStr(asObj(agent ?? null)?.['name'] ?? null));
        }
      } else if (/watermark/i.test(label)) {
        s.declaresWatermark = true;
      }
      box.children.forEach(walk);
    };
    walk(manifest);
  }
  return s;
}
