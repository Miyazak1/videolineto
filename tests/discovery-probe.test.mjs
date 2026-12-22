import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareProbe, validateProbeAuthorization, decodeProbeResponse, runProbe } from '../scripts/lib/discovery-probe.mjs';
import { denyOutboundNetwork } from '../scripts/lib/outbound-guard.mjs';

const secret = 'synthetic-probe-key-only';
const config = () => ({ version: 'probe-r1.1', requests: [1, 2].map(n => ({ id: `request-${n}`,
  platform: 'douyin', action: 'searchWorks', parameters: { keyword: '合成测试', cursor: 0 },
  priceMicrousd: '1000', priceCheckedAt: new Date().toISOString() })) });
async function setup(c = config()) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'media-probe-r1-'));
  const credentialRef = path.join(root, 'synthetic-key'), stateDir = path.join(root, 'journal');
  await fs.writeFile(credentialRef, secret);
  const authorization = { version: 'probe-authorization.1', enabled: true, authorizationId: 'synthetic-01',
    planDigest: prepareProbe(c).digest, credentialRef, stateDir, maxCalls: 2,
    maxMicrousd: '2000', expiresAt: new Date(Date.now() + 3600000).toISOString() };
  return { config: c, authorization, credentialRef, stateDir };
}
const success = () => new Response('{"code":200,"data":{"views":9007199254740993}}', { status: 200 });

test('preflight rejects arbitrary URLs/credentials/parameters and cross-platform action confusion', () => {
  for (const change of [{ platform: 'tiktok' }, { action: 'post' }, { parameters: { keyword: 'x', cookie: 'x' } },
    { parameters: { keyword: 'x', cursor: -1 } }, { priceMicrousd: null }, { priceMicrousd: 1000 },
    { platform: 'bilibili', parameters: { keyword: 'x', search_type: 'user' } }]) {
    const c = config(); Object.assign(c.requests[0], change); assert.throws(() => prepareProbe(c));
  }
  const c = config(); c.requests[1].id = c.requests[0].id; assert.throws(() => prepareProbe(c));
});

test('authorization binds exact plan, references, age and both limits before any credential read/network', async () => {
  const opts = await setup(), p = prepareProbe(opts.config);
  for (const change of [{ enabled: false }, { planDigest: 'wrong' }, { maxCalls: 1 },
    { maxMicrousd: '1999' }, { expiresAt: new Date(Date.now() - 1).toISOString() },
    { credentialRef: path.join(opts.stateDir, 'other') }, { stateDir: path.join(opts.stateDir, 'other') }])
    assert.throws(() => validateProbeAuthorization({ ...opts.authorization, ...change }, p, opts));
  const c = config(); c.requests[0].priceCheckedAt = '2020-01-01T00:00:00Z';
  const stale = await setup(c); assert.throws(() => validateProbeAuthorization(stale.authorization, prepareProbe(c), stale));
  let sent = 0;
  await assert.rejects(runProbe({ ...opts, authorization: { ...opts.authorization, enabled: false },
    fetchImpl: async () => { sent++; return success(); } })); assert.equal(sent, 0);
});

test('sequential dispatch journals before call, restricts host/method/redirect, preserves integers and blocks replay', async () => {
  const opts = await setup(); let sent = 0;
  const guard = denyOutboundNetwork();
  try {
    const fetchImpl = async (url, init) => {
      sent++;
      assert.equal(url.origin, 'https://api.tikhub.io'); assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error'); assert.equal(init.headers.Authorization, `Bearer ${secret}`);
      const names = await fs.readdir(path.join(opts.stateDir, opts.authorization.authorizationId));
      assert.ok(names.includes(`${String(sent).padStart(3, '0')}-request-${sent}-inflight.json`));
      return success();
    };
    const report = await runProbe({ ...opts, fetchImpl });
    assert.equal(report.attemptedCalls, 2); assert.equal(report.actualCostMicrousd, null);
    assert.equal(report.mode, 'injected_transport_probe'); assert.equal(report.platformVerified, false);
    assert.equal(report.businessAcceptance, 'not_verified');
    const response = JSON.parse(await fs.readFile(path.join(report.root, '001-request-1-response.json'), 'utf8'));
    assert.equal(response.payload.data.views, '9007199254740993');
    await assert.rejects(runProbe({ ...opts, fetchImpl })); assert.equal(sent, 2);
    assert.equal(guard.snapshot().socketAttempts, 0); assert.equal(guard.snapshot().fetchAttempts, 0);
  } finally { guard.restore(); }
});

