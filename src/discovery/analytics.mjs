import { discoveryContract } from './contracts.mjs';
import { validateObservation } from './verification-plan.mjs';

export const analyticsVersion = 'creator-analytics.1';
const DAY = 86400000;
const fail = message => { throw new TypeError(message); };
const gcd = (a, b) => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a; };
const fraction = (a, b = 1n) => {
  if (b === 0n) return null;
  if (b < 0n) { a = -a; b = -b; }
  const d = gcd(a, b);
  return { numerator: (a / d).toString(), denominator: (b / d).toString() };
};
const integer = v => {
  if (typeof v !== 'string' || !/^(0|[1-9][0-9]*)$/.test(v)) fail('exact nonnegative integer required');
  return BigInt(v);
};
const utc = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)) fail('UTC timestamp required');
  return Date.parse(value);
};
const canonical = v => JSON.stringify(v, (_k, val) => val && !Array.isArray(val) && typeof val === 'object'
  ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val);
function checkedRows(rows, { platform, creatorId }) {
  if (!Object.hasOwn(discoveryContract.platforms, platform) || typeof creatorId !== 'string' || !creatorId) fail('explicit creator scope required');
  if (!Array.isArray(rows) || rows.length > 10000) fail('bounded observations required');
  const unique = new Map();
  for (const input of rows) {
    const row = validateObservation(input);
    if (row.platform !== platform || row.creatorId !== creatorId) fail('mixed creator/platform scope');
    row.workType ??= 'unknown';
    row.observedAt = new Date(row.observedAt).toISOString();
    if (row.publishedAt !== null) row.publishedAt = new Date(row.publishedAt).toISOString();
    if (row.providerDataAt !== null) row.providerDataAt = new Date(row.providerDataAt).toISOString();
    const key = `${row.workId}:${utc(row.observedAt)}`;
    if (unique.has(key) && canonical(unique.get(key)) !== canonical(row)) fail('conflicting same-time snapshot');
    unique.set(key, row);
  }
  const publications = new Map();
  for (const row of unique.values()) if (row.publishedAt !== null) {
    if (publications.has(row.workId) && publications.get(row.workId) !== utc(row.publishedAt)) fail('conflicting publication time');
    publications.set(row.workId, utc(row.publishedAt));
  }
  return [...unique.values()].sort((a, b) => utc(a.observedAt) - utc(b.observedAt) || a.workId.localeCompare(b.workId));
}
const quantile = (sorted, pct) => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * pct, lo = Math.floor(pos / 100), rem = BigInt(pos % 100);
  return fraction(sorted[lo] * (100n - rem) + sorted[Math.min(lo + 1, sorted.length - 1)] * rem, 100n);
};

export function formatPercent(value, places = 2) {
  if (value === null) return null;
  if (!Number.isInteger(places) || places < 0 || places > 6) fail('invalid decimal places');
  if (!value || typeof value.numerator !== 'string' || !/^-?(0|[1-9][0-9]*)$/.test(value.numerator)) fail('invalid fraction');
  const n = BigInt(value.numerator), d = integer(value.denominator);
  if (d === 0n) fail('invalid denominator');
  const scale = 10n ** BigInt(places), abs = n < 0n ? -n : n;
  let rounded = abs * 100n * scale / d;
  if ((abs * 100n * scale % d) * 2n >= d) rounded++;
  const sign = n < 0n && rounded !== 0n ? '-' : '';
  return `${sign}${rounded / scale}${places ? '.' + String(rounded % scale).padStart(places, '0') : ''}%`;
}

function summarizeMetric(rows, metric, threshold) {
  const values = rows.filter(r => r.metrics[metric].status === 'available').map(r => integer(r.metrics[metric].value))
    .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const n = values.length, sum = values.reduce((a, b) => a + b, 0n);
  const cutoff = threshold === undefined ? null : integer(threshold);
  const hitCount = cutoff === null ? null : values.filter(v => v >= cutoff).length;
  return { validCount: n, missingCount: rows.length - n, sum: n ? sum.toString() : null,
    mean: n ? fraction(sum, BigInt(n)) : null, median: quantile(values, 50),
    p25: quantile(values, 25), p75: quantile(values, 75), p90: quantile(values, 90),
    max: n ? values[n - 1].toString() : null,
    top1Share: n ? fraction(values[n - 1], sum) : null,
    top3Share: n ? fraction(values.slice(-3).reduce((a, b) => a + b, 0n), sum) : null,
    threshold: cutoff?.toString() ?? null, thresholdHitCount: hitCount,
    thresholdHitRate: n && hitCount !== null ? fraction(BigInt(hitCount), BigInt(n)) : null };
}

