import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { scanWithClamAv } from '../services/identity-service/src/services/clam-scanner.service.js';
const run = promisify(execFile);
const project = process.env.COMPOSE_PROJECT_NAME || 'backend-v2-dev';
const duration = Number(process.env.MEASURE_SECONDS || 60);
if (!Number.isFinite(duration) || duration < 5 || duration > 3600) throw Error('MEASURE_SECONDS must be 5..3600');
const exercise = process.argv.includes('--exercise');
const samples = []; let requests = 0, scans = 0, failures = 0;
function mib(value) {
  const match = /^([\d.]+)([KMGT]?i?B)$/.exec(value.trim());
  if (!match) throw Error('Unknown Docker memory unit: ' + value);
  const scale = { B: 1 / 1048576, kB: 1000 / 1048576, KB: 1000 / 1048576, KiB: 1 / 1024,
    MB: 1e6 / 1048576, MiB: 1, GB: 1e9 / 1048576, GiB: 1024, TB: 1e12 / 1048576, TiB: 1048576 };
  return Number(match[1]) * scale[match[2]];
}
const { stdout } = await run('docker', ['ps', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.Names}}']);
const names = stdout.trim().split(/\r?\n/).filter(Boolean);
if (!names.length) throw Error('No running containers found for ' + project);
const end = Date.now() + duration * 1000;
const urls = ['http://127.0.0.1:5102/api/v2/products?limit=20', 'http://127.0.0.1:5102/api/v2/categories',
  'http://127.0.0.1:5105/api/v2/promotions/active'];
const load = exercise ? (async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  while (Date.now() < end) {
    for (const url of urls) {
      try { const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        await response.arrayBuffer(); requests++; if (!response.ok) failures++;
      } catch { failures++; }
    }
    try { await scanWithClamAv(png, { host: '127.0.0.1', port: Number(process.env.CLAMAV_PORT || 3311) }); scans++; }
    catch { failures++; }
    await new Promise(r => setTimeout(r, 500));
  }
})() : Promise.resolve();
do {
  const { stdout: stats } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}', ...names]);
  const containers = stats.trim().split(/\r?\n/).filter(Boolean).map(line => {
    const row = JSON.parse(line); return { name: row.Name, memoryMiB: mib(row.MemUsage.split('/')[0]), cpuPercent: Number(row.CPUPerc.replace('%', '')) };
  });
  const totalMiB = containers.reduce((n, c) => n + c.memoryMiB, 0);
  samples.push({ at: new Date().toISOString(), totalMiB, containers });
  console.log(`sample ${samples.length}: ${totalMiB.toFixed(1)} MiB`);
  if (Date.now() < end) await new Promise(r => setTimeout(r, 3000));
} while (Date.now() < end);
await load;
const output = { project, exercise, requestedSeconds: duration, requests, scans, failures,
  averageMiB: samples.reduce((n, s) => n + s.totalMiB, 0) / samples.length,
  peakMiB: Math.max(...samples.map(s => s.totalMiB)), samples };
const directory = new URL('../../.tmp/', import.meta.url); await mkdir(directory, { recursive: true });
const path = new URL(exercise ? 'kafka-demo-active.json' : 'kafka-demo-idle.json', directory);
await writeFile(path, JSON.stringify(output, null, 2));
console.log(JSON.stringify({ ...output, samples: undefined, artifact: path.pathname }, null, 2));
