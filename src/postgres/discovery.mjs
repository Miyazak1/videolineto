import { AsyncTransactions } from '../async-transactions.mjs';
import { demand, digest } from '../domain.mjs';
import { buildDiscoveryResults } from '../discovery/results.mjs';
import { analyticsVersion } from '../discovery/analytics.mjs';

const schema = async tx => {
  demand((await tx.query("SELECT to_regclass('media_discovery.meta') AS relation")).rows[0].relation,
    'discovery_unavailable', '发现结果存储未安装；需独立维护，不自动迁移');
  const meta = await tx.query('SELECT version FROM media_discovery.meta');
  demand(meta.rowCount === 1 && meta.rows[0].version === 1, 'schema_incompatible', '发现结果存储版本不兼容');
};
// Offline maintenance fixture writer only. No UI/Agent or real-provider ingestion action.
export async function storeSyntheticDiscoveryBatch(pool, { spaceId, projectId, batchId, fixture }) {
  demand(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(spaceId) && typeof spaceId === 'string', 'invalid_input', '空间无效');
  for (const v of [projectId, batchId]) demand(typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v), 'invalid_input', '批次或项目编号无效');
  demand(fixture?.dataset?.sourceKind === 'synthetic' && fixture.dataset.scope.projectId === projectId,
    'synthetic_only', '仅接受当前项目合成验证资料');
  const encoded = JSON.stringify(fixture);
  demand(Buffer.byteLength(encoded) <= 8 * 1024 * 1024, 'invalid_input', '合成批次过大');
  fixture = JSON.parse(encoded); // Freeze the request before asynchronous work.
  const document = buildDiscoveryResults(fixture), hash = digest(fixture);
  return new AsyncTransactions(pool).transaction(async tx => {
    await schema(tx);
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['discovery', spaceId, batchId])]);
    const project = (await tx.query('SELECT product_version,config_version FROM media_core.media_projects WHERE space_id=$1 AND project_id=$2 FOR SHARE', [spaceId, projectId])).rows[0];
    demand(project, 'access_denied', '项目不可用');
    const existing = (await tx.query('SELECT project_id,input_digest FROM media_discovery.batches WHERE space_id=$1 AND batch_id=$2', [spaceId, batchId])).rows[0];
    if (existing) { demand(existing.project_id === projectId && existing.input_digest === hash, 'batch_conflict', '原批次绑定了其他输入'); return { batchId, replayed: true }; }
    await tx.query(`INSERT INTO media_discovery.batches(space_id,project_id,batch_id,run_id,source_kind,input_digest,contract_version,product_version,config_version,producer)
      VALUES($1,$2,$3,$4,'synthetic',$5,$6,$7,$8,'offline-synthetic-fixture')`,
    [spaceId, projectId, batchId, document.scope.runId, hash, document.version, project.product_version, project.config_version]);
    for (const q of document.queries) {
      const original = fixture.dataset.queries.find(v => v.input.scope.queryId === q.scope.queryId);
      const { candidates, ...baseMetadata } = q;
      const metadata = { ...baseMetadata, engineVersions: { matching: 'literal-match.1', analytics: analyticsVersion,
        evidence: 'candidate-evidence.1' }, ruleDigest: digest(q.rule) };
      await tx.query('INSERT INTO media_discovery.queries VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb)',
        [spaceId, projectId, batchId, q.scope.queryId, JSON.stringify(original.input), JSON.stringify(original.rule), JSON.stringify(metadata)]);
      for (const c of candidates) {
        const { evidence, ...materialized } = c;
        await tx.query('INSERT INTO media_discovery.candidates VALUES($1,$2,$3,$4,$5,$6::jsonb)',
          [spaceId, projectId, batchId, q.scope.queryId, c.key, JSON.stringify(materialized)]);
        for (const e of evidence) await tx.query('INSERT INTO media_discovery.evidence VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',
          [spaceId, projectId, batchId, q.scope.queryId, c.key, e.evidenceId, JSON.stringify(e)]);
      }
    }
    const observations = new Map();
    for (const e of fixture.observations) {
      const r = e.observation, key = JSON.stringify([e.scope.queryId, r.platform, r.creatorId, r.workId, Date.parse(r.observedAt)]);
      if (observations.has(key)) demand(digest(observations.get(key).observation) === digest(r), 'snapshot_conflict', '重复观察冲突');
      observations.set(key, e);
    }
    for (const e of observations.values()) {
      const r = e.observation;
      await tx.query('INSERT INTO media_discovery.observations VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
        [spaceId, projectId, batchId, e.scope.queryId, `${r.platform}:${r.creatorId}`, r.workId, r.observedAt, JSON.stringify(r)]);
    }
    return { batchId, replayed: false, queries: document.queries.length };
  });
}

// Called inside MediaService's authenticated transaction AFTER current project.read.
export async function readDiscovery(tx, actor, command, input, project) {
  await schema(tx);
  if (command === 'discoveryBatches') {
    const rows = (await tx.query(`SELECT batch_id,run_id,source_kind,contract_version,product_version,config_version,created_at
      FROM media_discovery.batches WHERE space_id=$1 AND project_id=$2 ORDER BY created_at DESC,batch_id LIMIT 21`, [actor.spaceId, input.projectId])).rows;
    return { projectId: input.projectId, batches: rows.slice(0, 20), hasMore: rows.length > 20, readOnly: true };
  }
  const base = [actor.spaceId, input.projectId, input.batchId];
  const batch = (await tx.query('SELECT * FROM media_discovery.batches WHERE space_id=$1 AND project_id=$2 AND batch_id=$3', base)).rows[0];
  demand(batch, 'access_denied', '当前范围内批次不可用');
  demand(batch.contract_version==='discovery-results.1','schema_incompatible','此批次结果格式不受当前阅读器支持');
  const queries = (await tx.query('SELECT query_id,result_metadata FROM media_discovery.queries WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 ORDER BY query_id', base)).rows;
  const candidates = (await tx.query('SELECT query_id,candidate_key,materialized_result FROM media_discovery.candidates WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 ORDER BY query_id,candidate_key', base)).rows;
  const evidence = (await tx.query("SELECT query_id,candidate_key,payload FROM media_discovery.evidence WHERE space_id=$1 AND project_id=$2 AND batch_id=$3 ORDER BY query_id,payload->>'observedAt' DESC,evidence_id", base)).rows;
  return { projectId: input.projectId, batchId: input.batchId, sourceKind: batch.source_kind,
    contractVersion: batch.contract_version, recordedBasis: { productVersion: batch.product_version, configVersion: batch.config_version },
    basisCurrent: batch.product_version === project.product_version && batch.config_version === project.config_version,
    readOnly: true, platformVerified: false,
    queries: queries.map(q => ({ ...q.result_metadata, candidates: candidates.filter(c => c.query_id === q.query_id).map(c =>
      ({ ...c.materialized_result, evidence: evidence.filter(e => e.query_id === q.query_id && e.candidate_key === c.candidate_key).map(e => e.payload) })) })) };
}
