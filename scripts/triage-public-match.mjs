import {gapLabels,actionLabels} from '../src/discovery/triage-preview.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {hash,mergeSearchHits} from '../src/discovery/candidates.mjs';import {triageCandidates} from '../src/discovery/triage.mjs';import {denyOutboundNetwork} from './lib/outbound-guard.mjs';
const args=process.argv.slice(2);assert.equal(args.length,6);assert.deepEqual([args[0],args[2],args[4]],['--evaluation','--observations','--out-dir']);const guard=denyOutboundNetwork();
try{
 const sourceText=await fs.readFile(args[3],'utf8'),observations=JSON.parse(sourceText),evaluation=JSON.parse(await fs.readFile(args[1],'utf8'));
 assert.equal(observations.version,'public-match-observations.1');assert.equal(evaluation.version,'public-match-evaluation.1');assert.equal(evaluation.sourceSha256,createHash('sha256').update(sourceText).digest('hex'),'evaluation source mismatch');assert.equal(evaluation.sourceKind,'public_cached');
 const rows=new Map(observations.observations.map(o=>[o.bvid,o]));assert.equal(rows.size,observations.observations.length);
 const queries=evaluation.queries.map(q=>{
  assert.equal(q.input.sourceKind,'public_cached');assert.equal(q.input.asOf,observations.collectedAt);assert.equal(q.input.hits.length,rows.size);
  assert.equal(new Set(q.input.hits.map(h=>h.hitId)).size,rows.size);
  for(const h of q.input.hits){const o=rows.get(h.hitId);assert.ok(o,'unknown source observation');assert.equal(h.platform,'bilibili');assert.equal(h.creatorId,o.creatorId);assert.equal(h.creatorUrl,`https://space.bilibili.com/${o.creatorId}`);assert.equal(h.work.id,o.bvid);assert.equal(h.work.title,o.title);assert.equal(h.work.url,o.url);assert.equal(h.work.publishedAt,o.publishedAt);assert.equal(h.observedAt,o.observedAt);assert.equal(h.name,o.name);assert.equal(h.bio,o.bio);}
  const merged=mergeSearchHits(q.input),quality={scope:merged.scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>{const o=rows.get(e.work.id);return {evidenceId:e.evidenceId,titleComplete:!o.titleTruncated,profileComplete:!o.bioTruncated};})),coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'curated',contiguous:false,workIds:c.evidence.filter(e=>e.work).map(e=>e.work.id)}))};
  const experimental=q.variants.find(v=>v.name==='exploratory_synonyms_and_single_work_not_validated');assert.ok(experimental,'explicit development vocabulary required');
  const rule={...experimental.ranking.rule,minimumSupportingWorks:2};
  return {queryId:q.queryId,vocabularyStatus:'development_only_not_validated',triage:triageCandidates(merged,rule,quality)};
 });
 const report={version:'public-match-triage.1',sourceKind:'public_cached',sourceSha256:evaluation.sourceSha256,sourceEvaluationDigest:hash(evaluation),asOf:observations.collectedAt,platformAcceptance:'not_verified',actualPaidCalls:0,externalModelCalls:0,network:guard.snapshot(),queries};
 const out=path.resolve(args[5]);await fs.mkdir(out);await fs.writeFile(path.join(out,'triage.json'),JSON.stringify(report,null,2),{flag:'wx'});
 const labels={unclassified:'未分类，不等于不相关',potentially_relevant:'潜在相关',needs_evidence:'待补证据',recommendable:'内容规则可推荐，待人员确认',needs_review:'冲突/排除词待核查'};
 const lines=['# 公开样本分层结果','','本文件是离线开发结果。未执行取数、补证、名单确认或发送。词表仍待独立验证。',''];
 for(const q of queries){lines.push(`## ${q.queryId}`,'','| 作者ID | 分层 | 可核实近期作品（样本） | 独立主题支持 | 证据缺口 | 下一步（未执行） |','| --- | --- | --- | --- | --- | --- |');for(const r of q.triage.results)lines.push(`| ${r.candidateKey} | ${labels[r.state]} | ${r.usableRecentWorkCount} | ${r.independentSupportingWorkCount} | ${r.gaps.map(g=>gapLabels[g]??g).join('；')} | ${r.plan.actions.map(a=>actionLabels[a.kind]??a.kind).join('；')||'等待人员核查'} |`);lines.push('');}
 await fs.writeFile(path.join(out,'triage.md'),lines.join('\n'),{flag:'wx'});
 console.log(JSON.stringify({out,queries:queries.map(q=>({queryId:q.queryId,states:q.triage.results.reduce((s,r)=>(s[r.state]=(s[r.state]??0)+1,s),{})})),network:report.network},null,2));
}finally{guard.restore();}

