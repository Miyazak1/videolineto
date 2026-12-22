import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeSearchHits } from '../src/discovery/candidates.mjs';
import { rankCandidates } from '../src/discovery/matching.mjs';
import { evaluateRanking } from '../src/discovery/quality.mjs';
import { denyOutboundNetwork } from './lib/outbound-guard.mjs';
import { syntheticDiscoveryDataset } from './lib/discovery-eval-fixture.mjs';

const guard = denyOutboundNetwork();
try {
  const args = process.argv.slice(2);
  const synthetic = args.length === 3 && args[0] === '--synthetic' && args[1] === '--out-dir';
  if (!synthetic && (args.length !== 4 || args[0] !== '--dataset' || args[2] !== '--out-dir'))
    throw new Error('--dataset <json> --out-dir <new directory> OR --synthetic --out-dir <new directory> required');
  const dataset = synthetic ? syntheticDiscoveryDataset() : JSON.parse(await fs.readFile(args[1], 'utf8'));
  if (dataset.version !== 'discovery-eval.1' || !Array.isArray(dataset.queries) ||
      !dataset.queries.length || dataset.queries.length > 100 || !dataset.scope ||
      new Set(dataset.queries.map(q => q.input?.scope?.queryId)).size !== dataset.queries.length) throw new Error('invalid dataset');
  const queries = dataset.queries.map(q => {
    if (q.input.sourceKind !== dataset.sourceKind || q.input.scope.projectId !== dataset.scope.projectId ||
        q.input.scope.runId !== dataset.scope.runId) throw new Error('dataset scope/source mismatch');
    const merged = mergeSearchHits(q.input), ranking = rankCandidates(merged, q.rule);
    // Unknown/excluded matches remain in diagnostic results, not the recommendation list.
    const recommended = ranking.results.filter(r => ['matched_profile', 'matched_titles'].includes(r.state));
    const quality = evaluateRanking({ queryId: q.input.scope.queryId, rankedKeys: recommended.map(r => r.candidateKey),
      judgments: q.judgments, k: q.k ?? 20, split: dataset.split, sourceKind: dataset.sourceKind, annotatorKind: dataset.annotatorKind });
    return { merged, ranking, recommendedKeys: recommended.map(r => r.candidateKey), quality };
  });
  const report = { version: 'discovery-eval.1', sourceKind: dataset.sourceKind, split: dataset.split,
    annotatorKind: dataset.annotatorKind, platformVerified: false, modelUsed: false,
    queryCount: queries.length, actualPaidCalls: 0, network: guard.snapshot(), queries };
  const out = path.resolve(args[synthetic ? 2 : 3]); await fs.mkdir(out);
  if (synthetic) await fs.writeFile(path.join(out, 'synthetic-dataset.json'), JSON.stringify(dataset, null, 2), { flag: 'wx' });
  await fs.writeFile(path.join(out, 'evaluation.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  // Deliberately omit rule scores/ranks and prefilled judgments from this review sheet.
  const annotation = { version: 'annotation-task.1', sourceKind: dataset.sourceKind,
    reviewState: 'unreviewed', notes: 'Fill judgments independently. Synthetic review never proves real platform quality.',
    queries: queries.map(q => ({ queryId: q.merged.scope.queryId,
      requiredGroups: q.ranking.rule.groups, excludedTerms: q.ranking.rule.excludedTerms,
      judgments: q.merged.candidates.map(c => ({ key: c.key, relevant: null })),
      evidence: q.merged.candidates.map(c => ({ key: c.key, profile: c.profile,
        sources: c.evidence.map(e => ({ evidenceId: e.evidenceId, profileUrl: e.creatorUrl,
          observedAt: e.observedAt, source: e.source, work: e.work, workAttribution: e.workAttribution })) })) })) };
  await fs.writeFile(path.join(out, 'annotation-template.json'), JSON.stringify(annotation, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ sourceKind: report.sourceKind, queryCount: queries.length, actualPaidCalls: 0,
    network: report.network, results: queries.map(q => ({ queryId: q.quality.queryId,
      candidates: q.merged.candidateCount, recommendations: q.recommendedKeys.length,
      precisionAtK: q.quality.precisionAtK, trialGate: q.quality.trialGate })), outDir: out }));
} finally { guard.restore(); }
