import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoveryContract } from '../src/discovery/contracts.mjs';
import { summarizeWorks, calculateWorkGrowth, selectWorkAgePoint, formatPercent } from '../src/discovery/analytics.mjs';
import { denyOutboundNetwork } from '../scripts/lib/outbound-guard.mjs';

const asOf = '2026-12-02T00:00:00Z';
const scope = { platform: 'douyin', creatorId: 'creator_1', asOf };
const f = (numerator, denominator = '1') => ({ numerator: String(numerator), denominator: String(denominator) });
function row(workId, values = {}, extra = {}) {
  const platform = extra.platform ?? 'douyin', def = discoveryContract.platforms[platform];
  return { platform, creatorId: 'creator_1', workId,
    sourceUrl: `https://${platform === 'xiaohongshu' ? 'xiaohongshu' : platform}.com/video/${workId}`,
    workType: 'video', publishedAt: '2026-11-01T00:00:00Z', observedAt: asOf,
    providerDataAt: asOf, freshness: 'provider_reported',
    ...extra,
    metrics: Object.fromEntries([...def.metricTargets, ...def.unavailableMetrics].map(name => [name,
      def.unavailableMetrics.includes(name) ? { value: null, status: 'unsupported' } :
      Object.hasOwn(values, name) ? { value: values[name], status: 'available' } : { value: null, status: 'not_provided' }])),
  };
}

test('viral outlier statistics are independently recomputable and never call network', () => {
  const guard = denyOutboundNetwork();
  try {
    const r = summarizeWorks([row('a', { plays: '10000' }), row('b', { plays: '10000' }), row('c', { plays: '1000000' })],
      { ...scope, thresholds: { plays: '100000' } });
    const p = r.metrics.plays;
    assert.deepEqual(p.mean, f(340000)); assert.deepEqual(p.median, f(10000));
    assert.deepEqual(p.p25, f(10000)); assert.deepEqual(p.p75, f(505000)); assert.deepEqual(p.p90, f(802000));
    assert.deepEqual(p.top1Share, f(50, 51)); assert.equal(formatPercent(p.top1Share), '98.04%');
    assert.equal(p.thresholdHitCount, 1); assert.deepEqual(p.thresholdHitRate, f(1, 3));
    assert.equal(p.sum, '1020000'); assert.equal(r.comparisons.plays.state, 'insufficient_sample');
    assert.equal(guard.snapshot().fetchAttempts, 0); assert.equal(guard.snapshot().socketAttempts, 0);
  } finally { guard.restore(); }
});

test('empty/unknown, true zero and singleton statistics have distinct denominators', () => {
  const empty = summarizeWorks([], scope); assert.equal(empty.metrics.plays.sum, null);
  assert.equal(empty.metrics.plays.mean, null); assert.equal(empty.likeRates.weighted, null);
  const r = summarizeWorks([row('a', { plays: '0' }), row('b')], { ...scope, thresholds: { plays: '0' } });
  assert.equal(r.metrics.plays.validCount, 1); assert.equal(r.metrics.plays.missingCount, 1);
  assert.deepEqual(r.metrics.plays.median, f(0)); assert.equal(r.metrics.plays.top1Share, null);
  assert.deepEqual(r.metrics.plays.thresholdHitRate, f(1)); assert.equal(r.likeRates.pairedCount, 0);
});

test('exact sums, even median and rates do not round through JS Number', () => {
  const r = summarizeWorks([row('a', { plays: '9007199254740993' }), row('b', { plays: '9007199254740994' })], scope);
  assert.equal(r.metrics.plays.sum, '18014398509481987');
  assert.deepEqual(r.metrics.plays.mean, f('18014398509481987', 2));
  assert.deepEqual(r.metrics.plays.median, f('18014398509481987', 2));
  assert.equal(formatPercent(f(1, 32)), '3.13%'); assert.equal(formatPercent(f(-1, 32)), '-3.13%');
  assert.equal(formatPercent(null), null); assert.throws(() => formatPercent(f(1, 0)));
});

