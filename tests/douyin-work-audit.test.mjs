import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDouyinVisibleCount, compareDouyinWorkMetrics, assessDouyinCoverage } from '../src/discovery/douyin-work-audit.mjs';
const asOf = '2026-12-03T13:00:00.000Z';
const work = (id, date = '2026-12-01T00:00:00Z', top = 0, type = 0) => ({ workId: id, creatorId: 'MS4synthetic_author', publishedAt: date, rawWorkType: type, pinFields: { is_top: top } });
const author = () => ({ creatorId: 'MS4synthetic_author', issues: [], access: 'no_explicit_access_prompt', domSnapshots: [], pages: [
  { requestCursor: '0', nextCursor: '100', statusCode: 0, hasMore: true, items: [work('1')] },
  { requestCursor: '100', nextCursor: '200', statusCode: 0, hasMore: false, items: [work('2', '2026-11-01T00:00:00Z')] } ] });
const assess = a => assessDouyinCoverage(a, { asOf, minimumVideos: 2 });
test('only exact visible counts can match; hidden and abbreviated values stay unknown', () => {
  assert.deepEqual(parseDouyinVisibleCount('1,234'), { state: 'exact', value: '1234' });
  assert.equal(parseDouyinVisibleCount('0').value, '0');
  for (const s of ['收藏', '抢首评', null, '1.2万', '12w', '9223372036854775808']) assert.equal(parseDouyinVisibleCount(s).value, null);
});
test('metrics compare same-page response and identity; old snapshot changes are not mismatches', () => {
  const row = { workId: '123', creatorId: 'author', finalUrlMatches: true, visibleTitle: '留学 标题', visible: { likes: '12', comments: '抢首评' },
    baseline: { metrics: { likes: { value: '10' } } }, response: { workId: '123', creatorId: 'author', title: '留学标题',
      provenance: 'ordinary_browser_response', metrics: { likes: { value: '12' }, comments: { value: '0' } } } };
  assert.equal(compareDouyinWorkMetrics(row).metrics.likes.state, 'exact_match');
  assert.equal(compareDouyinWorkMetrics(row).metrics.comments.verifiedValue, null);
  row.response.creatorId = 'other'; assert.equal(compareDouyinWorkMetrics(row).metrics.likes.state, 'identity_unverified');
});
test('linked pages from zero through explicit end cover only observed public profile', () => {
  const result = assess(author()); assert.equal(result.state, 'observed_public_profile_window_covered');
  assert.equal(result.linkedPages, 2); assert.equal(result.reachedPublicListEnd, true);
});
test('missing first page, cursor gaps, cycles and conflicting repeated pages cannot pass', () => {
  const a = author(); a.pages.shift(); assert.notEqual(assess(a).state, 'observed_public_profile_window_covered');
  const b = author(); b.pages[1].requestCursor = 'different'; assert.ok(assess(b).gaps.includes('recent_window_end_not_reached'));
  const c = author(); c.pages[1].hasMore = true; c.pages[1].nextCursor = '0'; assert.ok(assess(c).gaps.includes('cursor_cycle'));
  const d = author(); d.pages.push({ ...d.pages[0], hasMore: false }); assert.ok(assess(d).gaps.includes('same_cursor_conflicting_pages'));
});
test('pinned old works cannot imply the recent window was crossed; unknown pin and order conflicts block', () => {
  const a = author(); a.pages[0].items.unshift(work('pinned', '2020-01-01T00:00:00Z', 1)); a.pages[1].hasMore = true;
  assert.ok(assess(a).gaps.includes('recent_window_end_not_reached'));
  const b = author(); b.pages[1].items[0].pinFields = {}; assert.ok(assess(b).gaps.includes('pinned_status_unknown'));
  const c = author(); c.pages[1].items[0].publishedAt = '2026-12-02T00:00:00Z';
  assert.ok(assess(c).gaps.includes('non_pinned_order_not_chronological'));
});
test('other types are counted separately; foreign works and capture failures fail closed', () => {
  const a = author(); a.pages[1].items[0].rawWorkType = 68;
  assert.equal(assess(a).recentVideos, 1); assert.ok(assess(a).gaps.includes('recent_video_count_below_target'));
  assert.equal(assess(a).windowCoverageProven, true); assert.equal(assess(a).sampleMeetsTarget, false);
  const b = author(); b.pages[0].items[0].creatorId = 'foreign'; assert.ok(assess(b).gaps.includes('foreign_author_work'));
  const c = author(); c.issues.push('timeout'); assert.ok(assess(c).gaps.includes('capture_issues_require_review'));
});
test('an ended profile list cannot prove coverage if a known recent work is absent', () => {
  const a = author(); a.works = [{ response: work('known_missing') }];
  const result = assess(a); assert.equal(result.reachedPublicListEnd, true);
  assert.equal(result.windowCoverageProven, false);
  assert.deepEqual(result.missingKnownRecentWorks, ['known_missing']);
  assert.ok(result.gaps.includes('known_recent_work_missing_from_profile'));
});
