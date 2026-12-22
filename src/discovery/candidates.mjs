import { createHash } from 'node:crypto';
import { discoveryContract } from './contracts.mjs';

const fail = message => { throw new TypeError(message); };
export const canonical = v => JSON.stringify(v, (_k, val) => val && typeof val === 'object' && !Array.isArray(val)
  ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val);
export const hash = v => createHash('sha256').update(canonical(v)).digest('hex');
const text = (v, max, nullable = false) => {
  if (nullable && v === null) return null;
  if (typeof v !== 'string' || v.length > max || (!nullable && !v.trim())) fail('invalid text');
  return v.normalize('NFC').trim();
};
const id = v => { if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(v)) fail('invalid stable ID'); return v; };
const fields = (v, names) => {
  if (!v || Object.getPrototypeOf(v) !== Object.prototype || Object.keys(v).some(k => !names.includes(k)) ||
      names.some(k => !Object.hasOwn(v, k))) fail('invalid evidence fields');
};
const utc = v => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) ||
      !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 19) !== v.slice(0, 19)) fail('invalid UTC timestamp');
  return new Date(v).toISOString();
};
const url = (v, platform) => {
  let u; try { u = new URL(v); } catch { fail('invalid source URL'); }
  const hosts = { douyin: ['douyin.com'], xiaohongshu: ['xiaohongshu.com', 'xhslink.com'], bilibili: ['bilibili.com', 'b23.tv'] };
  if (u.protocol !== 'https:' || u.username || u.password ||
      !hosts[platform].some(h => u.hostname === h || u.hostname.endsWith(`.${h}`))) fail('platform URL mismatch');
  return u.href;
};

export function mergeSearchHits(input) {
  fields(input, ['scope', 'sourceKind', 'asOf', 'hits']);
  fields(input.scope, ['projectId', 'runId', 'queryId']);
  for (const v of Object.values(input.scope)) id(v);
  if (!['synthetic', 'public_cached', 'live_provider', 'live_browser'].includes(input.sourceKind)) fail('explicit source kind required');
  const asOf = utc(input.asOf);
  if (!Array.isArray(input.hits) || input.hits.length > 10000) fail('bounded hits required');
  const hitIds = new Map(), candidates = new Map(), owners = new Map(), rejected = [];
  for (const h of input.hits) {
    fields(h, ['scope', 'hitId', 'platform', 'creatorId', 'creatorUrl', 'name', 'bio', 'observedAt', 'source', 'work']);
    if (canonical(h.scope) !== canonical(input.scope)) fail('cross-project/run/query evidence');
    id(h.hitId); id(h.creatorId);
    if (!Object.hasOwn(discoveryContract.platforms, h.platform)) fail('unsupported platform');
    fields(h.source, ['kind', 'keyword', 'pageToken', 'rank', 'url']);
    if (!['user_search', 'work_search', 'browser_seed', 'browser_profile_work'].includes(h.source.kind)) fail('invalid search source');
    if (h.source.kind.startsWith('browser_') && !['live_browser', 'synthetic'].includes(input.sourceKind)) fail('browser evidence source mismatch');
    if (!Number.isSafeInteger(h.source.rank) || h.source.rank < 1 || h.source.rank > 10000) fail('invalid result rank');
    const row = { platform: h.platform, creatorId: h.creatorId, creatorUrl: url(h.creatorUrl, h.platform),
      name: text(h.name, 300, true), bio: text(h.bio, 3000, true), observedAt: utc(h.observedAt),
      source: { kind: h.source.kind, keyword: text(h.source.keyword, 200),
        pageToken: text(h.source.pageToken, 500, true), rank: h.source.rank, url: url(h.source.url, h.platform) }, work: null };
    if (h.work !== null) {
      fields(h.work, ['id', 'url', 'title', 'publishedAt']);
      row.work = { id: id(h.work.id), url: url(h.work.url, h.platform), title: text(h.work.title, 2000, true),
        publishedAt: h.work.publishedAt === null ? null : utc(h.work.publishedAt) };
      if (row.work.publishedAt !== null && row.work.publishedAt > row.observedAt) fail('future work publication');
    }
    if (['work_search', 'browser_profile_work'].includes(h.source.kind) && row.work === null) fail('work search requires work evidence');
    const signature = hash(row);
    if (hitIds.has(h.hitId) && hitIds.get(h.hitId) !== signature) fail('conflicting hit ID');
    hitIds.set(h.hitId, signature);
    if (row.observedAt > asOf) { rejected.push({ hitId: h.hitId, reason: 'future_observation' }); continue; }
    const key = `${row.platform}:${row.creatorId}`;
    if (!candidates.has(key)) candidates.set(key, { key,
      candidateId: hash({ projectId: input.scope.projectId, platform: row.platform, creatorId: row.creatorId }),
      platform: row.platform, creatorId: row.creatorId, evidenceMap: new Map() });
    const c = candidates.get(key), evidenceId = hash({ scope: input.scope, row });
    if (!c.evidenceMap.has(evidenceId)) c.evidenceMap.set(evidenceId, { evidenceId, ...row, hitIds: new Set() });
    c.evidenceMap.get(evidenceId).hitIds.add(h.hitId);
    if (row.work) {
      const workKey = `${row.platform}:${row.work.id}`;
      if (!owners.has(workKey)) owners.set(workKey, new Set());
      owners.get(workKey).add(key);
    }
  }
  const conflicts = [...owners].filter(([, set]) => set.size > 1).map(([workKey, set]) =>
    ({ kind: 'work_owner_conflict', workKey, candidateKeys: [...set].sort() }));
  const result = [...candidates.values()].map(c => {
    const evidence = [...c.evidenceMap.values()].map(e => ({ ...e, hitIds: [...e.hitIds].sort(),
      workAttribution: e.work && owners.get(`${c.platform}:${e.work.id}`).size > 1 ? 'conflicting' : 'consistent' }))
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.evidenceId.localeCompare(b.evidenceId));
    const latestAt = evidence[0].observedAt;
    const profiles = [...new Map(evidence.filter(e => e.observedAt === latestAt).map(e =>
      [canonical({ name: e.name, bio: e.bio }), { name: e.name, bio: e.bio }])).values()];
    const profile = profiles.length === 1 ? { state: 'consistent', ...profiles[0], observedAt: latestAt } :
      { state: 'conflicting', name: null, bio: null, observedAt: latestAt };
    return { key: c.key, candidateId: c.candidateId, platform: c.platform, creatorId: c.creatorId,
      profile, profileEvidenceIds: evidence.filter(e => e.observedAt === latestAt).map(e => e.evidenceId),
      evidence, workCount: new Set(evidence.filter(e => e.work).map(e => e.work.id)).size,
      unresolvedProfileConflict: profiles.length > 1 };
  }).sort((a, b) => a.key.localeCompare(b.key));
  return { version: 'candidate-evidence.1', scope: structuredClone(input.scope), sourceKind: input.sourceKind,
    asOf, inputHitCount: input.hits.length, candidateCount: result.length,
    evidenceCount: result.reduce((n, c) => n + c.evidence.length, 0), candidates: result,
    conflicts: conflicts.sort((a, b) => a.workKey.localeCompare(b.workKey)), rejected,
    identityBoundary: 'platform_stable_id_only_no_name_or_cross_platform_merge', platformVerified: false };
}
