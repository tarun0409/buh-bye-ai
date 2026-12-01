// XMP: light-weight signal extraction (no full RDF parser) and the minimal packets kept for HDR gain maps.
import { encodeUtf8 } from './bytes.js';

export const AI_SOURCE_TYPES = ['trainedAlgorithmicMedia', 'compositeWithTrainedAlgorithmicMedia', 'algorithmicMedia', 'compositeSynthetic'];

export interface XmpSummary {
  digitalSourceType?: string;
  creatorTool?: string;
  description?: string;
  creator?: string;
  credit?: string;
  provenance?: string;
  hasGps: boolean;
  make?: string;
  hdrgmVersion?: string;
  hasGainMapItem: boolean;
  extendedGuid?: string;
}

/** Value of `prefix:name` written either as an attribute or as a simple / rdf:Alt / rdf:Seq element. */
function prop(xmp: string, qname: string): string | undefined {
  const esc = qname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attr = new RegExp(`${esc}\\s*=\\s*"([^"]*)"`).exec(xmp) ?? new RegExp(`${esc}\\s*=\\s*'([^']*)'`).exec(xmp);
  if (attr) return decode(attr[1]!);
  const el = new RegExp(`<${esc}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc}>`).exec(xmp);
  if (!el) return undefined;
  const li = [...el[1]!.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((m) => decode(m[1]!.trim()));
  const v = li.length ? li.join(', ') : decode(el[1]!.trim());
  return v || undefined;
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function readXmp(xmp: string): XmpSummary {
  return {
    digitalSourceType: prop(xmp, 'Iptc4xmpExt:DigitalSourceType'),
    creatorTool: prop(xmp, 'xmp:CreatorTool'),
    description: prop(xmp, 'dc:description'),
    creator: prop(xmp, 'dc:creator'),
    credit: prop(xmp, 'photoshop:Credit'),
    provenance: prop(xmp, 'dcterms:provenance'),
    hasGps: /exif:GPSLatitude/.test(xmp),
    make: prop(xmp, 'tiff:Make'),
    hdrgmVersion: prop(xmp, 'hdrgm:Version'),
    hasGainMapItem: /Item:Semantic\s*=\s*["']GainMap["']/.test(xmp),
    extendedGuid: prop(xmp, 'xmpNote:HasExtendedXMP'),
  };
}

const NS = {
  x: 'adobe:ns:meta/',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  hdrgm: 'http://ns.adobe.com/hdr-gain-map/1.0/',
  Container: 'http://ns.google.com/photos/1.0/container/',
  Item: 'http://ns.google.com/photos/1.0/container/item/',
};

const wrap = (description: string) =>
  `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="${NS.x}">
 <rdf:RDF xmlns:rdf="${NS.rdf}">
${description}
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

/** Primary-image XMP for an Ultra HDR file: hdrgm:Version + GContainer directory, nothing else. */
export function primaryHdrXmp(version: string, gainMapLength: number): Uint8Array {
  return encodeUtf8(
    wrap(`  <rdf:Description rdf:about=""
    xmlns:hdrgm="${NS.hdrgm}"
    xmlns:Container="${NS.Container}"
    xmlns:Item="${NS.Item}"
    hdrgm:Version="${version}">
   <Container:Directory>
    <rdf:Seq>
     <rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li>
     <rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gainMapLength}"/></rdf:li>
    </rdf:Seq>
   </Container:Directory>
  </rdf:Description>`),
  );
}

/** Gain-map XMP reduced to hdrgm:* (attribute and element forms). Returns null if there is no hdrgm data. */
export function gainMapXmp(original: string): Uint8Array | null {
  const attrs = [...original.matchAll(/\b(hdrgm:[A-Za-z]+)\s*=\s*("[^"]*"|'[^']*')/g)].map((m) => `\n    ${m[1]}=${m[2]}`);
  const elements = [...original.matchAll(/<(hdrgm:[A-Za-z]+)(?:\s[^>]*)?>[\s\S]*?<\/\1>/g)].map((m) => `\n   ${m[0]}`);
  if (!attrs.length && !elements.length) return null;
  return encodeUtf8(
    wrap(`  <rdf:Description rdf:about=""
    xmlns:hdrgm="${NS.hdrgm}"${[...new Set(attrs)].join('')}>${elements.join('')}
  </rdf:Description>`),
  );
}
