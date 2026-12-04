import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';
import { withOpenApi } from '../../../packages/openapi/index.js';
import { apiServices, openApiPath } from '../../../packages/openapi/services.js';
import { createGatewayHandler } from '../src/server.js';

async function startServer(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function readSpec(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  return response.json();
}

test('services publish separate contracts and retain operation ownership, inherited security, and references', async t => {
  const sources = new Map();
  const docs = new URL('../../../docs/api/', import.meta.url);
  const files = (await readdir(docs)).filter(name => name.endsWith('.openapi.yaml'));
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace'];
  for (const file of files) {
    const spec = parse(await readFile(new URL(file, docs), 'utf8'));
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of methods) {
        if (!item[method]) continue;
        const server = (item[method].servers ?? item.servers ?? spec.servers)[0].url;
        const operations = sources.get(server) ?? [];
        operations.push(`${method} ${path}`);
        sources.set(server, operations);
      }
    }
  }

  for (const [service, { title, port }] of Object.entries(apiServices)) {
    const base = await startServer(t, withOpenApi(service, (req, res) => res.end(req.url)));
    assert.equal(await (await fetch(base + '/api/v2/resource')).text(), '/api/v2/resource');
    assert.equal((await fetch(base + openApiPath, { method: 'POST' })).status, 405);
    const spec = await readSpec(base + openApiPath);
    const server = `http://localhost:${port}/api/v2`;
    assert.equal(spec.info.title, `MDUC247 ${title} API`);
    assert.equal(spec.servers[0].url, server);
    const operations = Object.entries(spec.paths).flatMap(([path, item]) => Object.keys(item).map(method => `${method} ${path}`));
    assert.deepEqual(operations.sort(), sources.get(server).sort());

    function verifyReferences(value) {
      if (!value || typeof value !== 'object') return;
      if (value.$ref) {
        const target = value.$ref.slice(2).split('/').reduce((parent, key) => parent?.[key], spec);
        assert.notEqual(target, undefined, `${service}: ${value.$ref}`);
      }
      for (const requirement of value.security ?? []) {
        for (const name of Object.keys(requirement)) assert.ok(spec.components.securitySchemes[name]);
      }
      Object.values(value).forEach(verifyReferences);
    }
    verifyReferences(spec);
    if (service === 'identity') {
      assert.equal(spec.paths['/auth/login'].post.security, undefined);
      assert.deepEqual(spec.paths['/users/me'].get.security, [{ bearerAuth: [] }]);
      assert.deepEqual(spec.components.schemas.identity_User.properties.emailVerifiedAt.type, ['string', 'null']);
    }
    if (service === 'order') {
      assert.ok(spec.paths['/returns/{id}'].get);
      assert.equal(spec.paths['/cart/items/{id}'].delete.parameters[0].name, 'id');
    }
    if (service === 'catalog') assert.ok(spec.paths['/inventory/stores/{id}/chat-profile'].get);
  }
});

test('Gateway shows six specs, uses service endpoints, and isolates an unavailable service', async t => {
  const env = {};
  for (const service of Object.keys(apiServices)) {
    const handler = service === 'payment'
      ? ((_req, res) => res.writeHead(503).end())
      : withOpenApi(service, (_req, res) => res.writeHead(404).end());
    env[`OPENAPI_${service.toUpperCase()}_ORIGIN`] = await startServer(t, handler);
  }
  const base = await startServer(t, createGatewayHandler(env));
  const response = await fetch(base + '/api-docs');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Swagger API Documentation/);
  assert.equal((await fetch(base + '/api-docs/swagger-ui.css', { method: 'HEAD' })).status, 200);
  assert.equal((await fetch(base + '/health')).status, 200);

  let config;
  const script = await fetch(base + '/api-docs/swagger-initializer.js');
  runInNewContext(await script.text(), {
    SwaggerUIBundle: Object.assign(options => { config = options; }, { presets: { apis: {} } }),
    SwaggerUIStandalonePreset: {},
  });
  assert.deepEqual(Array.from(config.urls, entry => entry.name), Object.values(apiServices).map(service => service.title));
  assert.equal(config.persistAuthorization, false);
  for (const [service, { port }] of Object.entries(apiServices)) {
    const endpoint = `${base}/api-docs/openapi/${service}.json`;
    if (service === 'payment') assert.equal((await fetch(endpoint)).status, 502);
    else assert.equal((await readSpec(endpoint)).servers[0].url, `http://localhost:${port}/api/v2`);
  }
  assert.equal((await fetch(base + '/api-docs/openapi/unknown.json')).status, 404);
  assert.equal((await fetch(base + '/api-docs', { method: 'POST' })).status, 405);

  const publicBase = await startServer(t, createGatewayHandler({ ...env, OPENAPI_PUBLIC_DOMAIN: 'mduc.example' }));
  const order = await readSpec(publicBase + '/api-docs/openapi/order.json');
  assert.equal(order.servers[0].url, 'https://order.mduc.example/api/v2');
  assert.ok(order.paths['/returns/{id}'].get);
  assert.ok(Object.keys(order.paths).every(path => !path.startsWith('/internal/')));
});
