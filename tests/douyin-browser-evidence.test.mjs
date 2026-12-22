import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDouyinWork, classifyDouyinAccess, selectDouyinAuthorWorks } from '../src/discovery/douyin-browser-evidence.mjs';

const options = { observedAt: '2026-12-03T12:00:00.000Z', sourcePath: '/aweme/v1/web/aweme/detail/' };
const fixture = () => ({ aweme_id: '7686413760802856950', author: { sec_uid: 'MS4synthetic_author', nickname: 'Synthetic only' },
  aweme_type: 0, create_time: 1790000000, desc: 'Synthetic title', statistics: { play_count: 0, digg_count: 0,
    comment_count: '123', collect_count: -1, share_count: 9007199254740992 } });

test('response projection preserves zero, rejects unsafe counts, and never infers plays', () => {
  const w = projectDouyinWork(fixture(), options);
  assert.deepEqual(w.metrics.likes, { value: '0', status: 'available' });
  assert.equal(w.metrics.comments.value, '123');
  for (const key of ['plays', 'favorites', 'shares']) assert.equal(w.metrics[key].value, null);
  assert.equal(w.publicMetricSemanticsVerified, false);
  assert.equal(w.freshness, 'unknown');
  assert.equal(JSON.stringify(w).includes('play_count'), false);
});
test('rejects unbound identity, secret-bearing path and future publication', () => {
  assert.equal(projectDouyinWork({ ...fixture(), author: {} }, options), null);
  assert.equal(projectDouyinWork(fixture(), { ...options, sourcePath: '/detail/?token=secret' }), null);
  assert.throws(() => projectDouyinWork({ ...fixture(), create_time: 2000000000 }, options), /future publication/);
});
test('ordinary SMS login is distinguished from a security challenge', () => {
  assert.equal(classifyDouyinAccess('扫码登录 验证码登录 获取验证码'), 'login_prompt');
  assert.equal(classifyDouyinAccess('请完成验证 拖动滑块'), 'security_verification_required');
});
test('recommendation works are quarantined and ten works never prove complete sampling', () => {
  const w = projectDouyinWork(fixture(), options);
  const result = selectDouyinAuthorWorks([w, w, { ...w, creatorId: 'other_author' }], w.creatorId);
  assert.equal(result.works.length, 1); assert.equal(result.quarantined, 1);
  assert.equal(result.contiguous, false); assert.equal(result.completenessProven, false);
});
