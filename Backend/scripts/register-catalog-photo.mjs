import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { models, photoPrompt } from './catalog-1000-data.mjs';
const model = models.find(model => model.index === Number(process.argv[2]));
if (!model || !process.argv[3]) throw Error('Usage: node register-catalog-photo.mjs <index> <generated-image-path>');
const directory = fileURLToPath(new URL('../assets/catalog-1000/', import.meta.url));
for (const child of ['originals', 'photos', 'metadata']) await mkdir(path.join(directory, child), { recursive: true });
const original = path.join(directory, 'originals', model.id + '.png');
await copyFile(process.argv[3], original);
const bytes = await sharp(original, { failOn: 'error' }).rotate().resize(768, 768, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
const metadata = await sharp(bytes).metadata();
if (metadata.width < 512 || metadata.height < 512) throw Error('Product photo is too small');
await writeFile(path.join(directory, 'photos', model.id + '.webp'), bytes);
await writeFile(path.join(directory, 'metadata', model.id + '.json'), JSON.stringify({
  index: model.index, id: model.id, generator: 'image_gen built-in', prompt: photoPrompt(model),
  original: `originals/${model.id}.png`, photo: `photos/${model.id}.webp`,
  width: metadata.width, height: metadata.height, bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
}, null, 2));
console.log(`Saved photo ${model.index}/100: ${model.id}`);
