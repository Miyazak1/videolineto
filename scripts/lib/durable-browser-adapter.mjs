import fs from 'node:fs/promises';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {hash} from '../../src/discovery/candidates.mjs';
import {validateSearchNeed} from '../../src/discovery/search-run.mjs';
import {DurableGoalStore} from '../../src/long-goals/sqlite-store.mjs';
import {createContinuousDiscoveryAdapter} from '../../src/long-goals/discovery-adapter.mjs';
import {createPersistentAuthorCollector} from '../../src/long-goals/author-collector.mjs';
import {DiscoveryRunService} from '../../src/application/discovery-run-service.mjs';
import {createSessionBrowserWorkflow} from './session-browser-workflow.mjs';
import {runDouyinSearchTrial} from './douyin-search-trial.mjs';
import {NativeManualTakeover} from './native-manual-takeover.mjs';
import {startWorkerManualServer} from './worker-manual-server.mjs';
import {ManualGateDiagnostics} from './manual-gate-diagnostics.mjs';
import {QualificationReviewRunner} from '../../src/long-goals/qualification-review.mjs';
import {assessOwnershipReview} from '../../src/discovery/ownership-review.mjs';
import {createRecentFirstBrowserPipeline} from './recent-first-browser-pipeline.mjs';
import {assessEvidenceCompleteSearchGoal} from '../../src/discovery/search-goal.mjs';

