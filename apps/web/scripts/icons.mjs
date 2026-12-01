// One-off: render PNG icons from public/icon.svg. Run from apps/web: node scripts/icons.mjs
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const svg = readFileSync('public/icon.svg');
await sharp(svg).resize(192, 192).png().toFile('public/pwa-192.png');
await sharp(svg).resize(512, 512).png().toFile('public/pwa-512.png');
await sharp(svg).resize(180, 180).flatten({ background: '#0f172a' }).png().toFile('public/apple-touch-icon.png');
// Maskable: icon on a full-bleed background with ~20% safe-zone padding.
const inner = await sharp(svg).resize(360, 360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#0f172a' } }).composite([{ input: inner, gravity: 'center' }]).png().toFile('public/maskable-512.png');
console.log('icons written');

// iOS app (Capacitor). The App Store icon must be 1024x1024 with no alpha channel; iOS applies the rounded mask.
const ios = 'ios/App/App/Assets.xcassets';
const big = await sharp(svg).resize(820, 820).png().toBuffer();
await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#0f172a' } })
  .composite([{ input: big, gravity: 'center' }])
  .removeAlpha()
  .png()
  .toFile(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`);
// Launch screen: the app's background colour with a small centred icon (replaces Capacitor's placeholder).
const small = await sharp(svg).resize(360, 360).png().toBuffer();
const splash = await sharp({ create: { width: 2732, height: 2732, channels: 3, background: '#f8fafc' } })
  .composite([{ input: small, gravity: 'center' }])
  .png()
  .toBuffer();
for (const n of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) await sharp(splash).toFile(`${ios}/Splash.imageset/${n}`);
console.log('iOS icon and launch screen written');
