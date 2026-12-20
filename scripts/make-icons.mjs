import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#1b1526"/>
      <stop offset="1" stop-color="#0a0810"/>
    </linearGradient>
    <linearGradient id="hot" x1="24" y1="22" x2="106" y2="98" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ff5c7a"/>
      <stop offset="1" stop-color="#fa1e4e"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="124" height="124" rx="30" fill="url(#tile)"/>
  <rect x="2.75" y="2.75" width="122.5" height="122.5" rx="29.25" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1.5"/>
  <path d="M40 82 L40 105 L61 85 Z" fill="url(#hot)"/>
  <rect x="21" y="21" width="86" height="66" rx="18" fill="url(#hot)"/>
  <path d="M42 78 L59 35 H69 L86 78 H76.2 L73.5 70.6 H57.5 L54.8 78 Z M59.7 62.6 H71.3 L65.5 47.6 Z" fill="#ffffff" fill-rule="evenodd"/>
  <path d="M103 12 l3.6 9.4 9.4 3.6 -9.4 3.6 -3.6 9.4 -3.6 -9.4 -9.4 -3.6 9.4 -3.6z" fill="#ffffff" fill-opacity="0.95"/>
  <circle cx="106" cy="78" r="4.5" fill="#ffffff" fill-opacity="0.95"/>
</svg>`;

const sizes = [16, 32, 48, 128];
const outDir = path.resolve('public/icon');
await mkdir(outDir, { recursive: true });

for (const size of sizes) {
  await sharp(Buffer.from(svg), { density: 384 })
    .resize(size, size)
    .png()
    .toFile(path.join(outDir, `${size}.png`));
  console.log(`wrote public/icon/${size}.png`);
}