// Operator configured, no paths accepted from Chat. No model, paid API or
// automatic foreground window. Optional native verification uses the same
// minimized owned window, shown only by an authenticated human UI command.
export async function createAdapter({database,configRef,workerNonce,signal}){
 if(!path.isAbsolute(configRef??''))throw Error('explicit_browser_config_required');const c=JSON.parse(await fs.readFile(configRef,'utf8'));
 for(const key of ['dataRoot','browserProfile','pwModule','ocrConfigRef'])if(!path.isAbsolute(c[key]??''))throw Error('absolute_browser_reference_required');
 if(c.nativeVerificationWindow!==undefined&&typeof c.nativeVerificationWindow!=='boolean')throw Error('invalid_native_window_config');
 const nativeVerificationWindow=c.nativeVerificationWindow===true;
 const visualOcr=JSON.parse(await fs.readFile(c.ocrConfigRef,'utf8')),store=new DurableGoalStore({file:database});
 let current=null,bridge=null,review=null;const diagnostics=new ManualGateDiagnostics({root:path.join(c.dataRoot,'manual-diagnostics')}),manual=new NativeManualTakeover({diagnostics}),alias=goalId=>'run_'+hash(goalId).slice(0,32);
 const manualWaitMs=c.separateManualWaitBudget===true?240000:0;
 const onGate=c.manualBridgeRef?async gate=>{const active=current;if(!active||active.signal.aborted)throw Error('manual_takeover_aborted');active.assertActive();const browser=await workflow.getOwnedSession();const wait=({timeoutMs})=>manual.wait({...gate,nativeWindow:browser.nativeWindow??null,separateManualWaitBudget:manualWaitMs>0,taskId:alias(active.lease.goalId),signal:active.signal,context:{sessionId:browser.id,targetId:browser.targetId,contextId:browser.contextId},timeoutMs:Math.min(gate.timeoutMs??240000,timeoutMs,240000)});await (active.withManualWait?active.withManualWait(wait):wait({timeoutMs:240000}));active.assertActive();}:undefined;
 const workflow=createSessionBrowserWorkflow({root:c.dataRoot,pw:c.pwModule,profile:c.browserProfile,visualOcr,headless:!nativeVerificationWindow,backgroundWindow:nativeVerificationWindow,onAccessGate:onGate,manualWaitMs,reopenExpiredGate:true});
 let collector;try{collector=await DiscoveryRunService.open({root:c.dataRoot,...workflow});}catch(e){store.close();throw e;}
 const collectAuthor=createPersistentAuthorCollector({collector});
 if(c.qualificationReview){
  const q=c.qualificationReview;if(!path.isAbsolute(q.planRef??'')||!path.isAbsolute(q.root??''))throw Error('qualification_config_invalid');
  const plan=JSON.parse(await fs.readFile(q.planRef,'utf8'));if(hash(plan)!==q.planDigest)throw Error('qualification_plan_changed');
  review=await QualificationReviewRunner.open({root:q.root,plan,store,signal,setCurrent:value=>{current=value;},collect:async({target,original,dir,signal,assertActive,ordinal})=>{
   const operationKey='qualification_'+hash({plan:q.planDigest,creator:target.creatorId,attempt:dir,ordinal}),lease={goalId:plan.sourceGoalId,criteriaDigest:plan.criteriaDigest,criteria:original.criteria,connector:'douyin',cursor:{}};
   const outcome=await collectAuthor({lease,author:{creatorId:target.creatorId,source:original.source,operationKey,childRunId:null},signal,assertActive,bindChild:childRunId=>{writeFileSync(path.join(dir,'child.json'),JSON.stringify({childRunId,operationKey}),{flag:'wx'});}}).catch(async e=>{const active=collector.active;if(active){await collector.stop(active.id);await active.promise;}throw e;});
   assertActive();if(!outcome.row)throw Object.assign(Error(outcome.reason??'qualification_capture_incomplete'),{code:outcome.reason??'qualification_capture_incomplete'});
   const row=outcome.row,urls=new Map([...(row.statisticsByType?.video?.works??[]),...(row.statisticsByType?.image?.works??[])].map(w=>[w.workId,w.sourceUrl]));
   const works=(row.content?.works??[]).filter(w=>w.complete&&!w.conflict&&urls.has(w.workId)).map(w=>({...w,creatorId:row.creatorId,sourceUrl:urls.get(w.workId),titleComplete:true}));
   if(row.profile?.creatorId===target.creatorId&&row.profile?.sourceUrl===row.profileUrl)row.ownership=assessOwnershipReview({profile:row.profile,works,asOf:new Date().toISOString()});
   const assessment=assessEvidenceCompleteSearchGoal(row,original.criteria);return {row,assessment,source:outcome.source,sourceKind:original.criteria.sourceKind,observedAt:new Date().toISOString(),before:{ownership:original.row.ownership,content:original.row.content,assessment:original.row.goalAssessment},metricsRefreshed:true};
  }});
 }
 const discoverPage=async({lease,keyword,position,signal,assertActive})=>{
  assertActive();await workflow.beforeRun({purpose:'run'});const browserSession=await workflow.getOwnedSession();
  const runId='run_'+hash({step:lease.stepId,generation:lease.generation}).slice(0,32),dir=path.join(c.dataRoot,'discovery-attempts',runId);await fs.mkdir(dir,{recursive:true});
  const need=validateSearchNeed({keywords:[keyword],rule:{groups:lease.criteria.topics.map((terms,i)=>({id:'topic'+i,terms})),minimumSupportingWorks:2},maxAuthors:30,maxWorks:2,maxMinutes:4,maxNavigations:80,personalIpOnly:true});
  const run=await runDouyinSearchTrial({need,runId,browserSession,signal,discoveryOnly:true,onAccessGate:onGate,manualWaitMs,canObserveSearch:()=>store.canObserveSource(lease),searchPage:{...position,searchKey:lease.goalId+':'+lease.epoch+':'+keyword+':'+position.searchEpoch},capture:async(page,name)=>{if(name==='failed')await page.screenshot({path:path.join(dir,'failure.png'),timeout:4000});},save:async data=>{const file=path.join(dir,'source.json');await fs.writeFile(file+'.tmp',JSON.stringify(data,null,2));await fs.rename(file+'.tmp',file);}});
  assertActive();if(!run.discoveryPage||!['completed','empty'].includes(run.state))throw Object.assign(Error(run.stopReason??'search_page_unavailable'),{code:run.stopReason??'search_page_unavailable'});
  return run.discoveryPage;
 };
 if(c.manualBridgeRef){if(!path.isAbsolute(c.manualBridgeRef)||typeof workerNonce!=='string')throw Error('explicit_manual_bridge_binding_required');bridge=await startWorkerManualServer({ref:c.manualBridgeRef,workerNonce,execute:async body=>{
  if(body.command.startsWith('review-')){
   if(!review||review.plan.sourceGoalId!==body.goalId){if(body.command==='review-state')return {enabled:false};throw Object.assign(Error('qualification_target_denied'),{code:'qualification_target_denied'});}
   store.reviewBasis(review.plan,review.plan.targets[0],{includeRow:false});
   if(body.command==='review-state')return review.snapshot();
   if(body.command==='review-results')return review.results({offset:body.offset,limit:body.limit});
   if(body.command==='review-stop')return review.stop();
   if(body.command==='review-start'){if(current&&!review.active)throw Object.assign(Error('qualification_browser_busy'),{code:'qualification_browser_busy'});return review.start(body.requestId);}
  }
  if(!current||current.lease.goalId!==body.goalId){if(body.command==='status')return null;throw Object.assign(Error('manual_takeover_stale'),{code:'manual_takeover_stale'});}current.assertActive();const id=alias(body.goalId);if(body.command==='status'){const s=manual.snapshot(id);return s?{...s,taskId:body.goalId}:null;}if(body.command==='native-open')return manual.openNative(id,body.gateId);if(body.command==='open')return manual.activate(id,body.gateId);if(body.command==='frame')return manual.frame(id,body.gateId);if(body.command==='input')return manual.input(id,body.gateId,body.event,body.trace);if(body.command==='continue')return manual.continue(id,body.gateId);if(body.command==='cancel'){manual.cancel(id,body.gateId);return {cancelled:true};}}});}
 const pipeline=createContinuousDiscoveryAdapter({store,discoverPage,collectAuthor,bufferTarget:c.discoveryBufferTarget??100});
 const recent=c.recentFirst?await createRecentFirstBrowserPipeline({store,config:c,workflow,visualOcr,onAccessGate:onGate,manualWaitMs}):null;
 return {get reviewBusy(){return Boolean(review?.active);},execute:async args=>{if(review?.active)throw Error('qualification_browser_busy');current=args;try{if(args.lease.criteria.discoveryStrategy==='recent_first'){if(!recent)throw Error('recent_first_configuration_missing');return await recent(args);}return await pipeline(args);}finally{current=null;}},stepTimeoutMs:300000,manualWaitMs,leaseMs:30000,close:async()=>{await review?.close();manual.dispose();try{await collector.close();await bridge?.close();}finally{await diagnostics.flush();store.close();}}};
}
