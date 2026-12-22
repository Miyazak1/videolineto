import test from 'node:test';import assert from 'node:assert/strict';
import{mergeSearchHits,hash}from'../src/discovery/candidates.mjs';
import{triageCandidates,triageCandidatesLegacy}from'../src/discovery/triage.mjs';
import{createSupplementContext,previewSupplement}from'../src/discovery/manual-supplement.mjs';
const scope={projectId:'policy_test',runId:'r',queryId:'q'},asOf='2026-12-03T14:00:00Z',rule={groups:[{id:'topic',terms:['留学']}]};
const hit=(id,title='本科留学申请',creatorId='MS4synthetic_author')=>({scope,hitId:`h_${creatorId}_${id}`,platform:'douyin',creatorId,
 creatorUrl:`https://www.douyin.com/user/${creatorId}`,name:'测试作者',bio:null,observedAt:asOf,
 source:{kind:'browser_seed',keyword:'synthetic',pageToken:null,rank:1,url:`https://www.douyin.com/video/${id}`},
 work:{id:String(id),url:`https://www.douyin.com/video/${id}`,title,publishedAt:'2026-11-20T00:00:00Z'}});
function fixture(hits=[hit(1),hit(2)]){const merged=mergeSearchHits({scope,sourceKind:'synthetic',asOf,hits});return{merged,quality:{scope,mergedDigest:hash(merged),
 evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:true,profileComplete:null}))),
 coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'unknown',contiguous:false,workIds:[]}))}};}
const evaluate=f=>triageCandidates(f.merged,rule,f.quality);
test('two independent usable content works recommend despite unknown coverage and fewer than ten works',()=>{
 const f=fixture(),r=evaluate(f).results[0];assert.equal(r.state,'recommendable');assert.equal(r.eligibleSupportingWorkCount,2);
 assert.equal(r.selectedSupportingWorkCount,0);assert.equal(r.blockingGaps.length,0);
 assert.ok(r.dataQualityWarnings.includes('reference_sample_below_ten'));assert.ok(r.dataQualityWarnings.includes('recent_chronological_coverage_unverified'));
 assert.equal(r.confidence.level,'limited');assert.equal(r.sampleQuality.fullAccountCoverageVerified,false);
 assert.equal(triageCandidatesLegacy(f.merged,rule,f.quality).results[0].state,'needs_evidence');
 const partial=fixture([hit(1),hit(2),hit(3,'日常记录')]);
 const third=partial.merged.candidates[0].evidence.find(e=>e.work.id==='3');partial.quality.evidence.find(e=>e.evidenceId===third.evidenceId).titleComplete=null;
 const r2=evaluate(partial).results[0];assert.equal(r2.state,'recommendable');assert.ok(r2.dataQualityWarnings.includes('titles_incomplete_or_unknown'));
});
test('known missing profile work remains visible quality warning without suppressing adequate content',()=>{
 const f=fixture();f.quality.coverage[0].knownMissingWorkIds=['1'];const r=evaluate(f).results[0];assert.equal(r.state,'recommendable');
 assert.ok(r.dataQualityWarnings.includes('known_profile_work_missing'));assert.deepEqual(r.sampleQuality.knownMissingWorkIds,['1']);
 assert.equal(r.plan.actions[0].optional,true);assert.equal(r.shortlistConfirmed,false);assert.equal(r.commercialFit,'not_assessed');
});
test('missing or stale content evidence and duplicate work observations do not satisfy two-work requirement',()=>{
 const h=hit(1);for(const f of [fixture([h]),fixture([h,{...h,hitId:'duplicate'}]),fixture()]){
  if(f.merged.candidates[0].workCount===2)f.quality.evidence[0].titleComplete=null;
  assert.notEqual(evaluate(f).results[0].state,'recommendable');
 }
 const old=hit(1);old.observedAt='2026-11-01T00:00:00Z';old.work.publishedAt='2026-10-20T00:00:00Z';assert.notEqual(evaluate(fixture([old,hit(2)])).results[0].state,'recommendable');
});
test('name and bio keywords alone never bypass independent work evidence',()=>{
 const h=hit(1,'做饭日常');h.name='本科留学';h.bio='专业留学规划';const f=fixture([h]);for(const e of f.quality.evidence)e.profileComplete=true;
 assert.notEqual(evaluate(f).results[0].state,'recommendable');
});
test('identity conflicts and explicit exclusions still block even with many topic works',()=>{
 const f=fixture([hit(1),hit(2),hit(1,'本科留学申请','MS4other_author')]);assert.ok(evaluate(f).results.every(r=>r.state==='needs_review'));
 const g=fixture([hit(1,'不做留学'),hit(2),hit(3)]);const r=triageCandidates(g.merged,{...rule,excludedTerms:['不做']},g.quality).results[0];
 assert.equal(r.state,'needs_review');assert.ok(r.blockingGaps.includes('excluded_terms_need_review'));
});
test('content support outside selected statistics sample may count, without claiming representative sampling',()=>{
 const f=fixture([hit(1),hit(2),hit(3,'日常')]);f.quality.coverage[0].workIds=['3'];const r=evaluate(f).results[0];
 assert.equal(r.state,'recommendable');assert.equal(r.selectedSupportingWorkCount,0);assert.equal(r.eligibleSupportingWorkCount,2);
 assert.equal(r.statisticsScope,'sample_only_not_account_population_or_daily_growth');
});
test('cross-project, stale snapshot and foreign missing-work receipts fail closed',()=>{
 for(const change of ['scope','digest','foreign']){const f=fixture();if(change==='scope')f.quality.scope={...scope,projectId:'other'};
 if(change==='digest')f.quality.mergedDigest='bad';if(change==='foreign')f.quality.coverage[0].knownMissingWorkIds=['foreign'];assert.throws(()=>evaluate(f));}
});
test('policy version binds plan digest; quality labels do not grant execution or calibrated probability',()=>{
 const f=fixture(),current=evaluate(f),old=triageCandidatesLegacy(f.merged,rule,f.quality),r=current.results[0];
 assert.equal(current.version,'candidate-triage.2');assert.notEqual(current.ruleDigest,old.ruleDigest);assert.notEqual(r.plan.basisDigest,old.results[0].plan.basisDigest);
 assert.equal(r.plan.executionAllowed,false);assert.ok(r.plan.actions.every(a=>a.automatic===false));assert.equal(r.confidence.basis,'qualitative_evidence_quality_not_calibrated_probability');
});
test('supplement snapshots bind the content policy and reject legacy or altered policy contexts',()=>{
 const f=fixture(),input={scope,sourceKind:'synthetic',asOf,hits:[hit(1),hit(2)]};
 const marks=input.hits.map(h=>({hitId:h.hitId,titleComplete:true,profileComplete:null}));
 const c=createSupplementContext({input,rule,marks});
 assert.notEqual(c.baselineDigest,hash({input,rule,marks}));assert.equal(c.policyVersion,'content-evidence.2');
 const legacy=structuredClone(c);delete legacy.policyVersion;
 assert.throws(()=>previewSupplement(legacy,{}),/context_policy_version_mismatch/);
 const altered=structuredClone(c);altered.policyVersion='future_policy';assert.throws(()=>previewSupplement(altered,{}),/context_policy_version_mismatch/);
});
