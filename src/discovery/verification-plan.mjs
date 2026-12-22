import { discoveryContract } from './contracts.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw new TypeError(message); };
const bounded = (n, max, label) => {
  if (!Number.isSafeInteger(n) || n < 1 || n > max) fail(`invalid ${label}`);
};
const keys = (value, allowed, label) => {
  if (!object(value) || Object.keys(value).some(k => !allowed.includes(k))) fail(`invalid ${label} fields`);
};

export function buildVerificationPlan(input) {
  keys(input, ['platform', 'keywords', 'searchPages', 'creatorLimit', 'workLimit', 'maxCalls'], 'plan');
  const platform = discoveryContract.platforms[input.platform];
  if (!platform) fail('unsupported platform');
  if (!Array.isArray(input.keywords) || input.keywords.length < 1 || input.keywords.length > 20 ||
      !input.keywords.every(k => typeof k === 'string' && k.trim() && k.length <= 100)) fail('invalid keywords');
  const keywords = [...new Set(input.keywords.map(k => k.trim()))];
  bounded(input.searchPages, 10, 'searchPages'); bounded(input.creatorLimit, 100, 'creatorLimit');
  bounded(input.workLimit, 50, 'workLimit'); bounded(input.maxCalls, 10000, 'maxCalls');
  // Deliberately one work-list page per creator: insufficient coverage stays explicit.
  // Two independent observations of the same sampled works, not two discovery passes.
  const slots = {
    searchCreators: keywords.length * input.searchPages,
    searchWorks: keywords.length * input.searchPages,
    profile: input.creatorLimit,
    works: input.creatorLimit,
    detail: input.creatorLimit * input.workLimit * 2,
    ...(platform.actions.statistics ? {
      statistics: Math.ceil(input.creatorLimit * input.workLimit / platform.statisticsBatchMax) * 2,
    } : {}),
  };
  const ceilingCalls = Object.values(slots).reduce((a, b) => a + b, 0);
  return {
    schemaVersion: discoveryContract.version, mode: 'offline_plan', platform: input.platform,
    keywords, limits: { searchPages: input.searchPages, creatorLimit: input.creatorLimit,
      workLimit: input.workLimit, maxCalls: input.maxCalls },
    observations: 2, slots, ceilingCalls, fitsCallLimit: ceilingCalls <= input.maxCalls,
    liveReady: false, actualPaidCalls: 0,
    blockers: ['credential_reference_missing', 'explicit_call_or_cost_authorization_missing',
      'endpoint_prices_unverified', 'response_mapping_unverified', 'live_executor_not_implemented',
      ...(ceilingCalls > input.maxCalls ? ['plan_exceeds_call_limit'] : [])],
    caveats: ['slots_are_not_executed_requests', 'work_list_one_page_only_not_full_history',
      'cursor_and_ids_require_actual_response', 'no_automatic_retry_allowance',
      'two_observations_do_not_prove_trend_quality'],
    actions: Object.entries(slots).map(([name, count]) => ({ name, count, ...platform.actions[name] })),
  };
}

// Explicit per-endpoint rates; no generic price guessed from a marketing page.
export function estimateMicrousd(plan, rates) {
  keys(rates, Object.keys(plan.slots), 'rates');
  let total = 0n;
  for (const [name, count] of Object.entries(plan.slots)) {
    const rate = rates[name];
    if (typeof rate !== 'string' || !/^(0|[1-9][0-9]*)$/.test(rate)) fail(`missing exact price: ${name}`);
    total += BigInt(rate) * BigInt(count);
  }
  return { currency: 'USD', unit: '0.000001', ceilingAmount: total.toString(),
    kind: 'operator_supplied_estimate_not_billing_authorization' };
}

export function validateObservation(row) {
  keys(row, ['platform', 'creatorId', 'workId', 'sourceUrl', 'publishedAt', 'observedAt',
    'providerDataAt', 'freshness', 'metrics', 'workType'], 'observation');
  const platform = discoveryContract.platforms[row.platform];
  if (!platform) fail('unsupported platform');
  if (row.workType !== undefined && !['video', 'image', 'unknown'].includes(row.workType)) fail('invalid workType');
  for (const key of ['creatorId', 'workId'])
    if (typeof row[key] !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(row[key])) fail(`invalid ${key}`);
  let url; try { url = new URL(row.sourceUrl); } catch { fail('invalid sourceUrl'); }
  const hosts = { douyin: ['douyin.com'], xiaohongshu: ['xiaohongshu.com', 'xhslink.com'], bilibili: ['bilibili.com', 'b23.tv'] };
  if (url.protocol !== 'https:' || url.username || url.password ||
      !hosts[row.platform].some(h => url.hostname === h || url.hostname.endsWith(`.${h}`))) fail('invalid platform sourceUrl');
  const time = (value, label) => {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)) fail(`invalid ${label}`);
    return Date.parse(value);
  };
  const observed = time(row.observedAt, 'observedAt');
  if (row.publishedAt !== null && time(row.publishedAt, 'publishedAt') > observed) fail('future publication');
  if (row.providerDataAt !== null && time(row.providerDataAt, 'providerDataAt') > observed) fail('future providerDataAt');
  if (!['unknown', 'provider_reported', 'cached'].includes(row.freshness)) fail('invalid freshness');
  if (row.freshness === 'provider_reported' && row.providerDataAt === null) fail('provider timestamp required');
  const metricNames = [...platform.metricTargets, ...platform.unavailableMetrics];
  keys(row.metrics, metricNames, 'metrics');
  for (const name of metricNames) {
    const metric = row.metrics[name];
    keys(metric, ['value', 'status'], `metric ${name}`);
    if (!['available', 'not_provided', 'fetch_failed', 'unsupported'].includes(metric.status)) fail('invalid metric status');
    if (metric.status === 'available') {
      if (platform.unavailableMetrics.includes(name)) fail(`unsupported ${name}`);
      if (typeof metric.value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(metric.value) ||
          BigInt(metric.value) > 9223372036854775807n) fail('exact nonnegative int8 string required');
    } else if (metric.value !== null) fail('unavailable metric must be null');
    if (platform.unavailableMetrics.includes(name) && metric.status !== 'unsupported') fail('unsupported status required');
  }
  return structuredClone(row);
}
