// Small byte helpers. Browser-safe: Uint8Array + DataView only, no Node Buffer.

export class MetadataError extends Error {
  constructor(
    readonly code: 'unsupported' | 'malformed' | 'truncated',
    message: string,
  ) {
    super(message);
    this.name = 'MetadataError';
  }
}

export const malformed = (msg: string): never => {
  throw new MetadataError('malformed', msg);
};
export const truncated = (msg: string): never => {
  throw new MetadataError('truncated', msg);
};

export const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function need(b: Uint8Array, end: number, what: string): void {
  if (end > b.length) truncated(`${what} runs past end of file (${end} > ${b.length})`);
}

export const u8 = (b: Uint8Array, p: number): number => {
  const v = b[p];
  return v === undefined ? truncated(`read past end at ${p}`) : v;
};
export const u16be = (b: Uint8Array, p: number): number => (need(b, p + 2, 'u16'), view(b).getUint16(p));
export const u32be = (b: Uint8Array, p: number): number => (need(b, p + 4, 'u32'), view(b).getUint32(p));
export const u32le = (b: Uint8Array, p: number): number => (need(b, p + 4, 'u32'), view(b).getUint32(p, true));

const latin1Decoder = new TextDecoder('latin1');
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
export const ascii = (b: Uint8Array, start = 0, end = b.length): string => latin1Decoder.decode(b.subarray(start, end));
export const utf8 = (b: Uint8Array): string => utf8Decoder.decode(b);
export const encodeUtf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
export const encodeLatin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

export const startsWith = (b: Uint8Array, prefix: string, at = 0): boolean => {
  if (b.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (b[at + i] !== prefix.charCodeAt(i)) return false;
  return true;
};

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const be16 = (n: number): Uint8Array => new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
export const be32 = (n: number): Uint8Array => new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
export const le32 = (n: number): Uint8Array => new Uint8Array([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);

export function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export const bytesEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

// CRC-32 (PNG / zlib polynomial)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array, start = 0, end = b.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
