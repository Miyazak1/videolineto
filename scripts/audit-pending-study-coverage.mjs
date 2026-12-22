import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { hash } from '../src/discovery/candidates.mjs';

// Saved-evidence inventory only. These are metadata counts, never metric samples.
const root = 'E:/CodexData/build/videoline/study-claim-preview-20261210-03';
const preview = JSON.parse(await fs.readFile(root + '/preview-01.json', 'utf8'));
assert.equal(preview.rows.length, 20);
assert.equal(preview.businessWrites, 0);
const rows = [];
for (const row of preview.rows) {
  const capture = JSON.parse(await fs.readFile(row.captureRef, 'utf8'));
  assert.equal(hash(capture), row.captureDigest);
  const raw = capture.rows[0];
  assert.equal(raw.creatorId, row.creatorId);
  const end = Date.parse(capture.finishedAt);
  assert(Number.isFinite(end));
  const recent = new Map();
  for (const work of raw.content.works ?? []) {
    const date = Date.parse(work.publishedAt);
    if (work.creatorId !== row.creatorId || !Number.isFinite(date) || date < end - 180 * 86400000 || date > end) continue;
    assert(/^\d{10,30}$/.test(work.workId));
    if (!recent.has(work.workId)) recent.set(work.workId, work);
  }
  const works = [...recent.values()];
  const video = works.filter(w => w.workType === 'video' && w.sourceUrl === 'https://www.douyin.com/video/' + w.workId);
  const image = works.filter(w => w.workType === 'image' && w.sourceUrl === 'https://www.douyin.com/note/' + w.workId);
  const reasons = row.previewReasons;
  const missingOwnership = reasons.includes('public_operator_unresolved');
  const missingContent = reasons.includes('recent_complete_content_below_two');
  const actions = [];
  if (missingOwnership) actions.push('review_bound_public_positioning; do_not_infer_personal_control_from_nickname');
  if (missingContent) actions.push('inspect_additional_recent_complete_titles; do_not_relax_topic_groups');
  if (!reasons.length && video.length < 5) actions.push('verify_recent_video_coverage_before_metric_collection; images_do_not_count_as_videos');
  rows.push({
    creatorId: row.creatorId, name: row.name, captureRef: row.captureRef,
    captureDigest: row.captureDigest, asOf: capture.finishedAt,
    originalReasons: row.oldReasons, previewReasons: reasons,
    originalOwnership: row.oldOwnership, previewOwnership: row.previewOwnership,
    ownershipInterpretationChanged: row.changed,
    metadataCounts: { recentUnique: works.length, video: video.length, image: image.length, unknown: works.length - video.length - image.length },
    pagination: raw.recent.pagination,
    fullAccountCoverageVerified: false,
    sufficientVideoMetadataForFiveSampleProbe: video.length >= 5,
    metricSamplesCollectedByThisAudit: 0,
    nextActions: actions,
    qualifiedByThisAudit: false,
    sourceWorks: works.map(w => ({ workId: w.workId, sourceUrl: w.sourceUrl, workType: w.workType, publishedAt: w.publishedAt, titleComplete: w.titleComplete, titleBinding: w.titleBinding }))
  });
}
const ownershipGaps = rows.filter(r => r.originalReasons.includes('public_operator_unresolved')).length;
const contentGaps = rows.filter(r => r.originalReasons.includes('recent_complete_content_below_two')).length;
const bothGaps = rows.filter(r => r.originalReasons.includes('public_operator_unresolved') && r.originalReasons.includes('recent_complete_content_below_two')).length;
assert.equal(ownershipGaps + contentGaps - bothGaps, 20);
const changed = rows.filter(r => r.ownershipInterpretationChanged);
assert.equal(changed.length, 1);
assert.equal(changed[0].name, 'Princesssu');
assert.deepEqual(changed[0].metadataCounts, { recentUnique: 17, video: 3, image: 14, unknown: 0 });
const report = {
  at: new Date().toISOString(), sourceGoal: preview.sourceGoal, sourceRevision: preview.sourceRevision,
  criteriaDigest: preview.criteriaDigest, previewPolicy: preview.previewPolicy,
  ownershipGaps, contentGaps, bothGaps, uniqueHeld: rows.length,
  ownershipPreviewChanges: changed.length,
  newlyQualified: 0, newPlatformRequests: 0, modelRequests: 0, businessWrites: 0,
  originalResult: { matched: 1, desired: 2, state: 'waiting', changed: false },
  limitations: [
    'Saved content metadata is not a fresh collection or valid interaction sample.',
    'A preflight interpretation improvement does not satisfy the five-video or median-like gate.',
    'Neither a null cursor nor observed older works proves complete account coverage.',
    'An orphan receipt is a coverage warning, not proof that qualifying videos exist or are absent.',
    'Original policy.2 results remain immutable; policy.3 is an offline preview only.'
  ], rows
};
await fs.writeFile(root + '/coverage-01.json', JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ out: root + '/coverage-01.json', ownershipGaps, contentGaps, bothGaps, uniqueHeld: rows.length, ownershipPreviewChanges: changed.length, newlyQualified: 0, changed: changed.map(r => ({ name: r.name, counts: r.metadataCounts, actions: r.nextActions })), businessWrites: 0 }));
