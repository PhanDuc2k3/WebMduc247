import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import pg from 'pg';
import { CatalogService } from '../../services/catalog-service/src/catalog.service.js';
import { InventoryService } from '../../services/catalog-service/src/inventory.service.js';
import { StoreService } from '../../services/catalog-service/src/store.service.js';
import { defaultStorefront } from '../../services/catalog-service/src/storefront-config.js';
import { OrderLifecycle } from '../../services/order-service/src/lifecycle.service.js';
import { OrderError, OrderService } from '../../services/order-service/src/service.js';

const connectionString = process.env.CHECKOUT_TEST_DATABASE_URL;

function rendezvous(total) {
  let arrived = 0;
  let release;
  const wait = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Checkout requests did not reach the barrier')), 5000);
    timer.unref();
    release = () => {
      clearTimeout(timer);
      resolve();
    };
  });
  return () => {
    if (++arrived === total) release();
    return wait;
  };
}

test('checkout under concurrency and batched storefront and order reads', { skip: !connectionString, timeout: 30000 }, async t => {
  assert.ok(new URL(connectionString).pathname.endsWith('_test'));
  process.env.CATALOG_DATABASE_URL = connectionString;
  const token = process.env.INVENTORY_INTERNAL_TOKEN ||= 'checkout-integration-token';
  const { createHandler } = await import('../../services/catalog-service/src/server.js');
  const catalogPool = new pg.Pool({ connectionString, max: 16 });
  const orderPool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 2500 });
  const stores = new StoreService(catalogPool);
  const catalog = new CatalogService(catalogPool, stores);
  const inventory = new InventoryService(catalogPool, stores);
  const server = http.createServer(createHandler(stores, catalog, undefined, inventory));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const users = [];
  const storeIds = [];
  const variantIds = [];
  const address = { receiverName: 'Test Buyer', receiverPhone: '0912345678', provinceCode: '01',
    districtCode: '', wardCode: '00001', addressLine: '1 Test Street' };
  function service() {
    const order = new OrderService(orderPool, baseUrl, 'http://identity.invalid', token);
    order.address = async () => address;
    order.promotion = async () => ({ lines: [], vouchers: [] });
    return order;
  }
  const order = service();
  async function createStore() {
    const owner = { id: randomUUID(), email: 'checkout-owner@example.test', emailVerifiedAt: new Date().toISOString() };
    const store = await stores.create(owner, { name: 'Checkout test ' + randomUUID().slice(0, 8),
      contactEmail: owner.email, contactPhone: '0912345678', pickupAddress: '1 Test Street' });
    storeIds.push(store.id);
    return { id: store.id, owner: owner.id };
  }
  async function product(store, stock) {
    const { product: row } = await catalog.createProduct(store.id, store.owner, {
      title: 'Checkout test product', priceMinor: 100000, stock,
    });
    variantIds.push(row.variants[0].id);
    await catalog.setProductStatus(row.id, store.owner, 'active');
    return { id: row.id, variantId: row.variants[0].id };
  }
  async function prepare(products) {
    const buyer = randomUUID();
    users.push(buyer);
    for (const item of products) await order.add(buyer, { variantId: item.variantId, quantity: 1 });
    const checkout = { addressId: randomUUID(), paymentMethod: 'COD' };
    const quote = await order.preview(buyer, checkout);
    assert.deepEqual(quote.errors, []);
    return { buyer, input: { ...checkout, quoteId: quote.quoteId, idempotencyKey: randomUUID() } };
  }
  const place = (service, attempt) => service.place(attempt.buyer, attempt.input);
  async function balance(item) {
    const quote = await inventory.quote(item.variantId);
    return [quote.onHand, quote.reserved];
  }
  function countQueries(pool) {
    let count = 0;
    const original = pool.query;
    pool.query = function (...args) {
      count++;
      return original.apply(this, args);
    };
    return { count: () => count, restore: () => { pool.query = original; } };
  }

  try {
    const store = await createStore();
    await t.test('a full Order pool completes checkouts and repeated submissions create one group', async () => {
      const item = await product(store, 11);
      const attempts = await Promise.all(Array.from({ length: 10 }, () => prepare([item])));
      const concurrent = service();
      const ready = rendezvous(attempts.length);
      concurrent.address = async () => { await ready(); return address; };
      const results = await Promise.all(attempts.map(attempt => place(concurrent, attempt)));
      assert.equal(new Set(results.map(result => result.groupId)).size, attempts.length);
      const retry = await prepare([item]);
      const repeated = await Promise.all([place(order, retry), place(order, retry)]);
      assert.equal(repeated[0].groupId, repeated[1].groupId);
      assert.deepEqual(await balance(item), [0, 0]);
    });

    await t.test('opposite cart ordering still lets one buyer purchase the last complete set', async () => {
      const first = await product(store, 1);
      const second = await product(store, 1);
      const attempts = await Promise.all([prepare([first, second]), prepare([second, first])]);
      const concurrent = service();
      const ready = rendezvous(2);
      const request = concurrent.inventory.bind(concurrent);
      concurrent.inventory = async (path, ...args) => {
        if (path === '/reservations/reserve-batch') await ready();
        return request(path, ...args);
      };
      const results = await Promise.allSettled(attempts.map(attempt => place(concurrent, attempt)));
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      assert.equal(results.find(result => result.status === 'rejected').reason.code, 'INSUFFICIENT_STOCK');
      assert.deepEqual(await balance(first), [0, 0]);
      assert.deepEqual(await balance(second), [0, 0]);
    });

    await t.test('an insufficient SKU rolls back earlier reservations in the same batch', async () => {
      const items = [await product(store, 1), await product(store, 1)];
      items.sort((a, b) => a.variantId.localeCompare(b.variantId));
      await inventory.adjust(items[1].variantId, store.owner, { delta: -1, reason: 'Test unavailable SKU' });
      const orderRef = randomUUID();
      await assert.rejects(inventory.reserveBatch(items.map(item => ({
        variantId: item.variantId, quantity: 1, orderRef, idempotencyKey: randomUUID(),
      }))), { code: 'INSUFFICIENT_STOCK' });
      assert.deepEqual(await balance(items[0]), [1, 0]);
      const holds = await catalogPool.query('SELECT id FROM catalog.inventory_reservations WHERE order_ref=$1', [orderRef]);
      assert.equal(holds.rowCount, 0);
    });

    await t.test('a failed recheck releases the batch and the same checkout can retry', async () => {
      const item = await product(store, 1);
      const attempt = await prepare([item]);
      const failing = service();
      const request = failing.inventory.bind(failing);
      let reserved = false;
      failing.inventory = async (path, ...args) => {
        if (path === '/variants/quote-batch' && reserved) throw new OrderError(503, 'DEPENDENCY_UNAVAILABLE', 'Test recheck outage');
        const result = await request(path, ...args);
        if (path === '/reservations/reserve-batch') reserved = true;
        return result;
      };
      await assert.rejects(place(failing, attempt), { code: 'DEPENDENCY_UNAVAILABLE' });
      assert.deepEqual(await balance(item), [1, 0]);
      const result = await place(order, attempt);
      assert.equal(result.orders[0].status, 'PLACED');
      assert.deepEqual(await balance(item), [0, 0]);
    });

    await t.test('cart, multi-shop detail and featured products use a fixed query count', async () => {
      const items = await Promise.all(Array.from({ length: 4 }, async () => product(await createStore(), 4)));
      const attempt = await prepare(items);
      const cartQueries = countQueries(catalogPool);
      try {
        assert.equal((await order.cart(attempt.buyer, false)).items.length, 4);
        assert.equal(cartQueries.count(), 1);
      } finally { cartQueries.restore(); }
      const result = await place(order, attempt);
      const detailQueries = countQueries(orderPool);
      try {
        const detail = await new OrderLifecycle(order).buyerDetail(attempt.buyer, result.groupId);
        assert.equal(detailQueries.count(), 4);
        assert.equal(detail.group.orders.length, items.length);
        assert.ok(detail.group.orders.every(shop => shop.items.length === 1 && shop.history.length === 2));
      } finally { detailQueries.restore(); }
      const layout = defaultStorefront([]);
      let expectedQueries;
      for (const count of [1, 4]) {
        layout.featuredProductIds = items.slice(0, count).map(item => item.id).reverse();
        const homeQueries = countQueries(catalogPool);
        try {
          const home = await catalog.home(layout);
          assert.deepEqual(home.featuredProducts.map(item => item.id), layout.featuredProductIds);
          assert.ok(homeQueries.count() <= 12);
          if (expectedQueries !== undefined) assert.equal(homeQueries.count(), expectedQueries);
          expectedQueries = homeQueries.count();
        } finally { homeQueries.restore(); }
      }
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
    try {
      await orderPool.query(`DELETE FROM order_service.order_status_history WHERE shop_order_id IN
        (SELECT id FROM order_service.orders WHERE user_id=ANY($1::uuid[]))`, [users]);
      await orderPool.query(`DELETE FROM order_service.order_items WHERE order_id IN
        (SELECT id FROM order_service.orders WHERE user_id=ANY($1::uuid[]))`, [users]);
      await orderPool.query("DELETE FROM order_service.order_outbox WHERE payload->>'buyerId'=ANY($1::text[])", [users]);
      await orderPool.query('DELETE FROM order_service.orders WHERE user_id=ANY($1::uuid[])', [users]);
      await orderPool.query('DELETE FROM order_service.order_groups WHERE buyer_id=ANY($1::uuid[])', [users]);
      await orderPool.query('DELETE FROM order_service.checkout_idempotency WHERE user_id=ANY($1::uuid[])', [users]);
      await orderPool.query('DELETE FROM order_service.checkout_quotes WHERE user_id=ANY($1::uuid[])', [users]);
      await orderPool.query('DELETE FROM order_service.carts WHERE user_id=ANY($1::uuid[])', [users]);
      await catalogPool.query('DELETE FROM catalog.inventory_reservations WHERE variant_id=ANY($1::uuid[])', [variantIds]);
      await catalogPool.query('DELETE FROM catalog.inventory_movements WHERE variant_id=ANY($1::uuid[])', [variantIds]);
      await catalogPool.query('DELETE FROM catalog.inventory WHERE variant_id=ANY($1::uuid[])', [variantIds]);
      await catalogPool.query('DELETE FROM catalog.store_audit_logs WHERE store_id=ANY($1::uuid[])', [storeIds]);
      await catalogPool.query(`DELETE FROM catalog.store_outbox WHERE payload->>'storeId'=ANY($1::text[])
        OR payload->>'variantId'=ANY($2::text[])`, [storeIds, variantIds]);
      await catalogPool.query('DELETE FROM catalog.store_profile_versions WHERE store_id=ANY($1::uuid[])', [storeIds]);
      await catalogPool.query('DELETE FROM catalog.stores WHERE id=ANY($1::uuid[])', [storeIds]);
    } finally {
      await Promise.all([catalogPool.end(), orderPool.end()]);
    }
  }
});
