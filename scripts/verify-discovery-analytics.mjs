import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { summarizeWorks, calculateWorkGrowth, formatPercent } from '../src/discovery/analytics.mjs';
import { denyOutboundNetwork } from './lib/outbound-guard.mjs';

const guard = denyOutboundNetwork();
try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--out-dir') throw new Error('--out-dir <new directory> required');
  const asOf = '2026-12-02T00:00:00Z', scope = { platform: 'douyin', creatorId: 'synthetic_creator', asOf };
  const make = (workId, plays, observedAt = asOf) => ({ platform: 'douyin', creatorId: scope.creatorId, workId,
    sourceUrl: `https://www.douyin.com/video/${workId}`, workType: 'video',
    publishedAt: '2026-11-01T00:00:00Z', observedAt, providerDataAt: observedAt, freshness: 'provider_reported',
    metrics: Object.fromEntries(['plays', 'likes', 'comments', 'favorites', 'shares'].map(name => [name,
      name === 'plays' ? { value: plays, status: 'available' } : { value: null, status: 'not_provided' }])) });
  const summary = summarizeWorks([make('synthetic_a', '10000'), make('synthetic_b', '10000'), make('synthetic_c', '1000000')], scope);
  const growth = calculateWorkGrowth([make('synthetic_a', '100', '2026-11-29T00:00:00Z'), make('synthetic_a', '400')],
    { ...scope, workId: 'synthetic_a', metric: 'plays' });
  assert.equal(summary.metrics.plays.mean.numerator, '340000');
  assert.equal(summary.metrics.plays.median.numerator, '10000');
  assert.equal(growth.intervals[0].delta, '300');
  const report = { sourceKind: 'synthetic_only', platformVerified: false, actualPaidCalls: 0,
    network: guard.snapshot(), exampleDisplay: { meanPlays: '340000', medianPlays: '10000',
      top1Share: formatPercent(summary.metrics.plays.top1Share) }, summary, growth };
  const out = path.resolve(args[1]); await fs.mkdir(out);
  await fs.writeFile(path.join(out, 'analytics-report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ sourceKind: report.sourceKind, platformVerified: false, actualPaidCalls: 0,
    network: report.network, exampleDisplay: report.exampleDisplay, outDir: out }));
} finally { guard.restore(); }