test('weighted and per-work mean like rates use the same valid paired sample and stay separate', () => {
  const r = summarizeWorks([row('a', { plays: '100', likes: '10' }), row('b', { plays: '1000', likes: '20' }),
    row('c', { likes: '999' }), row('d', { plays: '0', likes: '10' })], scope);
  assert.equal(r.likeRates.pairedCount, 2); assert.deepEqual(r.likeRates.weighted, f(3, 110));
  assert.deepEqual(r.likeRates.meanPerWork, f(3, 50));
  assert.equal(formatPercent(r.likeRates.weighted), '2.73%'); assert.equal(formatPercent(r.likeRates.meanPerWork), '6.00%');
});

test('latest snapshot wins without filling missing fields; age/type/window and truncation are explicit', () => {
  const rows = [row('a', { plays: '1' }, { observedAt: '2026-11-30T00:00:00Z', providerDataAt: null, freshness: 'unknown' }),
    row('a', { likes: '2' }), row('image', { plays: '100' }, { workType: 'image' }),
    row('unknown', { plays: '100' }, { workType: 'unknown' }), row('undated', {}, { publishedAt: null }),
    row('old', { plays: '100' }, { publishedAt: '2020-01-01T00:00:00Z' }),
    row('b', { plays: '5' }, { publishedAt: '2026-11-02T00:00:00Z' }),
    row('future', { plays: '20' }, { observedAt: '2026-12-03T00:00:00Z', providerDataAt: null, freshness: 'unknown' })];
  const r = summarizeWorks(rows, { ...scope, maxWorks: 1 });
  assert.equal(r.sampleCount, 1); assert.equal(r.works[0].workId, 'b'); assert.equal(r.availableInWindow, 2);
  assert.equal(r.truncated, true); assert.equal(r.unknownPublicationCount, 1);
  assert.equal(r.excludedOtherTypeCount, 2); assert.equal(r.excludedFutureObservationCount, 1);
  const both = summarizeWorks(rows, scope); assert.equal(both.metrics.plays.validCount, 1);
  assert.equal(both.upstreamCoverage, 'unknown');
});

test('duplicate pages do not inflate sample; mixed identities and conflicting snapshots fail', () => {
  const a = row('a', { plays: '10' });
  assert.equal(summarizeWorks([a, a, { ...a, observedAt: '2026-12-02T00:00:00.000Z' }], scope).sampleCount, 1);
  assert.throws(() => summarizeWorks([a, row('a', { plays: '11' })], scope), /conflicting/);
  assert.throws(() => summarizeWorks([a, row('b', {}, { creatorId: 'other' })], scope), /scope/);
  assert.throws(() => summarizeWorks([row('a', {}, { platform: 'bilibili' })], scope), /scope/);
  assert.throws(() => summarizeWorks([a, row('a', {}, { publishedAt: '2026-11-02T00:00:00Z', observedAt: '2026-12-01T00:00:00Z', providerDataAt: null, freshness: 'unknown' })], scope), /publication/);
});

test('cross-work comparison needs ten mature works and valid values; zero baseline has no percent', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`w${i}`, { plays: String(i + 1) },
    { publishedAt: `2026-11-${String(i + 1).padStart(2, '0')}T00:00:00Z` }));
  const c = summarizeWorks(rows, scope).comparisons.plays;
  assert.deepEqual(c.priorMedian, f(3)); assert.deepEqual(c.recentMedian, f(8));
  assert.deepEqual(c.relativeChange, f(5, 3)); assert.match(c.caveat, /not_daily/);
  const fresh = rows.map(r => ({ ...r, publishedAt: '2026-12-01T00:00:00Z' }));
  assert.equal(summarizeWorks(fresh, scope).comparisons.plays.state, 'insufficient_sample');
  for (let i = 0; i < 5; i++) rows[i].metrics.plays.value = '0';
  assert.equal(summarizeWorks(rows, scope).comparisons.plays.relativeChange, null);
});

test('Xiaohongshu can summarize likes without inventing plays or play-normalized rates', () => {
  const r = summarizeWorks([row('a', { likes: '100' }, { platform: 'xiaohongshu' })], { ...scope, platform: 'xiaohongshu' });
  assert.equal(r.metrics.plays.validCount, 0); assert.equal(r.metrics.plays.sum, null);
  assert.deepEqual(r.metrics.likes.mean, f(100)); assert.equal(r.likeRates.weighted, null);
});

