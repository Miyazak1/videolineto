import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoveryContract } from '../src/discovery/contracts.mjs';
import { buildVerificationPlan, estimateMicrousd, validateObservation } from '../src/discovery/verification-plan.mjs';
import { denyOutboundNetwork } from '../scripts/lib/outbound-guard.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const input = { platform: 'douyin', keywords: ['本科申请', ' 本科申请 '], searchPages: 1,
  creatorLimit: 2, workLimit: 3, maxCalls: 20 };
const observation = (platform = 'douyin') => ({ platform, creatorId: 'creator_1', workId: 'work_1',
  sourceUrl: `https://${platform === 'xiaohongshu' ? 'xiaohongshu' : platform}.com/video/1`,
  publishedAt: '2026-11-30T00:00:00Z', observedAt: '2026-12-02T00:00:00Z',
  providerDataAt: null, freshness: 'unknown',
  metrics: Object.fromEntries([...discoveryContract.platforms[platform].metricTargets,
    ...discoveryContract.platforms[platform].unavailableMetrics].map(name =>
    [name, { value: null, status: name === 'plays' && platform === 'xiaohongshu' ? 'unsupported' : 'not_provided' }])),
});

test('offline plan accounts for both searches and two work observations, never enables dispatch', () => {
  const guard = denyOutboundNetwork();
  try {
    const p = buildVerificationPlan(input);
    assert.equal(p.ceilingCalls, 20); assert.equal(p.fitsCallLimit, true);
    assert.equal(p.liveReady, false); assert.equal(p.actualPaidCalls, 0);
    assert.equal(p.slots.detail, 12); assert.equal(p.slots.statistics, 2);
    assert.equal(p.actions.find(a => a.name === 'searchWorks').method, 'POST');
    assert.deepEqual(guard.snapshot(), { policy: 'deny-client-tcp-and-fetch', socketAttempts: 0, fetchAttempts: 0 });
  } finally { guard.restore(); }
});
test('ceilings reject silent overflow and ambiguous inputs, retain nonfitting plan warning', () => {
  const p = buildVerificationPlan({ ...input, maxCalls: 19 });
  assert.equal(p.fitsCallLimit, false); assert.ok(p.blockers.includes('plan_exceeds_call_limit'));
  for (const change of [{ platform: 'tiktok' }, { searchPages: 0 }, { keywords: [' '] },
    { workLimit: 1.2 }, { apiKey: 'do-not-accept-credentials' }, { maxCalls: Infinity }])
    assert.throws(() => buildVerificationPlan({ ...input, ...change }));
  assert.equal(buildVerificationPlan({ ...input, platform: 'bilibili' }).ceilingCalls, 18);
});
test('prices are endpoint-specific exact microUSD and never authorization', () => {
  const p = buildVerificationPlan(input);
  assert.throws(() => estimateMicrousd(p, {}), /missing exact price/);
  const rates = Object.fromEntries(Object.keys(p.slots).map(k => [k, '9007199254740993']));
  const estimate = estimateMicrousd(p, rates);
  assert.equal(estimate.ceilingAmount, '180143985094819860');
  assert.match(estimate.kind, /not_billing_authorization/);
  assert.throws(() => estimateMicrousd(p, { ...rates, detail: 1 }));
});
test('observations distinguish absent, zero and exact large counters', () => {
  const row = observation(); row.metrics.likes = { status: 'available', value: '0' };
  row.metrics.plays = { status: 'available', value: '9007199254740993' };
  const saved = validateObservation(row);
  assert.equal(saved.metrics.comments.value, null);
  assert.equal(saved.metrics.likes.value, '0'); assert.equal(saved.metrics.plays.value, '9007199254740993');
  saved.metrics.likes.value = '3'; assert.equal(row.metrics.likes.value, '0');
  for (const value of [0, 9007199254740992, '-1', '1.5', '9223372036854775808', '01']) {
    assert.throws(() => validateObservation({ ...row, metrics: { ...row.metrics, likes: { status: 'available', value } } }));
  }
});
test('unsupported play counts cannot leak into Xiaohongshu metrics', () => {
  const row = observation('xiaohongshu'); assert.ok(validateObservation(row));
  for (const status of ['available', 'not_provided']) {
    row.metrics.plays = { status, value: status === 'available' ? '0' : null };
    assert.throws(() => validateObservation(row), /unsupported/);
  }
});
test('source/time/schema evidence must be valid; fake dates and host suffixes fail', () => {
  const row = observation();
  for (const change of [{ publishedAt: '2027-01-01T00:00:00Z' },
    { publishedAt: '2026-02-30T00:00:00Z' }, { observedAt: 'yesterday' },
    { providerDataAt: '2027-01-01T00:00:00Z' }, { freshness: 'provider_reported' },
    { sourceUrl: 'https://douyin.com.attacker.example/video/1' },
    { sourceUrl: 'https://secret@douyin.com/video/1' }, { unexpected: true }, { metrics: {} }])
    assert.throws(() => validateObservation({ ...row, ...change }));
});

test('CLI produces only offline evidence and refuses to overwrite prior results', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-discovery-r0-'));
  const config = path.join(root, 'config.json'), out = path.join(root, 'evidence');
  await fs.writeFile(config, JSON.stringify(input));
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/prepare-discovery-verification.mjs', import.meta.url)),
    '--config', config, '--out-dir', out], { encoding: 'utf8' });
  const first = run(); assert.equal(first.status, 0, first.stderr);
  const reportPath = path.join(out, 'report-template.json');
  const reportText = await fs.readFile(reportPath, 'utf8'), report = JSON.parse(reportText);
  assert.equal(report.mode, 'not_run'); assert.equal(report.paidCalls, 0);
  assert.equal(report.network.fetchAttempts, 0); assert.equal(report.network.socketAttempts, 0);
  assert.notEqual(run().status, 0); assert.equal(await fs.readFile(reportPath, 'utf8'), reportText);
});
