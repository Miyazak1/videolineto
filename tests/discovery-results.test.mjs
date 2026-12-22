import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { buildDiscoveryResults } from '../src/discovery/results.mjs';
import { discoveryPreviewFixture } from '../scripts/lib/discovery-preview-fixture.mjs';
import { startDiscoveryPreview } from '../scripts/lib/discovery-preview-server.mjs';
import { denyOutboundNetwork } from '../scripts/lib/outbound-guard.mjs';

test('read model joins matching and per-work stats by scoped identity without external access', () => {
  const guard = denyOutboundNetwork();
  try {
    const d = buildDiscoveryResults(discoveryPreviewFixture());
    assert.equal(d.sourceKind, 'synthetic'); assert.equal(d.queries.length, 3);
    const q = d.queries[0], a = q.candidates.find(c => c.creatorId === 'a_profile');
    assert.equal(a.summary.sampleCount, 10); assert.equal(a.match.state, 'matched_profile');
    assert.ok(a.summary.works.every(w => w.title && w.growth.plays.state === 'interval_growth'));
    assert.ok(a.summary.works.every(w => w.agePoints[7].state === 'missing_age_point'));
    const xhs = q.candidates.find(c => c.platform === 'xiaohongshu');
    assert.equal(xhs.summary.metrics.plays.sum, null); assert.equal(xhs.summary.works[0].growth.plays.state, 'unsupported');
    const zero = q.candidates.find(c => c.creatorId === 'g_profile'); assert.equal(zero.summary.metrics.plays.sum, '0');
    const none = q.candidates.find(c => c.creatorId === 'd_synonym'); assert.equal(none.dataState, 'not_collected');
    assert.equal(none.summary.metrics.plays.sum, null);
    const cached = q.candidates.find(c => c.creatorId === 'c_same_name'); assert.ok(cached.flags.includes('cached_observations'));
    assert.equal(cached.summary.works[0].growth.plays.state, 'accumulating');
    assert.equal(guard.snapshot().fetchAttempts, 0); assert.equal(guard.snapshot().socketAttempts, 0);
  } finally { guard.restore(); }
});

test('foreign project/query/owner observations cannot be joined into another candidate', () => {
  for (const mutate of [f => { f.observations[0].scope = { ...f.observations[0].scope, projectId: 'foreign' }; },
    f => { f.observations[0].scope = { ...f.observations[0].scope, queryId: 'foreign' }; },
    f => { f.observations[0].observation.creatorId = 'unknown_owner'; },
    f => { f.dataset.queries[1].input.scope = { ...f.dataset.queries[1].input.scope, projectId: 'foreign' }; }]) {
    const fixture = discoveryPreviewFixture(); mutate(fixture); assert.throws(() => buildDiscoveryResults(fixture));
  }
});

test('conflicting work attribution remains visible but cannot enter performance statistics', () => {
  const f = discoveryPreviewFixture(), q = f.dataset.queries[0];
  const hit = q.input.hits.find(h => h.creatorId === 'a_profile' && h.work);
  q.input.hits.push({ ...hit, hitId: 'foreign_claim', creatorId: 'conflicting_owner', creatorUrl: 'https://www.douyin.com/user/conflicting_owner' });
  const c = buildDiscoveryResults(f).queries[0].candidates.find(c => c.creatorId === 'a_profile');
  assert.ok(c.flags.includes('work_owner_conflict')); assert.equal(c.summary.sampleCount, 9);
  assert.ok(!c.summary.works.some(w => w.workId === hit.work.id));
});

test('isolated HTTP server is read-only, exact-path, loopback-only and has no host/data filesystem API', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-discovery-preview-'));
  const server = await startDiscoveryPreview({ outDir: path.join(root, 'preview') }); t.after(() => server.close());
  const response = await fetch(server.origin); assert.equal(response.status, 200);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await (await fetch(`${server.origin}/data.json`)).json()).sourceKind, 'synthetic');
  assert.equal((await fetch(`${server.origin}/data.json`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${server.origin}/status.json`)).status, 404);
  assert.equal((await fetch(`${server.origin}/data.json?file=private`)).status, 404);
  assert.equal((await fetch(`${server.origin}/data.json`, { headers: { Origin: 'https://foreign.example' } })).status, 403);
  await assert.rejects(startDiscoveryPreview({ outDir: path.join(root, 'preview') }));
});
