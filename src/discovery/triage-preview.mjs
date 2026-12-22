import {createHash} from 'node:crypto';
import {prioritizeEvidence,priorityLabels} from './evidence-priority.mjs';
export const stateLabels={recommendable:'内容规则可推荐',needs_review:'冲突待核查',needs_evidence:'待补证据',potentially_relevant:'潜在相关',unclassified:'未分类'};
export const gapLabels={identity_or_text_conflict:'作者归属或文本冲突',excluded_terms_need_review:'排除词需核查',topic_dimensions_not_supported_together:'主题维度尚未共同满足',profile_completeness_unknown_or_truncated:'简介缺失或截断',titles_incomplete_or_unknown:'标题缺失或截断',observations_stale:'观察已过期',publication_old_or_unknown:'发布时间过旧或未知',recent_chronological_coverage_unverified:'近期连续采样未核实',recent_complete_sample_below_minimum:'完整近期样本不足10条',independent_topic_support_below_minimum:'独立主题支持不足2条'};
export const actionLabels={review_conflicts_or_exclusions:'先核查冲突或排除词语境',review_relevance_before_expansion:'先核查相关性，再决定是否扩样',verify_complete_profile:'核实完整简介',retrieve_complete_observed_titles:'补全已有作品标题',obtain_recent_chronological_sample:'取得连续近期10条，必要时最多30条',review_topic_dimensions_and_synonyms:'核查主题维度及同义词'};
gapLabels.reference_sample_below_ten='近期可用样本不足10条（质量提示，不阻断内容推荐）';
gapLabels.known_profile_work_missing='已知作品未出现在主页（覆盖提示，不自动否定账号）';
actionLabels.obtain_independent_topic_evidence='补充不同作品的主题证据，无须先补齐全量';
actionLabels.review_sample_quality='复核样本覆盖与偏差，改善表现统计';
const demand=(ok,message)=>{if(!ok)throw new TypeError(message);};
export function buildTriagePreview(report,sourceText){
 const source=JSON.parse(sourceText);demand(source.version==='public-match-observations.1'&&report.version==='public-match-triage.1'&&report.sourceKind==='public_cached','public triage source required');
 demand(report.sourceSha256===createHash('sha256').update(sourceText).digest('hex'),'source digest mismatch');
 demand(report.asOf===source.collectedAt,'source time mismatch');
 const observed=new Map(source.observations.map(o=>[o.bvid,o]));const owners=new Map();for(const o of source.observations){demand(o.url===`https://www.bilibili.com/video/${o.bvid}/`&&/^[1-9][0-9]*$/.test(o.creatorId),'invalid public URL or owner');if(!owners.has(o.creatorId)||owners.get(o.creatorId).observedAt<o.observedAt)owners.set(o.creatorId,o);}
 const names={undergraduate:'英国本科信息',storage:'桌面与书桌布置',fitness:'居家与无器械训练'},seen=new Set();let project,run;
 const queries=report.queries.map(q=>{
  demand(Object.hasOwn(names,q.queryId)&&!seen.has(q.queryId),'unknown or duplicate query');seen.add(q.queryId);const t=q.triage;demand(['candidate-triage.1','candidate-triage.2'].includes(t.version)&&t.sourceKind==='public_cached'&&t.executionAllowed===false&&t.scope.queryId===q.queryId,'invalid read-only query');
  project??=t.scope.projectId;run??=t.scope.runId;demand(t.scope.projectId===project&&t.scope.runId===run&&t.asOf===report.asOf,'mixed project, run or time');
  const keys=new Set();const candidates=t.results.map(r=>{
   const creatorId=r.candidateKey.replace(/^bilibili:/,'');const p=owners.get(creatorId);demand(p&&r.candidateKey===`bilibili:${creatorId}`&&!keys.has(r.candidateKey),'unknown or duplicate candidate');keys.add(r.candidateKey);
   demand(Object.hasOwn(stateLabels,r.state)&&r.plan.executionAllowed===false&&r.shortlistConfirmed===false&&r.commercialFit==='not_assessed','unexpected execution or approval');
   demand(r.plan.scope.projectId===project&&r.plan.scope.runId===run&&r.plan.scope.queryId===q.queryId&&r.plan.candidateKey===r.candidateKey,'plan scope mismatch');
   demand(/^[a-f0-9]{64}$/.test(r.plan.basisDigest),'invalid plan digest');
   const works=r.works.map(w=>{const o=observed.get(w.workId);demand(o&&o.creatorId===creatorId&&o.title===w.title,'work owner or title mismatch');return {id:o.bvid,title:o.title,url:o.url,publishedAt:o.publishedAt,observedAt:o.observedAt,titleTruncated:o.titleTruncated,matches:w.matches,conflict:w.conflict,complete:w.complete,recent:w.recent,fresh:w.fresh,supporting:w.supporting};});
   const actions=r.plan.actions.map(a=>{demand(Object.hasOwn(actionLabels,a.kind)&&a.automatic===false,'unknown or executable action');return {kind:a.kind,label:actionLabels[a.kind],optional:a.optional??false,workIds:a.workIds??[],targetDistinctWorks:a.targetDistinctWorks??null,maximumDistinctWorks:a.maximumDistinctWorks??null,shortfall:a.shortfall??null};});
   return {key:r.candidateKey,name:p.name||creatorId,bio:p.bio,profileUrl:`https://space.bilibili.com/${creatorId}`,state:r.state,stateLabel:stateLabels[r.state],policyVersion:r.policyVersion,blockingGaps:r.blockingGaps,dataQualityWarnings:r.dataQualityWarnings,confidence:r.confidence,contentAssessment:r.contentAssessment,sampleQuality:r.sampleQuality,gaps:r.gaps.map(code=>{demand(Object.hasOwn(gapLabels,code),'unknown gap');return {code,label:gapLabels[code]};}),profileMatches:r.profileMatches,works,usableRecentWorkCount:r.usableRecentWorkCount,independentSupportingWorkCount:r.independentSupportingWorkCount,eligibleSupportingWorkCount:r.eligibleSupportingWorkCount,basisDigest:r.plan.basisDigest,actions};
  });
  demand(keys.size===owners.size,'partial candidate set');for(const c of candidates)c.priority=prioritizeEvidence(c);return {id:q.queryId,name:names[q.queryId],policy:t.policy,candidates};
 });
 demand(queries.length===3,'three frozen queries required');
 return {version:'triage-preview.1',sourceKind:'public_cached',asOf:report.asOf,creatorCount:owners.size,workCount:observed.size,executionAllowed:false,platformAcceptance:'not_verified',stateLabels,gapLabels,priorityLabels,queries};
}


