import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { discoveryContract } from '../../src/discovery/contracts.mjs';

const fail = message => { throw new Error(message); };
const fields = (v, names) => {
  if (!v || Object.getPrototypeOf(v) !== Object.prototype || Object.keys(v).some(k => !names.includes(k)) ||
      names.some(k => !Object.hasOwn(v, k))) fail('invalid configuration fields');
};
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exact = value => {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,17})$/.test(value)) fail('exact microUSD amount required');
  return BigInt(value);
};
const paramsByAction = {
  douyin: {
    searchCreators: ['keyword', 'cursor'], searchWorks: ['keyword', 'cursor', 'sort_type', 'publish_time'],
    profile: ['sec_user_id'], works: ['sec_user_id', 'max_cursor', 'count'], detail: ['aweme_id'], statistics: ['aweme_ids'],
  },
  xiaohongshu: {
    searchCreators: ['keyword', 'page', 'search_id'],
    searchWorks: ['keyword', 'page', 'search_id', 'sort_type', 'note_type', 'time_filter'],
    profile: ['user_id'], works: ['user_id', 'cursor'], detail: ['note_id'],
  },
  bilibili: {
    searchCreators: ['keyword', 'search_type', 'cursor', 'page_size', 'order'],
    searchWorks: ['keyword', 'search_type', 'cursor', 'page_size', 'order'],
    profile: ['uid'], works: ['uid', 'pn', 'ps', 'order'], detail: ['url'],
  },
};

export function prepareProbe(config) {
  fields(config, ['version', 'requests']);
  if (config.version !== 'probe-r1.1' || !Array.isArray(config.requests) ||
      config.requests.length < 1 || config.requests.length > 50) fail('invalid probe batch');
  const requests = config.requests.map(row => {
    fields(row, ['id', 'platform', 'action', 'parameters', 'priceMicrousd', 'priceCheckedAt']);
    if (typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(row.id)) fail('invalid request id');
    const platform = Object.hasOwn(discoveryContract.platforms, row.platform) && discoveryContract.platforms[row.platform];
    const endpoint = platform && Object.hasOwn(platform.actions, row.action) && platform.actions[row.action];
    if (!endpoint) fail('unsupported action');
    const allowed = paramsByAction[row.platform][row.action];
    if (!row.parameters || Object.getPrototypeOf(row.parameters) !== Object.prototype ||
        Object.keys(row.parameters).some(k => !allowed.includes(k))) fail('unsupported parameter');
    for (const k of endpoint.required) if (!Object.hasOwn(row.parameters, k)) fail('missing required parameter');
    for (const value of Object.values(row.parameters)) {
      if (!((typeof value === 'string' && value.trim() && value.length <= 4000 && !/[\r\n]/.test(value)) ||
          (Number.isSafeInteger(value) && value >= 0))) fail('invalid scalar parameter');
    }
    if (row.action.startsWith('search') && typeof row.parameters.keyword !== 'string') fail('keyword must be text');
    for (const k of ['sec_user_id', 'uid', 'user_id', 'aweme_id', 'note_id'])
      if (k in row.parameters && (typeof row.parameters[k] !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(row.parameters[k]))) fail('ID must be text');
    if (row.action === 'statistics' && (typeof row.parameters.aweme_ids !== 'string' ||
        !/^\d+(,\d+){0,49}$/.test(row.parameters.aweme_ids))) fail('invalid statistics batch');
    if (row.platform === 'bilibili' && row.action.startsWith('search') &&
        row.parameters.search_type !== (row.action === 'searchCreators' ? 'user' : 'video')) fail('search type mismatch');
    if ('url' in row.parameters) {
      let url; try { url = new URL(row.parameters.url); } catch { fail('invalid work URL'); }
      if (url.protocol !== 'https:' || url.username || url.password ||
          !['bilibili.com', 'b23.tv'].some(h => url.hostname === h || url.hostname.endsWith(`.${h}`))) fail('invalid work URL');
    }
    exact(row.priceMicrousd);
    if (typeof row.priceCheckedAt !== 'string' || !Number.isFinite(Date.parse(row.priceCheckedAt))) fail('price timestamp required');
    // Sort parameter keys for reproducible review/authorization digests.
    return { ...row, parameters: Object.fromEntries(Object.entries(row.parameters).sort(([a], [b]) => a.localeCompare(b))),
      method: endpoint.method, path: endpoint.path };
  });
  if (new Set(requests.map(r => r.id)).size !== requests.length) fail('duplicate request id');
  return { version: config.version, requests, digest: digest(requests), calls: requests.length,
    ceilingMicrousd: requests.reduce((n, r) => n + exact(r.priceMicrousd), 0n).toString(), currency: 'USD' };
}

