import fs from 'node:fs/promises';
import path from 'node:path';
import { hash } from '../src/discovery/candidates.mjs';
const [out, ...inputs] = process.argv.slice(2);
if (!out || !path.isAbsolute(out) || inputs.length < 1 || inputs.length > 5) throw new Error('new absolute output and bounded capture files required');
const samples = [], sourceRuns = [], ids = new Set();
for (const file of inputs) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (data.version !== 'douyin-browser-capture.2') throw new Error('capture version mismatch');
  sourceRuns.push({ file, digest: hash(data), finishedAt: data.finishedAt ?? null,
    ignoredUnfinishedSamples: data.samples.filter(s => !s.finishedAt).map(s => s.seedWorkId) });
  for (const sample of data.samples.filter(s => s.finishedAt)) {
    if (ids.has(sample.seedWorkId)) throw new Error('duplicate seed requires explicit reconciliation');
    ids.add(sample.seedWorkId); samples.push(sample);
  }
}
if (samples.length > 5 || samples.length < 1) throw new Error('bounded samples required');
const report = { version: 'douyin-browser-capture.2', sourceKind: 'live_browser', sourceRuns, samples,
  finishedAt: samples.map(s => s.finishedAt).sort().at(-1), paidCalls: 0, platformAcceptance: 'not_verified', businessWrites: 0 };
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ completedSamples: samples.length, works: samples.reduce((n, s) => n + s.works.length, 0), out }));
