import { mergeSearchHits, hash } from './candidates.mjs';
import { triageCandidates } from './triage.mjs';
import { summarizeWorks } from './analytics.mjs';
import { validateObservation } from './verification-plan.mjs';

const observation = work => validateObservation(Object.fromEntries(['platform', 'creatorId', 'workId', 'sourceUrl',
  'publishedAt', 'observedAt', 'providerDataAt', 'freshness', 'metrics', 'workType'].map(k => [k, work[k]])));
const canonicalWorkUrl = id => `https://www.douyin.com/video/${id}`;

// A pure, local report. No persistence to business objects, network or approvals.
export function buildDouyinCaptureReport(capture, { scope, rule, sourceKind = 'live_browser' }) {
  if (!['live_browser', 'synthetic'].includes(sourceKind) || capture?.version !== 'douyin-browser-capture.2' ||
      !Array.isArray(capture.samples) || capture.samples.length > 5 || !capture.finishedAt) throw new TypeError('bounded completed capture required');
  const hits = [], baselines = [], accepted = [], rejected = [], perAuthor = new Map();
  for (let index = 0; index < capture.samples.length; index++) {
    const sample = capture.samples[index];
    if (!Array.isArray(sample.works) || sample.works.length > 30) throw new TypeError('bounded sample required');
    const reject = (workId, reason) => rejected.push({ sampleIndex: index, workId, reason });
    if (sample.identityBasis !== 'exact_seed_work_response' || !/^MS4[A-Za-z0-9_-]{7,197}$/.test(sample.creatorId ?? '') ||
        sample.profileUrl !== `https://www.douyin.com/user/${sample.creatorId}` || !/^\d{10,30}$/.test(sample.seedWorkId ?? '') ||
        sample.seedUrl !== canonicalWorkUrl(sample.seedWorkId) ||
        sample.seedEvidence?.workId !== sample.seedWorkId || sample.seedEvidence?.creatorId !== sample.creatorId ||
        sample.seedEvidence?.sourceUrl !== sample.seedUrl || sample.seedEvidence?.provenance !== 'ordinary_browser_response') {
      reject(null, 'target_seed_identity_not_bound'); continue;
    }
    try { observation(sample.seedEvidence); } catch { reject(null, 'invalid_seed_observation'); continue; }
    const profile = { scope, hitId: `seed_${index}`, platform: 'douyin', creatorId: sample.creatorId,
      creatorUrl: sample.profileUrl, name: typeof sample.observedName === 'string' ? sample.observedName : null,
      bio: null, observedAt: sample.finishedAt ?? capture.finishedAt,
      source: { kind: 'browser_seed', keyword: '已知作品入口，非平台搜索结果', pageToken: null, rank: index + 1, url: sample.seedUrl }, work: null };
    baselines.push(profile); hits.push(profile);
    for (const work of sample.works) {
      try {
        if (work.creatorId !== sample.creatorId || work.platform !== 'douyin' || !/^\d{10,30}$/.test(work.workId) ||
            work.sourceUrl !== canonicalWorkUrl(work.workId) || work.provenance !== 'ordinary_browser_response') throw new Error('identity');
        const row = observation(work);
        if (Date.parse(row.observedAt) > Date.parse(capture.finishedAt)) throw new Error('future');
        // Response counters remain inspectable but cannot silently become verified
        // public metrics before comparison with their visible page labels.
        if (!perAuthor.has(work.creatorId)) perAuthor.set(work.creatorId, new Map());
        const rows = perAuthor.get(work.creatorId), old = rows.get(work.workId);
        if (old && hash(old) !== hash(work)) { reject(work.workId, 'duplicate_work_requires_reconciliation'); continue; }
        rows.set(work.workId, work); accepted.push(work);
        hits.push({ ...profile, hitId: `work_${index}_${work.workId}`, observedAt: work.observedAt,
          source: { ...profile.source, kind: 'browser_profile_work', url: work.sourceUrl },
          work: { id: work.workId, url: work.sourceUrl, title: typeof work.title === 'string' ? work.title.slice(0, 2000) : null,
            publishedAt: work.publishedAt } });
      } catch { reject(work?.workId ?? null, 'invalid_or_cross_author_observation'); }
    }
  }
  const analyze = evidence => {
    const merged = mergeSearchHits({ scope, sourceKind, asOf: capture.finishedAt, hits: evidence });
    const quality = { scope, mergedDigest: hash(merged), evidence: merged.candidates.flatMap(c => c.evidence.map(e =>
      ({ evidenceId: e.evidenceId, titleComplete: null, profileComplete: null }))), coverage: merged.candidates.map(c =>
      ({ candidateKey: c.key, evidenceDigest: hash(c.evidence), selection: 'unknown', contiguous: false,
        workIds: [...new Set(c.evidence.filter(e => e.work).map(e => e.work.id))].slice(0, 30) })) };
    return { merged, triage: triageCandidates(merged, rule, quality) };
  };
  const before = analyze(baselines), after = analyze(hits);
  return { version: 'douyin-capture-preflight.1', sourceKind, captureDigest: hash(capture), scope,
    asOf: capture.finishedAt, before, after, rejected,
    authors: after.merged.candidates.map(c => {
      const works = [...(perAuthor.get(c.creatorId)?.values() ?? [])];
      const a = before.triage.results.find(r => r.candidateKey === c.key), b = after.triage.results.find(r => r.candidateKey === c.key);
      return { creatorId: c.creatorId, name: c.profile.name, profileUrl: `https://www.douyin.com/user/${c.creatorId}`,
        before: { state: a.state, works: 0 }, after: { state: b.state, works: works.length }, gaps: b.gaps,
        statistics: summarizeWorks(works.map(observation), { platform: 'douyin', creatorId: c.creatorId, asOf: capture.finishedAt }),
        works, statisticsMeaning: 'unverified_browser_response_counters', metricsPageVerified: false,
        recentCoverageProven: false, growthTrend: 'not_available_single_observation_unknown_source_freshness' };
    }),
    boundaries: ['known_seed_trial_not_bulk_search_acceptance', 'profile_and_title_completeness_unverified',
      'response_counters_require_visible_page_semantics_check', 'sampling_not_proven_recent_contiguous',
      'no_business_shortlist_write_or_confirmation', 'single_capture_does_not_prove_growth_trend'],
    acceptedWorkCount: accepted.length, businessWrites: 0, paidCalls: 0, platformAcceptance: 'not_verified' };
}
