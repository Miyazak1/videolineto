import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDouyinWork } from '../src/discovery/douyin-browser-evidence.mjs';
import { buildDouyinCaptureReport } from '../src/discovery/douyin-capture-report.mjs';
import { renderDouyinCaptureReport } from '../scripts/report-douyin-capture.mjs';
const at = '2026-12-03T12:00:00.000Z';
const scope = { projectId: 'isolated_pilot', runId: 'synthetic_test', queryId: 'known_seeds' };
const rule = { groups: [{ id: 'topic', terms: ['留学'] }] };
const options = { scope, rule, sourceKind: 'synthetic' };
function fixture() {
  const work = projectDouyinWork({ aweme_id: '7686413760802856950', author: { sec_uid: 'MS4synthetic_author', nickname: '留学 Synthetic' },
    aweme_type: 0, create_time: 1790000000, desc: '留学 synthetic', statistics: { digg_count: 12 } },
  { observedAt: at, sourcePath: '/aweme/v1/web/aweme/detail/' });
  return { version: 'douyin-browser-capture.2', finishedAt: at, samples: [{ creatorId: work.creatorId,
    profileUrl: work.profileUrl, seedWorkId: work.workId, seedUrl: work.sourceUrl, seedEvidence: work,
    identityBasis: 'exact_seed_work_response', observedName: work.name, finishedAt: at, works: [work] }] };
}
test('readonly diff uses existing triage and analytics without claiming recommendation or plays', () => {
  const capture = fixture(), original = JSON.stringify(capture), report = buildDouyinCaptureReport(capture, options);
  assert.equal(JSON.stringify(capture), original);
  assert.equal(report.authors.length, 1); assert.equal(report.acceptedWorkCount, 1);
  assert.equal(report.authors[0].before.works, 0); assert.equal(report.authors[0].after.works, 1);
  assert.notEqual(report.authors[0].after.state, 'recommendable');
  assert.equal(report.authors[0].statistics.metrics.plays.mean, null);
  assert.equal(report.authors[0].statistics.metrics.likes.mean.numerator, '12');
  assert.equal(report.authors[0].metricsPageVerified, false);
  assert.equal(report.businessWrites, 0); assert.equal(report.platformAcceptance, 'not_verified');
});
test('cross author works and forged target identity are rejected', () => {
  const capture = fixture(); capture.samples[0].works.push({ ...capture.samples[0].works[0], creatorId: 'MS4other_author' });
  const report = buildDouyinCaptureReport(capture, options);
  assert.equal(report.acceptedWorkCount, 1); assert.equal(report.rejected.length, 1);
  capture.samples[0].seedEvidence = null;
  assert.equal(buildDouyinCaptureReport(capture, options).authors.length, 0);
});
test('missing seed among recent works is allowed only with separate valid seed evidence', () => {
  const capture = fixture(); capture.samples[0].works = [];
  const report = buildDouyinCaptureReport(capture, options);
  assert.equal(report.authors.length, 1); assert.equal(report.authors[0].after.works, 0);
});
test('preview escapes source titles and clearly labels synthetic results', () => {
  const capture = fixture(); capture.samples[0].works[0].title = '<script>alert(1)</script>';
  const html = renderDouyinCaptureReport(buildDouyinCaptureReport(capture, options));
  assert.ok(html.includes('&lt;script&gt;')); assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('合成测试，不是平台实测')); assert.ok(html.includes('不写回业务名单'));
});
