// Explicit local-only, additive fixture. Existing stores/products are never updated.
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import pg from 'pg';
import sharp from 'sharp';
import { departments, models, shopNames } from './catalog-1000-data.mjs';
import { validateSpecifications } from '../services/catalog-service/src/taxonomy-contract.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = fileURLToPath(new URL('../assets/catalog-1000/', import.meta.url));
const uploads = fileURLToPath(new URL('../.local-catalog-images/', import.meta.url));
const prefix = 'catalog1000:v1:';
const run = promisify(execFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const uuid = key => { const h = createHash('sha256').update(prefix + key).digest(); h[6] = (h[6] & 15) | 128; h[8] = (h[8] & 63) | 128;
  const s = h.toString('hex').slice(0, 32); return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`; };
const slug = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const envPath = fileURLToPath(new URL('../.env.development.local', import.meta.url));
if (!existsSync(envPath)) throw Error('Local development env is required');
if (process.env.NODE_ENV === 'production') throw Error('This fixture is disabled in production');
process.loadEnvFile(envPath);
if (process.env.NODE_ENV === 'production' || !/^http:\/\/(localhost|127\.0\.0\.1):/.test(process.env.FRONTEND_ORIGIN || '')) throw Error('Only the local frontend environment is supported');
const databaseUrl = process.env.CATALOG_DATABASE_URL;
if (!databaseUrl || !['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname)) throw Error('Database must be local');
const photos = new Map();
for (const model of models) {
  const metadata = JSON.parse(await readFile(path.join(assets, 'metadata', model.id + '.json'), 'utf8'));
  assert.equal(metadata.generator, 'image_gen built-in');
  const bytes = await readFile(path.join(assets, metadata.photo));
  assert.equal(digest(bytes), metadata.sha256, 'Photo checksum mismatch: ' + model.id);
  const image = await sharp(bytes).metadata();
  assert.ok(image.width >= 512 && image.height >= 512 && image.format === 'webp');
  photos.set(model.id, { bytes, metadata });
}
assert.equal(photos.size, 100);
assert.equal(new Set([...photos.values()].map(p => p.metadata.sha256)).size, 100, 'All 100 models require their own image');
const pool = new pg.Pool({ connectionString: databaseUrl });
const db = await pool.connect();
let committed = false;
const report = { dataset: prefix, createdAt: new Date().toISOString(), departments: 10, photoModels: 100,
  intendedStores: 100, intendedProducts: 1000, reusedPhotoAcrossStores: true, stores: [], products: [] };
try {
  await db.query('BEGIN');
  await db.query("SELECT pg_advisory_xact_lock(hashtext('catalog1000:v1'))");
  const existing = (await db.query(`SELECT (SELECT count(*) FROM catalog.stores WHERE seed_key LIKE $1)::int stores,
    (SELECT count(*) FROM catalog.products WHERE seed_key LIKE $1)::int products`, [prefix + '%'])).rows[0];
  if (existing.stores || existing.products) {
    assert.deepEqual(existing, { stores: 100, products: 1000 }, 'Partial/edited dataset exists; refusing to overwrite it');
    const missing = (await db.query(`SELECT count(*)::int n FROM catalog.products p WHERE p.seed_key LIKE $1
      AND NOT EXISTS(SELECT 1 FROM catalog.product_images i WHERE i.product_id=p.id AND i.is_primary)`, [prefix + '%'])).rows[0].n;
    assert.equal(missing, 0);
    await db.query('ROLLBACK');
    console.log('Dataset already exists: 100 stores / 1000 products. No rows, prices or inventory were changed.');
    committed = true;
  } else {
    const policy = (await db.query('SELECT approval_required FROM catalog.product_review_policy WHERE id=true')).rows[0];
    if (policy.approval_required) throw Error('Local product approval is enabled. Refusing to bypass publication review policy.');
    const owners = (await db.query(`SELECT DISTINCT u.id FROM public.users u JOIN catalog.stores s ON s.owner_user_id=u.id
      JOIN public.user_roles r ON r.user_id=u.id AND r.role='seller' WHERE u.status='active' AND u.email_verified_at IS NOT NULL ORDER BY u.id`)).rows;
    assert.ok(owners.length > 0, 'At least one verified local seller is required');
    const beforeProducts = (await db.query('SELECT * FROM catalog.products ORDER BY id')).rows;
    const beforeStores = (await db.query('SELECT * FROM catalog.stores ORDER BY id')).rows;
    report.previous = { stores: beforeStores.length, products: beforeProducts.length };
    if (process.argv.includes('--dry-run')) {
      await db.query('ROLLBACK');
      console.log(JSON.stringify({ ready: true, ...report.previous, photos: photos.size, newStores: 100, newProducts: 1000 }, null, 2));
      committed = true;
    } else {
      const backupName = `catalog1000-before-${Date.now()}.dump`;
      const backupPath = path.join(root, '.tmp', backupName);
      await mkdir(path.dirname(backupPath), { recursive: true });
      const container = process.env.SEED_DATABASE_CONTAINER || 'backend-v2-dev-identity-db-1';
      const database = new URL(databaseUrl).pathname.slice(1);
      // Refuse to back up a different PostgreSQL cluster than the one being seeded.
      const localCluster = (await db.query('SELECT system_identifier::text id FROM pg_control_system()')).rows[0].id;
      const containerCluster = (await run('docker', ['exec', container, 'psql', '-U', 'identity', '-d', database, '-Atc', 'SELECT system_identifier FROM pg_control_system()'])).stdout.trim();
      assert.equal(localCluster, containerCluster, 'Docker/database cluster mismatch');
      await run('docker', ['exec', container, 'pg_dump', '-U', 'identity', '-d', database, '-Fc', '--no-owner', '--no-acl', '-f', '/tmp/' + backupName]);
      await run('docker', ['cp', `${container}:/tmp/${backupName}`, backupPath]);
      await run('docker', ['exec', container, 'rm', '/tmp/' + backupName]);
      report.backup = backupPath;
      for (const [departmentIndex, department] of departments.entries()) {
        const found = (await db.query('SELECT id,is_active FROM catalog.categories WHERE slug=$1', [department.slug])).rows[0];
        if (found && !found.is_active) throw Error('Existing category is inactive: ' + department.slug);
        const rootId = found?.id || uuid('category:' + department.slug);
        if (!found) await db.query(`INSERT INTO catalog.categories(id,name,slug,description,sort_order,seed_key)
          VALUES($1,$2,$3,$4,$5,$6)`, [rootId, department.name, department.slug, `Sản phẩm ${department.name.toLowerCase()} dành cho cuộc sống hằng ngày.`, departmentIndex + 10, prefix + 'category:' + department.slug]);
        for (const model of models.filter(m => m.department === department.slug)) {
          const categoryId = uuid('category:' + model.id);
          await db.query(`INSERT INTO catalog.categories(id,parent_id,name,slug,sort_order,seed_key)
            VALUES($1,$2,$3,$4,$5,$6)`, [categoryId, rootId, model.name, 'collection-' + model.id, model.itemIndex, prefix + 'category:' + model.id]);
          const definitions = [
            { code: 'mau_sac', label: 'Màu sắc', type: 'text', required: true, unit: '', allowedValues: [] },
            { code: 'nhom_hang', label: 'Nhóm hàng', type: 'text', required: true, unit: '', allowedValues: [] },
          ];
          await db.query('INSERT INTO catalog.category_attribute_schemas(category_id,definitions) VALUES($1,$2)', [categoryId, JSON.stringify(definitions)]);
        }
        for (let shopIndex = 0; shopIndex < 10; shopIndex++) {
          const storeId = uuid(`store:${department.slug}:${shopIndex}`);
          const ownerId = owners[(departmentIndex + shopIndex) % owners.length].id;
          const storeName = `${shopNames[shopIndex]} ${department.shopLabel}`;
          const storeSlug = slug(storeName) + '-collection';
          const description = `${storeName} tuyển chọn ${department.name.toLowerCase()} với thiết kế tinh gọn, thông tin rõ ràng và nhiều lựa chọn cho nhu cầu hằng ngày. Cửa hàng hỗ trợ tư vấn sản phẩm, lựa chọn quy cách và theo dõi đơn hàng.`;
          const contact = { email: `shop${departmentIndex * 10 + shopIndex + 1}@catalog-demo.example.test`, phone: '0000000000' };
          const address = `Số ${shopIndex + 1}, Khu thương mại Demo ${departmentIndex + 1}, ${['Hà Nội','Đà Nẵng','TP. Hồ Chí Minh'][shopIndex % 3]}`;
          await db.query(`INSERT INTO catalog.stores(id,owner_user_id,slug,name,description,category,seed_key)
            VALUES($1,$2,$3,$4,$5,$6,$7)`, [storeId, ownerId, storeSlug, storeName, description, department.name, prefix + `store:${department.slug}:${shopIndex}`]);
          await db.query("INSERT INTO catalog.store_members(store_id,user_id,role) VALUES($1,$2,'owner')", [storeId, ownerId]);
          await db.query("INSERT INTO public.store_memberships(user_id,store_id,status) VALUES($1,$2,'active')", [ownerId, storeId]);
          await db.query('INSERT INTO catalog.store_settings(store_id,contact_info) VALUES($1,$2)', [storeId, contact]);
          await db.query('INSERT INTO catalog.store_addresses(store_id,pickup_address,return_address) VALUES($1,$2,$2)', [storeId, address]);
          await db.query('INSERT INTO catalog.store_profile_versions(store_id,submitted_by,profile) VALUES($1,$2,$3)', [storeId, ownerId, { name: storeName, description, category: department.name, contactEmail: contact.email, contactPhone: contact.phone, pickupAddress: address, returnAddress: address }]);
          await db.query("INSERT INTO catalog.store_audit_logs(store_id,actor_id,action,changed_fields) VALUES($1,$2,'created',$3)", [storeId, ownerId, JSON.stringify(['name','category','contactInfo'])]);
          await db.query("INSERT INTO catalog.store_outbox(event_type,payload) VALUES('StoreCreated.v1',$1)", [{ storeId, ownerUserId: ownerId, status: 'active' }]);
          const brand = (await db.query('INSERT INTO catalog.brands(name) VALUES($1) RETURNING id', [storeName])).rows[0];
          await db.query('INSERT INTO catalog.brand_names(name_key,display_name,brand_id) VALUES(lower(trim($1)),$1,$2)', [storeName, brand.id]);
          report.stores.push({ id: storeId, name: storeName, slug: storeSlug, ownerId, department: department.name });
          for (const model of models.filter(m => m.department === department.slug)) {
            const productId = uuid(`product:${storeId}:${model.id}`);
            const categoryId = uuid('category:' + model.id);
            const price = Math.round(model.price * (0.94 + shopIndex * 0.015) / 1000) * 1000;
            const isClothing = department.slug === 'fashion';
            const isFootwear = department.slug === 'bags-footwear' && model.itemIndex < 5;
            const choices = isClothing ? ['M','L','XL'] : isFootwear ? ['38','39','40'] : ['Tiêu chuẩn','Bộ đôi'];
            const stocks = choices.map((_, n) => 12 + (departmentIndex * 7 + shopIndex * 3 + model.itemIndex + n * 11) % 65);
            const specifications = { mau_sac: model.color, nhom_hang: department.name };
            await validateSpecifications(db, categoryId, specifications);
            const details = `${model.name} thuộc bộ sưu tập của ${storeName}. Tông màu ${model.color.toLowerCase()}, thiết kế như ảnh sản phẩm. Phù hợp cho nhu cầu ${department.name.toLowerCase()} hằng ngày. Có sẵn ${choices.length} lựa chọn quy cách; chọn biến thể để xem giá và số lượng còn lại. Đóng gói cẩn thận, hỗ trợ trao đổi thông tin qua chat cửa hàng.`;
            await db.query(`INSERT INTO catalog.products(id,store_id,category_id,name,slug,description,brand,brand_id,status,price,price_minor,stock,is_featured,seed_key,specifications_json)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active',$9::bigint,$9::bigint,$10,$11,$12,$13)`,
            [productId, storeId, categoryId, model.name, `${model.id}-${shopIndex + 1}-collection`, details, storeName, brand.id, price, stocks.reduce((a,b)=>a+b,0), model.itemIndex === shopIndex, prefix + `product:${storeId}:${model.id}`, specifications]);
            for (const [variantIndex, choice] of choices.entries()) {
              const variantId = uuid(`variant:${productId}:${variantIndex}`);
              const variantPrice = price * (choice === 'Bộ đôi' ? 2 : 1);
              const attributes = { 'Màu sắc': model.color, [isClothing || isFootwear ? 'Kích cỡ' : 'Quy cách']: choice };
              const sale = (shopIndex + model.itemIndex) % 4 === 0 ? Math.round(variantPrice * 0.9 / 1000) * 1000 : null;
              await db.query(`INSERT INTO catalog.product_variants(id,product_id,store_id,sku,attributes_json,price_minor,sale_price_minor,stock)
                VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [variantId, productId, storeId, `C1000-${departmentIndex + 1}-${shopIndex + 1}-${model.itemIndex + 1}-${variantIndex + 1}`, attributes, variantPrice, sale, stocks[variantIndex]]);
              await db.query('INSERT INTO catalog.inventory(variant_id,on_hand) VALUES($1,$2)', [variantId, stocks[variantIndex]]);
              await db.query("INSERT INTO catalog.inventory_movements(variant_id,delta,reason,actor_id,source) VALUES($1,$2,'collection_initial_stock',$3,'seed')", [variantId, stocks[variantIndex], ownerId]);
            }
            const attributes = { 'Màu sắc': [model.color], [isClothing || isFootwear ? 'Kích cỡ' : 'Quy cách']: choices };
            for (const [name, values] of Object.entries(attributes)) await db.query('INSERT INTO catalog.product_attributes(product_id,attribute_name,option_values) VALUES($1,$2,$3)', [productId, name, JSON.stringify(values)]);
            const photo = photos.get(model.id);
            const imageId = uuid('image:' + productId);
            const key = `products/${storeId}/${productId}/${imageId}.webp`;
            const target = path.join(uploads, key);
            await mkdir(path.dirname(target), { recursive: true });
            try { await writeFile(target, photo.bytes, { flag: 'wx' }); }
            catch (error) { if (error.code !== 'EEXIST') throw error; assert.equal(digest(await readFile(target)), photo.metadata.sha256, 'Existing image differs'); }
            await db.query('INSERT INTO catalog.product_images(id,product_id,object_key,position,is_primary,content_hash) VALUES($1,$2,$3,0,true,$4)', [imageId, productId, key, photo.metadata.sha256]);
            await db.query("INSERT INTO catalog.store_outbox(event_type,payload) VALUES('ProductPublished.v1',$1)", [{ productId, storeId, status: 'active', sellerStatus: 'active', reviewStatus: 'NOT_REQUIRED' }]);
            report.products.push({ id: productId, storeId, model: model.id, objectKey: key, priceMinor: price, variants: choices.length });
          }
          console.log(`Prepared ${report.stores.length}/100 stores, ${report.products.length}/1000 products`);
        }
      }
      assert.equal(report.stores.length, 100); assert.equal(report.products.length, 1000);
      assert.deepEqual((await db.query('SELECT * FROM catalog.products WHERE NOT (seed_key LIKE $1) OR seed_key IS NULL ORDER BY id', [prefix + '%'])).rows, beforeProducts, 'Existing products changed');
      assert.deepEqual((await db.query('SELECT * FROM catalog.stores WHERE NOT (seed_key LIKE $1) OR seed_key IS NULL ORDER BY id', [prefix + '%'])).rows, beforeStores, 'Existing stores changed');
      const publicCount = (await db.query("SELECT count(*)::int n FROM catalog.products WHERE seed_key LIKE $1 AND status='active' AND seller_status='active'", [prefix + '%'])).rows[0].n;
      assert.equal(publicCount, 1000, 'Some fixture products are not published');
      await db.query('COMMIT'); committed = true;
      report.final = { stores: beforeStores.length + 100, products: beforeProducts.length + 1000, variants: report.products.reduce((n,p)=>n+p.variants,0), images: 1000 };
      await writeFile(path.join(assets, 'dataset-report.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify({ createdStores: 100, createdProducts: 1000, photos: 100, final: report.final, report: path.join(assets, 'dataset-report.json'), backup: report.backup }, null, 2));
    }
  }
} finally {
  if (!committed) await db.query('ROLLBACK');
  db.release(); await pool.end();
}