export function summarizeWorks(rows, { platform, creatorId, asOf, workType = 'video', windowDays = 90,
  maxWorks = 30, matureDays = 7, thresholds = {} }) {
  const now = utc(asOf);
  if (!['video', 'image', 'unknown'].includes(workType)) fail('explicit work type required');
  for (const [n, limit] of [[windowDays, 3650], [maxWorks, 1000], [matureDays, 3650]])
    if (!Number.isSafeInteger(n) || n < 1 || n > limit) fail('invalid sample limits');
  const all = checkedRows(rows, { platform, creatorId }), latest = new Map();
  const names = [...discoveryContract.platforms[platform].metricTargets, ...discoveryContract.platforms[platform].unavailableMetrics];
  if (!thresholds || Object.getPrototypeOf(thresholds) !== Object.prototype || Object.keys(thresholds).some(k => !names.includes(k))) fail('unknown metric threshold');
  for (const value of Object.values(thresholds)) integer(value);
  for (const row of all) if (utc(row.observedAt) <= now) latest.set(row.workId, row);
  const candidates = [...latest.values()].filter(r => r.workType === workType && r.publishedAt !== null &&
    utc(r.publishedAt) <= now && utc(r.publishedAt) >= now - windowDays * DAY)
    .sort((a, b) => utc(b.publishedAt) - utc(a.publishedAt) || a.workId.localeCompare(b.workId));
  const sample = candidates.slice(0, maxWorks);
  const metrics = Object.fromEntries(names.map(name => [name, summarizeMetric(sample, name, thresholds[name])]));
  const paired = sample.filter(r => r.metrics.plays?.status === 'available' && integer(r.metrics.plays.value) > 0n && r.metrics.likes.status === 'available');
  const weightedLikeRate = paired.length ? fraction(paired.reduce((s, r) => s + integer(r.metrics.likes.value), 0n),
    paired.reduce((s, r) => s + integer(r.metrics.plays.value), 0n)) : null;
  let ratioSum = { numerator: '0', denominator: '1' };
  for (const r of paired) {
    const a = BigInt(ratioSum.numerator), b = BigInt(ratioSum.denominator);
    const n = integer(r.metrics.likes.value), d = integer(r.metrics.plays.value);
    ratioSum = fraction(a * d + n * b, b * d);
  }
  const meanWorkLikeRate = paired.length ? fraction(BigInt(ratioSum.numerator), BigInt(ratioSum.denominator) * BigInt(paired.length)) : null;
  // A work does not become mature merely because an old snapshot was read later.
  const mature = sample.filter(r => r.freshness !== 'cached' &&
    utc(r.providerDataAt ?? r.observedAt) - utc(r.publishedAt) >= matureDays * DAY);
  const comparisons = Object.fromEntries(names.map(name => {
    // Compare the latest ten mature works, split chronologically into two groups of five.
    const selected = mature.slice(0, 10).reverse();
    const prior = selected.slice(0, 5), recent = selected.slice(5);
    const before = summarizeMetric(prior, name), after = summarizeMetric(recent, name);
    const enough = selected.length === 10 && before.validCount === 5 && after.validCount === 5;
    let relativeChange = null;
    if (enough && BigInt(before.median.numerator) !== 0n) {
      const a = BigInt(before.median.numerator), b = BigInt(before.median.denominator);
      const c = BigInt(after.median.numerator), d = BigInt(after.median.denominator);
      relativeChange = fraction(c * b - a * d, d * a);
    }
    return [name, { state: enough ? 'cross_work_comparison' : 'insufficient_sample',
      priorWorkIds: enough ? prior.map(r => r.workId) : [], recentWorkIds: enough ? recent.map(r => r.workId) : [],
      priorMedian: enough ? before.median : null, recentMedian: enough ? after.median : null,
      relativeChange, caveat: 'different_work_ages_not_daily_growth' }];
  }));
  return { version: analyticsVersion, scope: { platform, creatorId }, asOf, workType,
    windowDays, maxWorks, sampleCount: sample.length, availableInWindow: candidates.length,
    truncated: candidates.length > maxWorks, upstreamCoverage: 'unknown',
    unknownPublicationCount: [...latest.values()].filter(r => r.publishedAt === null).length,
    excludedOtherTypeCount: [...latest.values()].filter(r => r.workType !== workType).length,
    excludedFutureObservationCount: all.filter(r => utc(r.observedAt) > now).length,
    works: sample.map(r => ({ workId: r.workId, sourceUrl: r.sourceUrl, publishedAt: r.publishedAt,
      observedAt: r.observedAt, freshness: r.freshness, metrics: r.metrics })),
    metrics, likeRates: { pairedCount: paired.length, weighted: weightedLikeRate, meanPerWork: meanWorkLikeRate },
    comparisons, caveats: ['cumulative_values_have_different_exposure_ages',
      'unknown_source_freshness_limits_cross_work_comparison',
      ...(workType === 'unknown' ? ['unknown_work_types_may_be_mixed'] : [])] };
}

