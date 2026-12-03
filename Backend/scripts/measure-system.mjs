// Local sizing audit. Includes existing backend containers and isolated sizing-* helpers.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { scanWithClamAv } from '../services/identity-service/src/services/clam-scanner.service.js';

const run = promisify(execFile);
const phase = process.argv[2] || 'idle';
if (!['idle', 'active', 'reload'].includes(phase)) throw Error('Expected idle, active or reload');
const seconds = Number(process.env.MEASURE_SECONDS || 60);
if (!Number.isFinite(seconds) || seconds < 10 || seconds > 3600) throw Error('MEASURE_SECONDS must be 10..3600');
const project = process.env.COMPOSE_PROJECT_NAME || 'backend-v2-dev';
async function docker(...args) { return (await run('docker', args, { maxBuffer: 4 * 1024 * 1024 })).stdout.trim(); }
const names = (await docker('ps', '--format', '{{.Names}}')).split(/\r?\n/)
  .filter(n => n.startsWith(`${project}-`) || n.startsWith('sizing-'));
if (!names.length) throw Error('No audit containers running');
function memoryMiB(value) {
  const match = /^([\d.]+)(B|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)$/.exec(value.trim());
  if (!match) throw Error(`Unknown memory: ${value}`);
  return Number(match[1]) * ({ B: 1 / 1048576, kB: 1000 / 1048576, KB: 1000 / 1048576,
    KiB: 1 / 1024, MB: 1e6 / 1048576, MiB: 1, GB: 1e9 / 1048576, GiB: 1024,
    TB: 1e12 / 1048576, TiB: 1048576 })[match[2]];
}
const samples = [], counters = { requests: 0, scans: 0, failures: 0 };
const started = Date.now(), end = started + seconds * 1000;
let stopLoad = false;
const load = phase === 'active' ? (async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const urls = ['http://127.0.0.1:18080/', 'http://127.0.0.1:5102/api/v2/products?limit=20',
    'http://127.0.0.1:5102/api/v2/categories', 'http://127.0.0.1:5105/api/v2/promotions/active'];
  while (!stopLoad && Date.now() < end) {
    for (const url of urls) {
      try { const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        await response.arrayBuffer(); counters.requests++; if (!response.ok) counters.failures++;
      } catch { counters.failures++; }
    }
    try { await scanWithClamAv(png, { host: '127.0.0.1', port: 3311 }); counters.scans++; }
    catch { counters.failures++; }
    await new Promise(r => setTimeout(r, 500));
  }
})() : Promise.resolve();
let reloadResponse;
try {
  do {
    const rows = (await docker('stats', '--no-stream', '--format', '{{json .}}', ...names))
      .split(/\r?\n/).filter(Boolean).map(line => {
        const row = JSON.parse(line);
        return { name: row.Name, memoryMiB: memoryMiB(row.MemUsage.split('/')[0]),
          cpuPercent: Number(row.CPUPerc.replace('%', '')) };
      });
    samples.push({ at: new Date().toISOString(), totalMiB: rows.reduce((n, c) => n + c.memoryMiB, 0),
      cpuPercent: rows.reduce((n, c) => n + c.cpuPercent, 0), containers: rows });
    if (phase === 'reload' && samples.length === 1) {
      // Reload existing signatures, without downloading or changing scanner settings.
      reloadResponse = await new Promise((resolve, reject) => {
        const socket = net.connect(3311, '127.0.0.1', () => socket.write('zRELOAD\0'));
        socket.setTimeout(10000);
        socket.once('data', data => { resolve(data.toString().replace(/\0/g, '')); socket.end(); });
        socket.once('timeout', () => socket.destroy(Error('ClamAV reload response timeout')));
        socket.once('error', reject);
      });
    }
  } while (Date.now() < end);
} finally { stopLoad = true; await load; }
const average = values => values.reduce((a, b) => a + b, 0) / values.length;
const summary = { phase, project, startedAt: new Date(started).toISOString(), elapsedSeconds: (Date.now() - started) / 1000,
  sampleCount: samples.length, ...counters, reloadResponse,
  averageMiB: average(samples.map(s => s.totalMiB)), peakMiB: Math.max(...samples.map(s => s.totalMiB)),
  averageCPUPercent: average(samples.map(s => s.cpuPercent)), peakCPUPercent: Math.max(...samples.map(s => s.cpuPercent)),
  containers: names.map(name => {
    const rows = samples.flatMap(s => s.containers.filter(c => c.name === name));
    return { name, averageMiB: average(rows.map(c => c.memoryMiB)), peakMiB: Math.max(...rows.map(c => c.memoryMiB)),
      averageCPUPercent: average(rows.map(c => c.cpuPercent)), peakCPUPercent: Math.max(...rows.map(c => c.cpuPercent)) };
  }) };
const directory = new URL('../../.tmp/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL(`system-sizing-${phase}.json`, directory), JSON.stringify({ ...summary, samples }, null, 2));
console.log(JSON.stringify(summary, null, 2));