test('GET encoding works for Xiaohongshu/Bilibili without converting IDs to numbers', async () => {
  for (const [platform, action, parameters] of [
    ['xiaohongshu', 'profile', { user_id: 'creator_1' }], ['bilibili', 'detail', { url: 'https://www.bilibili.com/video/BV_test' }],
  ]) {
    const c = config(); c.requests = [{ ...c.requests[0], platform, action, parameters }];
    const opts = await setup(c);
    const r = await runProbe({ ...opts, fetchImpl: async (url, init) => {
      assert.equal(init.method, 'GET'); assert.equal(init.body, undefined);
      for (const [k, v] of Object.entries(parameters)) assert.equal(url.searchParams.get(k), v);
      return success();
    } });
    assert.equal(r.attemptedCalls, 1);
  }
});

test('429, 200-empty, business errors and invalid JSON all stop the batch without retry or refund assumption', async () => {
  for (const [body, status] of [['{"code":429,"data":null}', 429], ['{"code":200,"data":null}', 200],
    ['{"code":500,"data":{}}', 200], ['<html>upstream failure</html>', 502]]) {
    const opts = await setup(); let calls = 0;
    const report = await runProbe({ ...opts, fetchImpl: async () => { calls++; return new Response(body, { status }); } });
    assert.equal(calls, 1); assert.equal(report.notAttemptedCalls, 1);
    assert.equal(report.events[0].httpStatus, status); assert.equal(report.actualCostMicrousd, null);
    assert.notEqual(report.events[0].state, 'received_unverified');
    assert.equal(report.reservedMicrousd, '2000');
  }
});

test('timeout/late result cannot dispatch next request or mutate the recorded unknown result', async () => {
  const opts = await setup(); let finish, calls = 0;
  const report = await runProbe({ ...opts, timeoutMs: 10, fetchImpl: () => { calls++; return new Promise(r => { finish = r; }); } });
  assert.equal(report.events[0].state, 'outcome_unknown');
  finish(success()); await new Promise(r => setTimeout(r, 20));
  assert.equal(calls, 1);
  const saved = JSON.parse(await fs.readFile(path.join(report.root, '001-request-1-result.json'), 'utf8'));
  assert.equal(saved.state, 'outcome_unknown');
  await assert.rejects(runProbe({ ...opts, fetchImpl: async () => { calls++; return success(); } }));
  assert.equal(calls, 1);
});

test('a claimed/crashed journal refuses another process, and size limits halt response processing', async () => {
  const opts = await setup(); let calls = 0;
  await fs.mkdir(path.join(opts.stateDir, opts.authorization.authorizationId), { recursive: true });
  await assert.rejects(runProbe({ ...opts, fetchImpl: async () => { calls++; return success(); } }));
  assert.equal(calls, 0);
  const second = await setup();
  const r = await runProbe({ ...second, fetchImpl: async () => new Response('x'.repeat(2 * 1024 * 1024 + 1)) });
  assert.equal(r.events[0].state, 'outcome_unknown'); assert.equal(r.attemptedCalls, 1);
});

test('simultaneous attempts using the same authorization can claim it only once', async () => {
  const c = config(); c.requests.length = 1; const opts = await setup(c); let calls = 0;
  const fetchImpl = async () => { calls++; return success(); };
  const results = await Promise.allSettled([runProbe({ ...opts, fetchImpl }), runProbe({ ...opts, fetchImpl })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(calls, 1);
});

test('redaction removes secrets including escaped strings and credential-bearing fields; unsafe exponent is rejected', () => {
  const raw = JSON.stringify({ code: 200, data: { api_key: 'other-key', cookie: 'private', cache_url: 'private-link',
    nested: [secret], [secret]: `Bearer ${secret}` } });
  const decoded = decodeProbeResponse(raw.replace(secret, '\\u0073' + secret.slice(1)), secret);
  assert.ok(!JSON.stringify(decoded).includes(secret));
  assert.ok(!JSON.stringify(decoded).includes('other-key')); assert.ok(!JSON.stringify(decoded).includes('private-link'));
  assert.throws(() => decodeProbeResponse('{"data":1e30}', secret), /unsafe numeric/);
});

test('CLI default is preview only and missing live authorization never reads a key', async () => {
  const opts = await setup(); const root = path.dirname(opts.credentialRef), configPath = path.join(root, 'config.json');
  await fs.writeFile(configPath, JSON.stringify(opts.config));
  const cli = fileURLToPath(new URL('../scripts/probe-discovery-source.mjs', import.meta.url));
  const preview = spawnSync(process.execPath, [cli, '--config', configPath], { encoding: 'utf8' });
  assert.equal(preview.status, 0, preview.stderr); assert.equal(JSON.parse(preview.stdout).attemptedCalls, 0);
  const live = spawnSync(process.execPath, [cli, '--config', configPath, '--live'], { encoding: 'utf8' });
  assert.equal(live.status, 1); assert.ok(!live.stdout.includes(secret));
  await assert.rejects(fs.stat(opts.stateDir));
});
