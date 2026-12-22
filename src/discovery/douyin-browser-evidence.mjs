import { validateObservation } from './verification-plan.mjs';

const exact = n => {
  const s = typeof n === 'number' && Number.isSafeInteger(n) ? String(n) : n;
  return typeof s === 'string' && /^(0|[1-9][0-9]*)$/.test(s) && BigInt(s) <= 9223372036854775807n ? s : null;
};

// Pure projection of responses observed during normal page navigation. This is
// deliberately not a request client, signed endpoint emulator or login handler.
export function projectDouyinWork(value, { observedAt, sourcePath }) {
  if (!value || typeof value.aweme_id !== 'string' || !/^\d{10,30}$/.test(value.aweme_id) ||
      typeof value.author?.sec_uid !== 'string' || !/^MS4[A-Za-z0-9_-]{7,197}$/.test(value.author.sec_uid)) return null;
  if (typeof sourcePath !== 'string' || !/^\/[A-Za-z0-9_/-]+\/$/.test(sourcePath)) return null;
  const published = Number.isSafeInteger(value.create_time) && value.create_time > 0 ? value.create_time * 1000 : NaN;
  const publishedAt = Number.isFinite(published) && published <= 8640000000000000 ? new Date(published).toISOString() : null;
  const statistics = value.statistics ?? {};
  const metrics = Object.fromEntries(Object.entries({ plays: null, likes: exact(statistics.digg_count),
    comments: exact(statistics.comment_count), favorites: exact(statistics.collect_count), shares: exact(statistics.share_count) })
    .map(([k, value]) => [k, { value, status: value === null ? 'not_provided' : 'available' }]));
  const observation = validateObservation({ platform: 'douyin', creatorId: value.author.sec_uid, workId: value.aweme_id,
    sourceUrl: `https://www.douyin.com/video/${value.aweme_id}`, publishedAt, observedAt,
    providerDataAt: null, freshness: 'unknown', metrics,
    workType: value.aweme_type === 0 ? 'video' : 'unknown' });
  return { ...observation, title: typeof value.desc === 'string' ? value.desc.slice(0, 10000) : null,
    name: typeof value.author.nickname === 'string' ? value.author.nickname.slice(0, 200) : null,
    profileUrl: `https://www.douyin.com/user/${value.author.sec_uid}`, sourcePath,
    provenance: 'ordinary_browser_response', publicMetricSemanticsVerified: false };
}

export function classifyDouyinAccess(text) {
  // SMS login labels are not evidence of a security challenge.
  if (/安全验证|拖动滑块|请完成(?:下列|以下)?验证|访问过于频繁|按住左边按钮拖动完成上方拼图/.test(text)) return 'security_verification_required';
  if (/扫码登录|验证码登录|请输入手机号/.test(text)) return 'login_prompt';
  return 'no_explicit_access_prompt';
}

export function selectDouyinAuthorWorks(works, creatorId, limit = 10) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 30) throw new TypeError('invalid work limit');
  const matching = new Map(); let quarantined = 0;
  for (const work of works) {
    if (work.creatorId !== creatorId) { quarantined++; continue; }
    matching.set(work.workId, work);
  }
  return { works: [...matching.values()].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') ||
    a.workId.localeCompare(b.workId)).slice(0, limit), quarantined,
    selection: 'unknown', contiguous: false, completenessProven: false };
}
