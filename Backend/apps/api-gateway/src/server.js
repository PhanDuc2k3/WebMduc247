import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { apiServices, openApiPath } from '../../../packages/openapi/services.js';

const require = createRequire(import.meta.url);
const prefix = '/api-docs';
const assetDirectory = dirname(require.resolve('swagger-ui-dist/package.json'));
const assets = {
  'swagger-ui.css': 'text/css',
  'index.css': 'text/css',
  'swagger-ui-bundle.js': 'application/javascript',
  'swagger-ui-standalone-preset.js': 'application/javascript',
};
const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>MDUC247 · Swagger API Documentation</title>
  <link rel="stylesheet" href="${prefix}/swagger-ui.css">
  <link rel="stylesheet" href="${prefix}/index.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="${prefix}/swagger-ui-bundle.js"></script>
  <script src="${prefix}/swagger-ui-standalone-preset.js"></script>
  <script src="${prefix}/swagger-initializer.js"></script>
</body>
</html>`;

const urls = Object.entries(apiServices).map(([service, api]) => ({
  name: api.title,
  url: `${prefix}/openapi/${service}.json`,
}));
const initializer = `SwaggerUIBundle({
    dom_id: '#swagger-ui',
    urls: ${JSON.stringify(urls)},
    'urls.primaryName': 'Identity',
    presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
    layout: 'StandaloneLayout',
    deepLinking: true,
    filter: true,
    withCredentials: true,
    persistAuthorization: false,
    validatorUrl: null
});`;

export function createGatewayHandler(env = process.env) {
  const publicDomain = env.OPENAPI_PUBLIC_DOMAIN;
  if (publicDomain && !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(publicDomain)) {
    throw new Error('Invalid OPENAPI_PUBLIC_DOMAIN');
  }
  const sources = new Map(Object.entries(apiServices).map(([service, { port }]) => [
    service,
    new URL(openApiPath, env[`OPENAPI_${service.toUpperCase()}_ORIGIN`] || `http://127.0.0.1:${port}`),
  ]));

  async function resource(path) {
    if (!path || path === '/') return { body: html, type: 'text/html' };
    if (path === '/swagger-initializer.js') return { body: initializer, type: 'application/javascript' };
    const spec = /^\/openapi\/([a-z]+)\.json$/.exec(path);
    if (spec && sources.has(spec[1])) {
      const service = spec[1];
      const response = await fetch(sources.get(service), { signal: AbortSignal.timeout(3000), redirect: 'error' });
      if (!response.ok) throw new Error(`OpenAPI request failed for ${service}`);
      const document = await response.json();
      if (!document?.openapi || !document.paths) throw new Error(`Invalid OpenAPI document from ${service}`);
      if (publicDomain) {
        document.servers = [{ url: `https://${service}.${publicDomain}/api/v2` }];
        // Match the /api/v2/internal restriction on the Caddy API subdomains.
        for (const path of Object.keys(document.paths)) {
          if (path === '/internal' || path.startsWith('/internal/')) delete document.paths[path];
        }
      }
      return { body: JSON.stringify(document), type: 'application/json' };
    }
    const filename = path.slice(1);
    if (Object.hasOwn(assets, filename)) {
      return { body: await readFile(join(assetDirectory, filename)), type: assets[filename] };
    }
    return null;
  }

  return async (req, res) => {
    const pathname = req.url?.split('?', 1)[0] ?? '';
    const docsRequest = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (!docsRequest && pathname !== '/health') return res.writeHead(404).end();

    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      const doc = docsRequest
        ? await resource(pathname.slice(prefix.length))
        : { body: JSON.stringify({ ok: true }), type: 'application/json' };
      if (!doc) {
        res.writeHead(404, headers).end();
        return;
      }
      res.writeHead(200, { ...headers, 'Content-Type': `${doc.type}; charset=utf-8` })
        .end(req.method === 'HEAD' ? undefined : doc.body);
    } catch {
      const isSpec = pathname.startsWith(`${prefix}/openapi/`);
      res.writeHead(isSpec ? 502 : 500, { ...headers, 'Content-Type': 'application/json' })
        .end(JSON.stringify({ message: isSpec ? 'Service OpenAPI specification unavailable' : 'Swagger UI unavailable' }));
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.API_GATEWAY_PORT || 5100);
  const server = http.createServer(createGatewayHandler());
  server.listen(port, () => console.log(`API Gateway listening on ${port}; Swagger UI at /api-docs`));
  process.on('SIGTERM', () => server.close());
}