export function validateProbeAuthorization(auth, plan, { credentialRef, stateDir, now = Date.now() }) {
  fields(auth, ['version', 'enabled', 'authorizationId', 'planDigest', 'credentialRef', 'stateDir',
    'maxCalls', 'maxMicrousd', 'expiresAt']);
  if (auth.version !== 'probe-authorization.1' || auth.enabled !== true ||
      typeof auth.authorizationId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(auth.authorizationId)) fail('explicit authorization required');
  if (auth.planDigest !== plan.digest) fail('authorization plan mismatch');
  for (const value of [auth.credentialRef, auth.stateDir, credentialRef, stateDir])
    if (typeof value !== 'string' || !path.isAbsolute(value)) fail('absolute references required');
  if (path.resolve(auth.credentialRef) !== path.resolve(credentialRef) || path.resolve(auth.stateDir) !== path.resolve(stateDir))
    fail('authorization reference mismatch');
  if (!Number.isSafeInteger(auth.maxCalls) || auth.maxCalls < plan.calls || auth.maxCalls > 10000 ||
      exact(auth.maxMicrousd) < exact(plan.ceilingMicrousd)) fail('authorization limit exceeded');
  const expires = Date.parse(auth.expiresAt);
  if (!Number.isFinite(expires) || expires <= now || expires > now + 86400000) fail('authorization must expire within 24 hours');
  for (const row of plan.requests) {
    const checked = Date.parse(row.priceCheckedAt);
    if (checked > now || checked < now - 86400000) fail('recheck endpoint price within 24 hours');
  }
}

async function durableJson(file, value) {
  const handle = await fs.open(file, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value, null, 2)); await handle.sync(); }
  finally { await handle.close(); }
}

export function decodeProbeResponse(text, secret) {
  // Preserve integers beyond JS Number precision before any reserialization.
  const parsed = JSON.parse(text, (_key, value, context) => {
    if (typeof value === 'number' && (!Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      if (!/^-?\d+$/.test(context.source)) fail('unsafe numeric encoding');
      return context.source;
    }
    return value;
  });
  function redact(value, depth = 0) {
    if (depth > 60) fail('response nesting exceeded');
    if (typeof value === 'string') return value.split(secret).join('[REDACTED]');
    if (typeof value === 'number' && String(value).includes(secret)) return '[REDACTED]';
    if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k.split(secret).join('[REDACTED]'), /token|password|secret|cookie|authorization|api.?key|session|cache_url/i.test(k)
        ? '[REDACTED]' : redact(v, depth + 1)]));
    return value;
  }
  return { payload: redact(parsed), envelopeCode: parsed?.code === 200 ? 200 : null,
    hasData: parsed?.data !== null && parsed?.data !== undefined,
    encoding: 'unsafe_json_integers_as_decimal_strings' };
}

async function boundedBody(response, maxBytes) {
  if (!response.body) return '';
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > maxBytes) fail('response size exceeded');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

