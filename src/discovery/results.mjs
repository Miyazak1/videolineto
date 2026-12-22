import { mergeSearchHits, canonical } from './candidates.mjs';
import { rankCandidates } from './matching.mjs';
import { summarizeWorks, calculateWorkGrowth, selectWorkAgePoint } from './analytics.mjs';
import { validateObservation } from './verification-plan.mjs';

// Read model only; callers must load authorized project records before constructing it.
export function buildDiscoveryResults({ dataset, observations }) {
  if (dataset?.version !== 'discovery-eval.1' || !Array.isArray(dataset.queries) ||
      !dataset.queries.length || dataset.queries.length > 100 || !Array.isArray(observations) || observations.length > 10000)
    throw new TypeError('bounded result dataset required');
  if (new Set(dataset.queries.map(q => q.input.scope.queryId)).size !== dataset.queries.length) throw new TypeError('duplicate query');
  const queryMap = new Map(dataset.queries.map(q => [q.input.scope.queryId, q]));
  const checked = observations.map(entry => {
    if (Object.keys(entry).sort().join(',') !== 'observation,scope') throw new TypeError('invalid observation envelope');
    const q = queryMap.get(entry.scope?.queryId);
    if (!q || canonical(q.input.scope) !== canonical(entry.scope)) throw new TypeError('foreign observation scope');
    return { scope: structuredClone(entry.scope), observation: validateObservation(entry.observation) };
  });
  const queries = dataset.queries.map(q => {
    if (q.input.scope.projectId !== dataset.scope.projectId || q.input.scope.runId !== dataset.scope.runId ||
        q.input.sourceKind !== dataset.sourceKind) throw new TypeError('dataset scope mismatch');
    const merged = mergeSearchHits(q.input), ranking = rankCandidates(merged, q.rule);
    const scoped = checked.filter(e => e.scope.queryId === q.input.scope.queryId);
    for (const e of scoped) if (!merged.candidates.some(c => c.platform === e.observation.platform && c.creatorId === e.observation.creatorId))
      throw new TypeError('observation owner not in candidate pool');
    const candidates = merged.candidates.map(c => {
      const conflictedWorks = new Set(c.evidence.filter(e => e.workAttribution === 'conflicting').map(e => e.work.id));
      const rows = scoped.filter(e => e.observation.platform === c.platform && e.observation.creatorId === c.creatorId &&
        !conflictedWorks.has(e.observation.workId)).map(e => e.observation);
      const options = { platform: c.platform, creatorId: c.creatorId, asOf: q.input.asOf };
      const summary = summarizeWorks(rows, options);
      const works = summary.works.map(w => {
        const evidence = c.evidence.filter(e => e.work?.id === w.workId);
        const titles = new Set(evidence.filter(e => e.observedAt === evidence[0]?.observedAt).map(e => e.work.title).filter(Boolean));
        const workRows = rows.filter(r => r.workId === w.workId);
        return { ...w, title: titles.size === 1 ? [...titles][0] : null,
          titleState: titles.size > 1 ? 'conflicting' : titles.size ? 'available' : 'not_provided',
          growth: Object.fromEntries(['plays', 'likes'].map(metric => [metric,
            calculateWorkGrowth(workRows, { ...options, workId: w.workId, metric })])),
          agePoints: Object.fromEntries([1, 3, 7].map(day => [day,
            selectWorkAgePoint(workRows, { ...options, workId: w.workId, metric: 'likes', day })])) };
      });
      return { key: c.key, candidateId: c.candidateId, platform: c.platform, creatorId: c.creatorId,
        profile: c.profile, match: ranking.results.find(r => r.candidateKey === c.key),
        evidence: c.evidence, summary: { ...summary, works },
        dataState: rows.length ? 'sample_available' : 'not_collected',
        flags: [...(c.unresolvedProfileConflict ? ['profile_conflict'] : []),
          ...(c.evidence.some(e => e.workAttribution === 'conflicting') ? ['work_owner_conflict'] : []),
          ...(rows.some(r => r.freshness === 'cached') ? ['cached_observations'] : [])] };
    });
    return { scope: merged.scope, asOf: merged.asOf, rule: ranking.rule, candidates,
      conflicts: merged.conflicts, rejected: merged.rejected,
      inputHitCount: merged.inputHitCount, evidenceCount: merged.evidenceCount,
      recommendedCount: candidates.filter(c => ['matched_profile', 'matched_titles'].includes(c.match.state)).length };
  });
  return { version: 'discovery-results.1', sourceKind: dataset.sourceKind, scope: dataset.scope,
    previewOnly: true, platformVerified: false, modelUsed: false, actualPaidCalls: 0, queries };
}