export function selectWorkAgePoint(rows, { platform, creatorId, workId, metric, asOf, day = 7, toleranceHours = 12 }) {
  const end = utc(asOf), p = discoveryContract.platforms[platform];
  if (!p || ![...p.metricTargets, ...p.unavailableMetrics].includes(metric)) fail('unknown metric');
  if (![1, 3, 7].includes(day) || !Number.isInteger(toleranceHours) || toleranceHours < 0 || toleranceHours > 24) fail('invalid age window');
  const all = checkedRows(rows, { platform, creatorId });
  if (all.some(r => r.workId !== workId)) fail('fixed single-work cohort required');
  const publication = all.find(r => r.publishedAt !== null)?.publishedAt ?? null;
  const target = publication === null ? null : utc(publication) + day * DAY;
  const candidates = target === null ? [] : all.filter(r => utc(r.observedAt) <= end &&
    r.freshness === 'provider_reported' && r.providerDataAt !== null &&
    r.metrics[metric].status === 'available' && utc(r.providerDataAt) >= utc(publication) &&
    Math.abs(utc(r.providerDataAt) - target) <= toleranceHours * 3600000)
    .sort((a, b) => Math.abs(utc(a.providerDataAt) - target) - Math.abs(utc(b.providerDataAt) - target) ||
      utc(a.providerDataAt) - utc(b.providerDataAt) || utc(a.observedAt) - utc(b.observedAt));
  const pick = candidates[0];
  return { version: analyticsVersion, scope: { platform, creatorId, workId }, metric, asOf,
    day, toleranceHours, targetAt: target === null ? null : new Date(target).toISOString(),
    state: p.unavailableMetrics.includes(metric) ? 'unsupported' : pick ? 'observed_age_point' : 'missing_age_point',
    point: pick ? { observedAt: pick.observedAt, dataAt: pick.providerDataAt, value: pick.metrics[metric].value,
      offsetMilliseconds: utc(pick.providerDataAt) - target } : null,
    caveat: 'no_historical_backfill_provider_data_time_required' };
}

export function calculateWorkGrowth(rows, { platform, creatorId, workId, metric, asOf }) {
  const end = utc(asOf), p = discoveryContract.platforms[platform];
  if (!p || ![...p.metricTargets, ...p.unavailableMetrics].includes(metric)) fail('unknown metric');
  const all = checkedRows(rows, { platform, creatorId });
  if (all.some(r => r.workId !== workId)) fail('fixed single-work cohort required');
  const skipped = [], points = [], intervals = []; let last = null;
  for (const r of all) {
    let reason = null;
    if (utc(r.observedAt) > end) reason = 'future_observation';
    else if (r.freshness !== 'provider_reported' || r.providerDataAt === null) reason = 'freshness_unverified';
    else if (r.publishedAt !== null && utc(r.providerDataAt) < utc(r.publishedAt)) reason = 'data_before_publication';
    else if (r.metrics[metric].status !== 'available') reason = r.metrics[metric].status;
    else if (last && utc(r.providerDataAt) <= utc(last.dataAt)) reason = 'non_increasing_data_time';
    if (reason) { skipped.push({ observedAt: r.observedAt, reason }); continue; }
    const point = { observedAt: r.observedAt, dataAt: r.providerDataAt, value: r.metrics[metric].value };
    if (last) {
      const delta = integer(point.value) - integer(last.value), milliseconds = utc(point.dataAt) - utc(last.dataAt);
      intervals.push({ from: last.dataAt, to: point.dataAt, elapsedMilliseconds: milliseconds,
        delta: delta.toString(), perDayEquivalent: fraction(delta * BigInt(DAY), BigInt(milliseconds)),
        correctionFlag: delta < 0n, caveat: 'interval_rate_not_observed_daily_increments' });
    }
    points.push(point); last = point;
  }
  return { version: analyticsVersion, scope: { platform, creatorId, workId }, metric, asOf,
    state: p.unavailableMetrics.includes(metric) ? 'unsupported' : intervals.length ? 'interval_growth' : 'accumulating',
    timeBasis: 'provider_reported_data_time', points, intervals, skipped,
    caveat: 'provider_timestamp_is_not_independent_freshness_verification' };
}
