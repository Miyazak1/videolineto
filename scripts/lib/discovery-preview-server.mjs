import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { buildDiscoveryResults } from '../../src/discovery/results.mjs';
import { discoveryPreviewFixture } from './discovery-preview-fixture.mjs';

export async function startDiscoveryPreview({ outDir }) {
  if (!path.isAbsolute(outDir)) throw new TypeError('absolute new outDir required');
  // Only the built-in synthetic fixture can enter this unauthenticated loopback preview.
  const document = buildDiscoveryResults(discoveryPreviewFixture());
  await fs.mkdir(outDir);
  const assets = new Map();
  for (const [route, file, mime] of [['/', 'index.html', 'text/html'], ['/app.js', 'app.js', 'text/javascript'], ['/style.css', 'style.css', 'text/css']]) {
    const content = await fs.readFile(new URL(`../../src/discovery-preview/${file}`, import.meta.url));
    await fs.writeFile(path.join(outDir, file), content, { flag: 'wx' });
    assets.set(route, { content, mime: `${mime}; charset=utf-8` });
  }
  const json = JSON.stringify(document);
  await fs.writeFile(path.join(outDir, 'data.json'), json, { flag: 'wx' });
  assets.set('/data.json', { content: json, mime: 'application/json; charset=utf-8' });
  let origin, closed = false;
  const server = http.createServer((req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" };
    const send = (status, body, mime = 'text/plain; charset=utf-8') => { res.writeHead(status, { ...headers, 'Content-Type': mime }); res.end(req.method === 'HEAD' ? undefined : body); };
    if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin) ||
        req.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Loopback preview only');
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Read only');
    // Exact paths only, never serve outDir or arbitrary workspace files.
    const asset = assets.get(req.url);
    if (!asset) return send(404, 'Not found');
    send(200, asset.content, asset.mime);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  const statusFile = path.join(outDir, 'status.json');
  const status = { kind: 'isolated-discovery-preview', pid: process.pid, origin, state: 'ready',
    syntheticOnly: true, actualPaidCalls: 0, existingDemoChanged: false, startedAt: new Date().toISOString(), outDir };
  await fs.writeFile(statusFile, JSON.stringify(status, null, 2), { flag: 'wx' });
  const close = async () => {
    if (closed) return; closed = true; clearInterval(timer);
    await new Promise(resolve => server.close(resolve));
    await fs.writeFile(statusFile, JSON.stringify({ ...status, state: 'stopped', stoppedAt: new Date().toISOString() }, null, 2));
  };
  const timer = setInterval(() => { fs.stat(path.join(outDir, 'stop.request')).then(close).catch(() => {}); }, 1000);
  return { origin, outDir, close, document };
}