// One explicit batch, sequential, no retries or recovery dispatch. Not a production worker.
export async function runProbe({ config, authorization, credentialRef, stateDir,
  fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  authorization = structuredClone(authorization);
  const plan = prepareProbe(config);
  validateProbeAuthorization(authorization, plan, { credentialRef, stateDir });
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) fail('invalid timeout');
  const stat = await fs.stat(credentialRef);
  if (!stat.isFile() || stat.size > 4096) fail('invalid credential file');
  const secret = (await fs.readFile(credentialRef, 'utf8')).trim();
  if (secret.length < 10 || secret.length > 4000 || !/^[\x21-\x7E]+$/.test(secret)) fail('invalid credential format');
  await fs.mkdir(stateDir, { recursive: true });
  // Claim by authorization ID, not plan: edits to a used authorization cannot replay it.
  const root = path.join(stateDir, authorization.authorizationId);
  await fs.mkdir(root); // EEXIST means stop; never reset/resume automatically.
  const events = [];
  await durableJson(path.join(root, 'authorization.json'), { planDigest: plan.digest,
    authorizationId: authorization.authorizationId, reservedCalls: plan.calls,
    reservedMicrousd: plan.ceilingMicrousd, currency: 'USD', state: 'reserved',
    actualCostMicrousd: null, createdAt: new Date().toISOString() });
  for (const [index, row] of plan.requests.entries()) {
    // Validate expiry again after any previous slow response before starting next request.
    validateProbeAuthorization(authorization, plan, { credentialRef, stateDir });
    const stem = `${String(index + 1).padStart(3, '0')}-${row.id}`;
    await durableJson(path.join(root, `${stem}-inflight.json`), {
      requestId: row.id, platform: row.platform, action: row.action,
      requestDigest: digest(row), state: 'possibly_submitted', reservedMicrousd: row.priceMicrousd,
      startedAt: new Date().toISOString(),
    });
    const controller = new AbortController(); let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => {
      controller.abort(); reject(new Error('probe timeout'));
    }, timeoutMs); });
    let event, httpStatus = null;
    try {
      const task = async () => {
        const url = new URL(row.path, discoveryContract.baseUrl);
        const init = { method: row.method, redirect: 'error', signal: controller.signal,
          headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' } };
        if (row.method === 'GET') for (const [k, v] of Object.entries(row.parameters)) url.searchParams.set(k, String(v));
        else { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(row.parameters); }
        const response = await fetchImpl(url, init);
        httpStatus = response.status;
        const body = await boundedBody(response, 2 * 1024 * 1024);
        const decoded = decodeProbeResponse(body, secret);
        return { status: response.status, ...decoded };
      };
      const result = await Promise.race([task(), timeout]);
      clearTimeout(timer);
      await durableJson(path.join(root, `${stem}-response.json`), {
        sensitivePublicData: true, realMetricMappingVerified: false, encoding: result.encoding,
        payload: result.payload });
      const accepted = result.status === 200 && result.envelopeCode === 200 && result.hasData;
      event = { requestId: row.id, state: accepted ? 'received_unverified' : 'requires_review',
        httpStatus: result.status, hasData: result.hasData, actualCostMicrousd: null };
    } catch {
      // Never print provider error text: it may echo credentials or response content.
      event = { requestId: row.id, state: 'outcome_unknown', httpStatus, actualCostMicrousd: null };
    } finally { clearTimeout(timer); controller.abort(); }
    await durableJson(path.join(root, `${stem}-result.json`), { ...event, finishedAt: new Date().toISOString() });
    events.push(event);
    if (event.state !== 'received_unverified') break;
  }
  const report = { mode: fetchImpl === globalThis.fetch ? 'live_probe' : 'injected_transport_probe',
    platformVerified: false, authorizationId: authorization.authorizationId,
    attemptedCalls: events.length, reservedCalls: plan.calls, reservedMicrousd: plan.ceilingMicrousd,
    actualCostMicrousd: null, notAttemptedCalls: plan.calls - events.length, events,
    businessAcceptance: 'not_verified', root };
  await durableJson(path.join(root, 'report.json'), report);
  return report;
}
