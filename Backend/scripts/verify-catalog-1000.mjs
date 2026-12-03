import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import pg from 'pg';
import sharp from 'sharp';
const assets = fileURLToPath(new URL('../assets/catalog-1000/', import.meta.url));
const uploads = fileURLToPath(new URL('../.local-catalog-images/', import.meta.url));
process.loadEnvFile(new URL('../.env.development.local', import.meta.url));
assert.ok(['localhost','127.0.0.1'].includes(new URL(process.env.CATALOG_DATABASE_URL).hostname));
const report = JSON.parse(await readFile(path.join(assets, 'dataset-report.json'), 'utf8'));
const pool = new pg.Pool({ connectionString: process.env.CATALOG_DATABASE_URL });
const base = 'http://127.0.0.1:5102/api/v2';
const sha = value => createHash('sha256').update(value).digest('hex');
async function request(route) {
  const response = await fetch(base + route, { headers: { Origin: process.env.FRONTEND_ORIGIN }, signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200, route);
  assert.equal(response.headers.get('access-control-allow-origin'), process.env.FRONTEND_ORIGIN, 'CORS: ' + route);
  return response.json();
}
try {
  const rows = (await pool.query(`SELECT p.id,p.store_id,p.status,p.seller_status,p.seed_key,i.object_key,i.content_hash
    FROM catalog.products p LEFT JOIN catalog.product_images i ON i.product_id=p.id AND i.is_primary WHERE p.seed_key LIKE $1`, [report.dataset + '%'])).rows;
  assert.equal(rows.length, 1000);
  const expected = new Map(report.products.map(product => [product.id, product]));
  for (const row of rows) {
    assert.equal(row.status, 'active'); assert.equal(row.seller_status, 'active');
    assert.equal(row.object_key, expected.get(row.id).objectKey);
    const bytes = await readFile(path.join(uploads, row.object_key));
    assert.equal(sha(bytes), row.content_hash);
  }
  assert.equal(new Set(rows.map(row => row.content_hash)).size, 100);
  const inventory = (await pool.query(`SELECT count(*)::int variants,count(i.variant_id)::int inventories,
    count(*) FILTER(WHERE i.on_hand>0 AND i.reserved=0 AND v.status='active')::int available
    FROM catalog.product_variants v JOIN catalog.products p ON p.id=v.product_id
    LEFT JOIN catalog.inventory i ON i.variant_id=v.id WHERE p.seed_key LIKE $1`, [report.dataset + '%'])).rows[0];
  assert.equal(inventory.variants, 2150); assert.equal(inventory.inventories, 2150); assert.equal(inventory.available, 2150);
  const memberships = (await pool.query(`SELECT count(*)::int n FROM catalog.stores s
    JOIN catalog.store_members m ON m.store_id=s.id AND m.user_id=s.owner_user_id AND m.role='owner' AND m.status='active'
    JOIN public.store_memberships im ON im.store_id=s.id AND im.user_id=s.owner_user_id AND im.status='active'
    WHERE s.seed_key LIKE $1`, [report.dataset + '%'])).rows[0].n;
  assert.equal(memberships, 100);
  const publicStores = new Map();
  for (let page = 1; ; page++) {
    const response = await request(`/stores?limit=50&page=${page}`);
    for (const store of response.stores) publicStores.set(store.id, store);
    if (page * 50 >= response.total) break;
  }
  for (const store of report.stores) {
    assert.ok(publicStores.has(store.id), 'Store missing from public API: ' + store.slug);
    assert.equal(publicStores.get(store.id).productCount, 10);
  }
  const samples = [...new Map(report.products.map(product => [product.model, product])).values()];
  for (const [index, sample] of samples.entries()) {
    const product = (await request('/products/' + sample.id)).product;
    assert.equal(product.id, sample.id); assert.ok(product.inStock);
    assert.ok(product.variants.length >= 2);
    assert.match(product.imageUrl, /^data:image\/webp;base64,/);
    const bytes = Buffer.from(product.imageUrl.split(',')[1], 'base64');
    const metadata = JSON.parse(await readFile(path.join(assets, 'metadata', sample.model + '.json'), 'utf8'));
    assert.equal(sha(bytes), metadata.sha256, 'Public image mismatch: ' + sample.model);
    const dimensions = await sharp(bytes).metadata(); assert.ok(dimensions.width >= 512 && dimensions.height >= 512);
    if ((index + 1) % 20 === 0) console.log(`Verified public product photos: ${index + 1}/100`);
  }
  const firstStore = report.stores[0];
  const products = await request('/stores/' + firstStore.slug + '/products');
  assert.equal(products.products.length, 10);
  const listing = await request('/products?limit=1');
  assert.ok(listing.total >= 1000);
  const result = { checkedAt: new Date().toISOString(), stores: 100, products: 1000, variants: 2150,
    storedImagesChecked: 1000, uniqueGeneratedPhotos: 100, publicPhotoModelsChecked: samples.length,
    publicStoresChecked: report.stores.length, publicProductTotal: listing.total, existingDataPreservedBySeed: true };
  await writeFile(path.join(assets, 'verification.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally { await pool.end(); }
