import { readFile, readdir } from 'node:fs/promises';
import { parse } from 'yaml';
import { apiServices, openApiPath } from './services.js';

const contracts = new URL('../../docs/api/', import.meta.url);
const methods = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace'];

function normalize(node, namespace, securityNames) {
  if (Array.isArray(node)) return node.map(value => normalize(value, namespace, securityNames));
  if (!node || typeof node !== 'object') return node;

  const output = Object.fromEntries(Object.entries(node).map(([key, value]) => {
    if (key === '$ref' && typeof value === 'string') {
      return [key, value.replace(/^#\/components\/([^/]+)\/([^/]+)/, (_match, section, name) => {
        const qualified = section === 'securitySchemes' ? securityNames[name] : `${namespace}_${name}`;
        return `#/components/${section}/${qualified}`;
      })];
    }
    if (key === 'security' && Array.isArray(value)) {
      return [key, value.map(requirement => Object.fromEntries(Object.entries(requirement)
        .map(([name, scopes]) => [securityNames[name], scopes])))];
    }
    return [key, normalize(value, namespace, securityNames)];
  }));
  if (output.nullable === true && typeof output.type === 'string') {
    output.type = [output.type, 'null'];
    delete output.nullable;
  }
  return output;
}

async function serviceSpec(service) {
  const { title, port } = apiServices[service];
  const url = `http://localhost:${port}/api/v2`;
  const paths = {};
  const components = {};
  const files = (await readdir(contracts)).filter(name => name.endsWith('.openapi.yaml')).sort();
  const sources = await Promise.all(files.map(async file => ({
    file,
    source: parse(await readFile(new URL(file, contracts), 'utf8')),
  })));

  for (const { file, source } of sources) {
    const namespace = file.slice(0, -'.openapi.yaml'.length).replaceAll('-', '_');
    const tag = namespace.split('_').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
    const securityNames = Object.fromEntries(Object.entries(source.components?.securitySchemes ?? {})
      .map(([name, scheme]) => [name, scheme.type === 'http' && scheme.scheme === 'bearer' ? 'bearerAuth' : `${namespace}_${name}`]));
    let belongsToService = false;

    for (const [path, item] of Object.entries(source.paths)) {
      for (const method of methods) {
        const operation = item[method];
        if (!operation) continue;
        const servers = operation.servers ?? item.servers ?? source.servers;
        if (!servers?.some(server => server.url === url)) continue;
        belongsToService = true;

        const { servers: _servers, ...definition } = operation;
        const parameters = [...new Map([...(item.parameters ?? []), ...(definition.parameters ?? [])]
          .map(parameter => [parameter.$ref ?? `${parameter.in}:${parameter.name}`, parameter])).values()];
        const security = definition.security ?? source.security;
        const operations = paths[path] ??= {};
        if (operations[method]) throw new Error(`Multiple contracts describe ${method.toUpperCase()} ${path}`);
        operations[method] = normalize({
          ...definition,
          tags: definition.tags ?? [tag],
          ...(parameters.length ? { parameters } : {}),
          ...(security ? { security } : {}),
        }, namespace, securityNames);
      }
    }

    if (!belongsToService) continue;
    for (const [section, definitions] of Object.entries(source.components ?? {})) {
      const target = components[section] ??= {};
      for (const [name, definition] of Object.entries(definitions)) {
        const qualified = section === 'securitySchemes' ? securityNames[name] : `${namespace}_${name}`;
        target[qualified] ??= qualified === 'bearerAuth'
          ? { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
          : normalize(definition, namespace, securityNames);
      }
    }
  }

  if (!Object.keys(paths).length) throw new Error(`OpenAPI contract missing for ${service}`);
  return JSON.stringify({ openapi: '3.1.0', info: { title: `MDUC247 ${title} API`, version: '2.0.0' },
    servers: [{ url }], paths, components });
}

export function withOpenApi(service, handleApi) {
  let spec;
  return async (req, res) => {
    if (req.url?.split('?', 1)[0] !== openApiPath) return handleApi(req, res);
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.writeHead(405, { ...headers, Allow: 'GET, HEAD' }).end();
    }
    try {
      const body = await (spec ??= serviceSpec(service));
      return res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
    } catch {
      spec = undefined;
      console.error(`OpenAPI generation failed for ${service}`);
      return res.writeHead(500, headers).end(JSON.stringify({ message: 'OpenAPI specification unavailable' }));
    }
  };
}
