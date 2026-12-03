// QA overview only; the original generated product photos are not composited for listings.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';
import { models } from './catalog-1000-data.mjs';
const assets = fileURLToPath(new URL('../assets/catalog-1000/', import.meta.url));
const width = 150, height = 174;
const composites = [];
for (const [index, model] of models.entries()) {
  const tile = await sharp(await readFile(path.join(assets, 'photos', model.id + '.webp'))).resize(width, 150, { fit: 'contain', background: '#f4f2ee' }).toBuffer();
  const left = index % 10 * width, top = Math.floor(index / 10) * height;
  composites.push({ input: tile, left, top });
  const label = `<svg width="150" height="24"><rect width="150" height="24" fill="white"/><text x="8" y="16" font-family="sans-serif" font-size="11" fill="#222">${model.index}. ${model.id.split('-').at(-1)}</text></svg>`;
  composites.push({ input: Buffer.from(label), left, top: top + 150 });
}
await sharp({ create: { width: width * 10, height: height * 10, channels: 3, background: '#ffffff' } }).composite(composites).webp({ quality: 88 }).toFile(path.join(assets, 'contact-sheet.webp'));
await writeFile(path.join(assets, 'photo-index.json'), JSON.stringify(models.map(m => ({ index: m.index, id: m.id, name: m.name, photo: 'photos/' + m.id + '.webp' })), null, 2));
console.log('Saved 100-photo QA contact sheet and photo index.');