test('growth preserves irregular intervals and negative corrections, never invents daily points', () => {
  const r = calculateWorkGrowth([
    row('a', { plays: '100' }, { observedAt: '2026-11-27T00:00:00Z', providerDataAt: '2026-11-27T00:00:00Z' }),
    row('a', { plays: '400' }, { observedAt: '2026-11-30T00:00:00Z', providerDataAt: '2026-11-30T00:00:00Z' }),
    row('a', { plays: '350' }),
  ], { ...scope, workId: 'a', metric: 'plays' });
  assert.equal(r.points.length, 3); assert.equal(r.intervals.length, 2);
  assert.equal(r.intervals[0].delta, '300'); assert.deepEqual(r.intervals[0].perDayEquivalent, f(100));
  assert.equal(r.intervals[1].delta, '-50'); assert.equal(r.intervals[1].correctionFlag, true);
  assert.deepEqual(r.intervals[1].perDayEquivalent, f(-25));
});

test('growth skips cache/unknown/missing/repeated-provider-time and rejects mixed work cohorts', () => {
  const dataAt = '2026-11-28T00:00:00Z';
  const rows = [row('a', { likes: '10' }, { observedAt: dataAt, providerDataAt: dataAt }),
    row('a', { likes: '20' }, { observedAt: '2026-11-29T00:00:00Z', providerDataAt: dataAt }),
    row('a', { likes: '30' }, { observedAt: '2026-11-30T00:00:00Z', freshness: 'cached', providerDataAt: null }),
    row('a', { likes: '40' }, { observedAt: '2026-12-01T00:00:00Z', freshness: 'unknown', providerDataAt: null }), row('a')];
  const r = calculateWorkGrowth(rows, { ...scope, workId: 'a', metric: 'likes' });
  assert.equal(r.points.length, 1); assert.equal(r.state, 'accumulating'); assert.equal(r.skipped.length, 4);
  assert.throws(() => calculateWorkGrowth([row('a'), row('b')], { ...scope, workId: 'a', metric: 'plays' }), /cohort/);
  const x = calculateWorkGrowth([row('a', {}, { platform: 'xiaohongshu' })], { ...scope, platform: 'xiaohongshu', workId: 'a', metric: 'plays' });
  assert.equal(x.state, 'unsupported'); assert.equal(x.intervals.length, 0);
});

test('old first-day snapshots do not become mature just because asOf advances', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`w${i}`, { plays: String(i + 1) },
    { publishedAt: '2026-11-01T00:00:00Z', observedAt: '2026-11-02T00:00:00Z', providerDataAt: '2026-11-02T00:00:00Z' }));
  assert.equal(summarizeWorks(rows, scope).comparisons.plays.state, 'insufficient_sample');
});

test('D7 selects nearest actual point, earlier on a tie; missing history cannot be backfilled', () => {
  const rows = [
    row('a', { plays: '10' }, { observedAt: '2026-11-07T12:00:00Z', providerDataAt: '2026-11-07T12:00:00Z' }),
    row('a', { plays: '20' }, { observedAt: '2026-11-08T12:00:00Z', providerDataAt: '2026-11-08T12:00:00Z' }), row('a', { plays: '100' }),
  ];
  const opts = { ...scope, workId: 'a', metric: 'plays' };
  const selected = selectWorkAgePoint(rows, opts);
  assert.equal(selected.state, 'observed_age_point'); assert.equal(selected.point.value, '10');
  assert.equal(selected.point.offsetMilliseconds, -12 * 3600000);
  assert.equal(selectWorkAgePoint([rows[2]], opts).state, 'missing_age_point');
  assert.equal(selectWorkAgePoint(rows, { ...opts, toleranceHours: 11 }).point, null);
  assert.equal(selectWorkAgePoint(rows, { ...opts, asOf: '2026-11-06T00:00:00Z' }).point, null);
  assert.equal(selectWorkAgePoint(rows.map(r => ({ ...r, freshness: 'cached' })), opts).point, null);
});
