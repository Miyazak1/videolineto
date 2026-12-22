export function evaluateRanking({ queryId, rankedKeys, judgments, k = 20, split, sourceKind, annotatorKind }) {
  if (typeof queryId !== 'string' || !queryId || !Number.isSafeInteger(k) || k < 1 || k > 100 ||
      !['development', 'holdout'].includes(split) || !['synthetic', 'public_cached', 'live_provider'].includes(sourceKind) ||
      !['synthetic', 'human', 'agent'].includes(annotatorKind)) throw new TypeError('explicit evaluation metadata required');
  if (!Array.isArray(rankedKeys) || rankedKeys.length > 10000 || rankedKeys.some(v => typeof v !== 'string' || !v) ||
      new Set(rankedKeys).size !== rankedKeys.length || !Array.isArray(judgments) || judgments.length > 10000) throw new TypeError('unique bounded ranking required');
  const labels = new Map();
  for (const j of judgments) {
    if (!j || Object.keys(j).sort().join(',') !== 'key,relevant' || typeof j.key !== 'string' || !j.key ||
        ![0, 1, null].includes(j.relevant) || labels.has(j.key)) throw new TypeError('unique explicit judgments required');
    labels.set(j.key, j.relevant);
  }
  const top = rankedKeys.slice(0, k), judged = top.filter(key => [0, 1].includes(labels.get(key)));
  const relevant = top.filter(key => labels.get(key) === 1), positives = [...labels.values()].filter(v => v === 1).length;
  const complete = top.length === k && judged.length === k;
  const precision = complete ? relevant.length / k : null;
  const allReturnedJudged = top.length > 0 && judged.length === top.length;
  const first = top.findIndex(key => labels.get(key) === 1);
  const eligibility = sourceKind !== 'synthetic' && annotatorKind === 'human' && split === 'holdout';
  return { version: 'ranking-quality.1', queryId, k, split, sourceKind, annotatorKind,
    annotationVerification: 'supplied_labels_not_authenticated_here', returnedCount: top.length, judgedCount: judged.length,
    relevantCount: relevant.length, unjudgedCount: top.length - judged.length, missingSlots: k - top.length,
    precisionAtK: precision, precisionOnReturned: allReturnedJudged ? relevant.length / top.length : null,
    precisionOnJudged: judged.length ? relevant.length / judged.length : null,
    relativeRecallOnJudgedPositives: positives ? relevant.length / positives : null, knownPositiveCount: positives,
    reciprocalRankAtK: complete ? (first < 0 ? 0 : 1 / (first + 1)) : null,
    diagnostics: { judgedFalsePositiveKeys: top.filter(key => labels.get(key) === 0),
      missedKnownPositiveKeys: [...labels].filter(([key, value]) => value === 1 && !top.includes(key)).map(([key]) => key),
      unjudgedReturnedKeys: top.filter(key => ![0, 1].includes(labels.get(key))) },
    trialGate: !eligibility ? 'not_eligible_source_or_split' : !complete ? 'insufficient_coverage_or_labels' :
      precision >= 0.8 ? 'meets_proposed_precision_on_supplied_labels' : 'below_proposed_precision',
    platformAcceptance: 'not_verified', caveats: ['relative_recall_is_not_platform_wide_recall',
      'synthetic_or_development_results_cannot_establish_real_search_quality'] };
}
