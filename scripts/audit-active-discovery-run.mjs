import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {hash} from '../src/discovery/candidates.mjs';
import {assessActivePreflight,rankActiveDiscoveries} from '../src/discovery/active-discovery.mjs';import {summarizeGoalPerformance} from '../src/discovery/collection-goals.mjs';
import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';
const root=process.argv[2],reportFile=process.argv[3]??'funnel-audit-01.json';assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(root??''));assert(/^funnel-audit-\d{2}\.json$/.test(reportFile));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),plan=await read(root+'/plan.json'),run=await read(root+'/summary.json');assert.equal(hash(plan),run.planDigest);
const allWorks=[],preflightReceipts=new Map(),cost={preflightActiveMs:0,metricActiveMs:0,reusedPreflightActiveMs:0,reusedMetricActiveMs:0,preflightNavigations:0,metricNavigations:0,metricDetailVisits:0,searchWallMs:0};
for(const s of run.searches){const source=await read(s.sourceRef);assert.equal(hash(source),s.sourceDigest);assert.equal(source.keyword,s.keyword);allWorks.push(...source.works);if(s.newSearch!==false)cost.searchWallMs+=Date.parse(source.finishedAt)-Date.parse(source.startedAt);}
const leads=rankActiveDiscoveries({works:allWorks,excludeCreatorIds:plan.excludeCreatorIds,criteria:plan.criteria,asOf:run.finishedAt});
for(const p of run.preflights){
 assert(!plan.excludeCreatorIds.includes(p.creatorId));const value=await read(p.resultRef);assert.equal(hash(value),p.resultDigest);const capture=await read(value.captureRef);assert.equal(hash(capture),value.captureDigest);
 const raw=capture.rows.find(r=>r.creatorId===p.creatorId);assert(raw&&raw.preflightOnly&&!raw.performance);assert(raw.timeline.every(w=>!w.metrics&&!w.playProbe));
 const {captureRef,captureDigest,discoveryBasisRef,captureState,sourceKind,...view}=value;
 assert.equal(hash(assessActivePreflight({raw,criteria:plan.criteria,asOf:view.asOf,policyVersion:view.version})),hash(view));assert.equal(view.statisticsCollected,false);
 assert.equal(raw.content.detailAttempts,0);assert.equal(raw.details.length,0);cost.preflightActiveMs+=capture.timeBudget.activeUsedMs;cost.preflightNavigations+=capture.navigations;
 if((plan.reuseAuthorCaptures??[]).some(r=>r.creatorId===p.creatorId&&r.preflightCaptureRef===value.captureRef))cost.reusedPreflightActiveMs+=capture.timeBudget.activeUsedMs;
 preflightReceipts.set(p.creatorId,{value,capture,summary:p});
}
const metrics=[];for(const m of run.metricResults){
 const receipt=await read(m.resultRef);assert.equal(hash(receipt),m.resultDigest);const preflight=preflightReceipts.get(m.creatorId);assert(preflight);assert.equal(preflight.value.state,'ready_for_metrics');
 assert.equal(receipt.preflightDigest,hash(preflight.value));assert.equal(receipt.preflightRef,preflight.summary.resultRef);
 assert(Date.parse(receipt.metricsStartedAt)>=Date.parse(preflight.capture.finishedAt));const capture=await read(receipt.metricsCaptureRef);assert.equal(hash(capture),receipt.metricsCaptureDigest);
 const raw=capture.rows.find(r=>r.creatorId===m.creatorId);assert(raw);const stats=receipt.row.statisticsByType;
 for(const type of ['video','image'])assert.equal(hash(summarizeGoalPerformance(raw,stats[type].asOf,capture.policy).byType[type]),hash(stats[type]));
 assert.equal(hash(assessEvidenceCompleteSearchGoal(receipt.row,plan.criteria)),hash(receipt.assessment));
 for(const type of Object.values(stats))assert(type.works.every(w=>w.metrics.plays?.value===null));
 cost.metricActiveMs+=capture.timeBudget.activeUsedMs;cost.metricNavigations+=capture.navigations;cost.metricDetailVisits+=raw.content.detailAttempts;
 if(receipt.captureReused===true){const source=plan.reuseAuthorCaptures.find(r=>r.creatorId===m.creatorId);assert.equal(source.metricsCaptureRef,receipt.metricsCaptureRef);assert.equal(source.metricsCaptureDigest,receipt.metricsCaptureDigest);cost.reusedMetricActiveMs+=capture.timeBudget.activeUsedMs;}
 metrics.push({creatorId:m.creatorId,state:receipt.assessment.state,validVideoSamples:receipt.assessment.validLikesSamples,sampleSufficient:receipt.assessment.validLikesSamples>=plan.criteria.minSamples,
  fourMetrics:Object.fromEntries(['likes','comments','favorites','shares'].map(k=>[k,{valid:stats.video.metrics[k].validCount,missing:stats.video.metrics[k].missingCount}]))});
}
assert.equal(new Set(run.preflights.map(r=>r.creatorId)).size,run.preflights.length);assert.equal(new Set(metrics.map(r=>r.creatorId)).size,metrics.length);
cost.newPreflightActiveMs=cost.preflightActiveMs-cost.reusedPreflightActiveMs;cost.newMetricActiveMs=cost.metricActiveMs-cost.reusedMetricActiveMs;
if(run.executionMode==='fixed_saved_23_authors'){
 const frozen=await read(root+'/saved-leads-audit-01.json');assert.equal(hash(frozen),run.frozenSavedAuditDigest);assert.deepEqual([...run.frozenAuthorIds].sort(),frozen.rows.map(r=>r.creatorId).sort());
 assert(run.preflights.every(r=>run.frozenAuthorIds.includes(r.creatorId)));
 if(run.state==='completed')assert.deepEqual(run.preflights.map(r=>r.creatorId).sort(),[...run.frozenAuthorIds].sort());
 const readyIds=run.preflights.filter(r=>r.state==='ready_for_metrics').map(r=>r.creatorId).sort();
 if(run.state==='completed')assert.deepEqual(metrics.map(r=>r.creatorId).sort(),readyIds,'every approved preflight must receive metrics');
}
const funnel={observedWorkHits:allWorks.length,newRecentLeadAuthors:leads.rows.length,preflightAttempted:run.preflights.length,preflightReady:run.preflights.filter(r=>r.state==='ready_for_metrics').length,
 held:run.preflights.filter(r=>r.state==='held').length,metricsAttempted:metrics.length,metricsSampleSufficient:metrics.filter(r=>r.sampleSufficient).length,matched:metrics.filter(r=>r.state==='matched').length};
const heldReasons={};for(const p of run.preflights)for(const reason of p.reasons)heldReasons[reason]=(heldReasons[reason]??0)+1;
const report={version:'active-first-funnel-audit.1',at:new Date().toISOString(),sourceRunDigest:hash(run),planDigest:hash(plan),pilotState:run.state,pilotReason:run.reason,funnel,cost,heldReasons,reasonCountsOverlap:true,metrics,
 originalThresholds:plan.criteria,noHistorical267Reintroduced:true,noMetricsBeforePreflight:true,statisticRecalculation:{rows:metrics.length,state:metrics.length?'passed':'not_exercised'},unseenPlaysUsed:false,businessWrites:0,
 boundary:'Search metadata is not verified content; held is not excluded. Search cost is wall time, collector cost is active time. Different source cohorts are not a randomized efficiency comparison.'};
await fs.writeFile(root+'/'+reportFile,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));
