/**
 * Compose the Opera Add-ons listing images (612×408, white background) from the raw live captures
 * produced by scripts/store-shots.mjs, and copy the listing icon.
 *
 *   node scripts/make-store-assets.mjs
 */
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve('store-assets/opera');
const raw = path.join(root, 'raw');
const W = 612;
const H = 408;
const BG = { r: 255, g: 255, b: 255, alpha: 1 };
const BORDER = '#d9d9dd';

const white = () => sharp({ create: { width: W, height: H, channels: 4, background: BG } });

function frameRects(layers) {
  const shapes = layers
    .map(({ x, y, w, h }) => `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" fill="none" stroke="${BORDER}" stroke-width="1"/>`)
    .join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${shapes}</svg>`);
}

async function compose(outName, layers) {
  const composites = layers.map((layer) => ({ input: layer.img, left: layer.x, top: layer.y }));
  composites.push({ input: frameRects(layers) });
  await white().composite(composites).png().toFile(path.join(root, outName));
  console.log('wrote', outName);
}

// 1) Live chat translation: French and German chat columns side by side.
{
  const colW = 288;
  const colH = 386;
  const fr = sharp(path.join(raw, 'chat-fr.png')).extract({ left: 0, top: 300, width: 680, height: 896 }).resize(colW, colH, { fit: 'cover' });
  const de = sharp(path.join(raw, 'chat-de.png')).extract({ left: 0, top: 300, width: 680, height: 896 }).resize(colW, colH, { fit: 'cover' });
  const [frBuf, deBuf] = await Promise.all([fr.png().toBuffer(), de.png().toBuffer()]);
  await compose('screenshot-1-live-chat-612x408.png', [
    { img: frBuf, x: 10, y: 11, w: colW, h: colH },
    { img: deBuf, x: 10 + colW + 16, y: 11, w: colW, h: colH },
  ]);
}

// 2) In the browser: the Twitch watch page (stream + chat with translated lines).
{
  const crop = { left: 1320, top: 0, width: 1560, height: 1042 };
  const buf = await sharp(path.join(raw, 'page-de.png')).extract(crop).resize(592, 396, { fit: 'cover' }).png().toBuffer();
  await compose('screenshot-2-in-browser-612x408.png', [{ img: buf, x: 10, y: 6, w: 592, h: 396 }]);
}

// 3) Popup: trim the empty area below the panel, centre it on white.
{
  const popupW = 720;
  const popupH = 1300;
  const buf = await sharp(path.join(raw, 'popup.png')).extract({ left: 0, top: 0, width: popupW, height: popupH }).resize(Math.round((popupW * 388) / popupH), 388, { fit: 'cover' }).png().toBuffer();
  const w = Math.round((popupW * 388) / popupH);
  await compose('screenshot-3-popup-612x408.png', [{ img: buf, x: Math.round((W - w) / 2), y: 10, w, h: 388 }]);
}

// Listing icon.
const icon = path.join('public', 'icon', '128.png');
if (existsSync(icon)) {
  mkdirSync(root, { recursive: true });
  copyFileSync(icon, path.join(root, 'icon-128.png'));
  console.log('copied icon-128.png');
} else {
  console.warn('icon source not found:', icon);
}
