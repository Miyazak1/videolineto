import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';import {CreatorBrowserSession} from './lib/creator-browser-session.mjs';
import {discoverActiveVideos} from './lib/active-video-discovery.mjs';import {rankActiveDiscoveries,assessActivePreflight} from '../src/discovery/active-discovery.mjs';
import {collectCreatorGoals} from './lib/collect-creator-goals.mjs';import {goalPolicy} from '../src/discovery/collection-goals.mjs';
import {buildCreatorGoalResults} from '../src/discovery/creator-goal-results.mjs';import {validateSearchNeed,evaluateSearchRun} from '../src/discovery/search-run.mjs';
import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';import {supplementSavedBoundTitles} from '../src/discovery/pending-evidence.mjs';
import {retainApprovedPreflightOwnership} from '../src/discovery/preflight-ownership-retention.mjs';

const root=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(root??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),write=async(p,v)=>fs.writeFile(p,JSON.stringify(v,null,2),{flag:'wx'}),base='E:/CodexData/build/videoline/';
const plan=await read(root+'/plan.json'),config=await read(base+'durable-chat-live-20261209-27/worker/runtime-config.json'),chat=await read(base+'durable-chat-live-20261209-27/chat-config.json');
const savedOnly=process.argv[3]==='--saved-only';if(process.argv[3]&&!savedOnly)throw Error('unknown_execution_mode');
const frozenSaved=savedOnly?await read(root+'/saved-leads-audit-01.json'):null;
if(savedOnly){assert.equal(frozenSaved.planDigest,hash(plan));assert.equal(frozenSaved.leadAuthors,23);assert.equal(new Set(frozenSaved.rows.map(r=>r.creatorId)).size,23);}
const keywords=savedOnly?plan.savedDiscoveryRefs.map(s=>s.keyword):plan.keywords,preflightLimit=savedOnly?frozenSaved.rows.length:plan.maxPreflightAuthors,metricLimit=savedOnly?frozenSaved.rows.length:plan.maxMetricAuthors;
const reused=new Map((plan.reuseAuthorCaptures??[]).map(r=>[r.creatorId,r]));
const verifiedCapture=async(ref,digest,id)=>{const v=await read(ref);assert.equal(hash(v),digest);assert.equal(v.state,'completed');assert.equal(v.rows.length,1);assert.equal(v.rows[0].creatorId,id);return v;};
const baseline=await read(base+'qualification-review-20261209-01/all-goals-before.json'),db=new DatabaseSync(chat.durableGoalDatabase,{readOnly:true});
const fence=()=>{const g=db.prepare('SELECT state,revision,digest FROM goals WHERE id=?').get(plan.originalGoalId);assert.equal(g.state,'paused');assert.equal(g.revision,plan.originalRevision);assert.equal(g.digest,plan.criteriaDigest);const w=db.prepare('SELECT state,active_goal FROM worker_slots').get();assert.equal(w.state,'stopped');assert.equal(w.active_goal,null);};
fence();await fs.mkdir(root+'/searches');await fs.mkdir(root+'/authors');await write(root+'/started.json',{at:new Date().toISOString(),planDigest:hash(plan)});
const controller=new AbortController(),timer=setTimeout(()=>controller.abort('pilot_active_time_limit'),35*60000),poll=setInterval(()=>{try{fence();}catch{controller.abort('original_goal_or_browser_ownership_changed');}fs.access(root+'/stop.request').then(()=>controller.abort('operator_stop')).catch(()=>{});},1000);
const result={version:'active-first-live-pilot.1',planDigest:hash(plan),executionMode:savedOnly?'fixed_saved_23_authors':'bounded_discovery_pilot',...(savedOnly?{frozenAuthorIds:frozenSaved.rows.map(r=>r.creatorId),frozenSavedAuditDigest:hash(frozenSaved)}:{}),startedAt:new Date().toISOString(),state:'running',searches:[],preflights:[],metricResults:[],manualRequired:false,businessWrites:0,paidCalls:0};
const checkpoint=async()=>{await fs.writeFile(root+'/progress.json.tmp',JSON.stringify(result,null,2));await fs.rename(root+'/progress.json.tmp',root+'/progress.json');};
const emit=v=>console.log(JSON.stringify({at:new Date().toISOString(),...v}));let session;
try{
 session=await CreatorBrowserSession.open({pw:config.pwModule,profile:config.browserProfile,headless:true,visualOcr:true});result.browser=session.record();await checkpoint();
 const allWorks=[],processed=new Set();
 for(const keyword of keywords){
  fence();controller.signal.throwIfAborted();const index=result.searches.length+1,file=root+'/searches/'+index+'.json';
  const saved=plan.savedDiscoveryRefs?.find(s=>s.keyword===keyword);
  let search;
  if(saved){search=await read(saved.sourceRef);assert.equal(hash(search),saved.sourceDigest);assert.equal(search.keyword,keyword);assert.equal(search.state,'completed');await write(file,{...search,reusedSavedSourceRef:saved.sourceRef,reusedSavedSourceDigest:saved.sourceDigest});}
  else search=await discoverActiveVideos({session,keyword,maxScrolls:plan.maxDiscoveryScrolls,signal:controller.signal,save:async v=>{await fs.writeFile(file+'.tmp',JSON.stringify(v,null,2));await fs.rename(file+'.tmp',file);}});
  // Response metadata may seed a lead even when cards use non-link DOM.
  // It never satisfies preflight: complete content and account binding must be
  // obtained independently on that author's own public profile.
  allWorks.push(...search.works);
  const ranked=rankActiveDiscoveries({works:allWorks,excludeCreatorIds:plan.excludeCreatorIds,criteria:plan.criteria,asOf:new Date().toISOString()});
  if(savedOnly)assert.deepEqual([...ranked.rows.map(r=>r.creatorId)].sort(),[...result.frozenAuthorIds].sort());
  result.searches.push({keyword,state:search.state,reason:search.reason??null,sourceRef:saved?saved.sourceRef:file,sourceDigest:hash(search),newSearch:!saved,metadataWorks:search.works.length,visibleBoundWorks:search.works.filter(w=>w.visibleSearchCardBound).length,latestSortObserved:search.ui.some(e=>e.action==='latest_publish_sort'),rankedAuthors:ranked.rows.length});
  result.discovery={observedMetadataWorks:allWorks.length,selectionInput:'ordinary_keyword_bound_search_response_leads_not_verified_content',newRecentAuthors:ranked.rows.length,historicalWorkHits:ranked.historical,olderOrFutureHits:ranked.oldOrFuture,offTopicHits:ranked.offTopic};
  emit({stage:'discovery',...result.searches.at(-1)});await checkpoint();
  if(search.state!=='completed')throw Error(search.reason??'discovery_incomplete');
  for(const author of ranked.rows){
   if(processed.has(author.creatorId))continue;if(result.preflights.length>=preflightLimit)break;
   fence();processed.add(author.creatorId);const authorDir=root+'/authors/'+String(result.preflights.length+1).padStart(3,'0');await fs.mkdir(authorDir);
   await write(authorDir+'/discovery-basis.json',{author,sourceRefs:result.searches.map(s=>({ref:s.sourceRef,digest:s.sourceDigest})),criteriaDigest:plan.criteriaDigest});
   const prior=reused.get(author.creatorId),capture=prior?await verifiedCapture(prior.preflightCaptureRef,prior.preflightCaptureDigest,author.creatorId):await collectCreatorGoals({targets:[author],out:authorDir+'/preflight',pw:config.pwModule,profile:config.browserProfile,browserSession:session,signal:controller.signal,
    policy:{...goalPolicy,recentTarget:6,maxProfilePages:2,maxContentDetails:0,detailAuditCount:0,contentKeyword:'留学',preflightOnly:true},onProgress:e=>emit({stage:'preflight',name:author.name,...e})});
   const raw=capture.rows[0];assert(raw);assert(!raw.performance);assert(raw.timeline.every(w=>!Object.hasOwn(w,'metrics')));
   const preflight=assessActivePreflight({raw,criteria:plan.criteria,asOf:capture.finishedAt,policyVersion:plan.preflightPolicy??'active-author-preflight.1'});
   const sealed={...preflight,captureRef:prior?prior.preflightCaptureRef:authorDir+'/preflight/capture.json',captureDigest:hash(capture),discoveryBasisRef:authorDir+'/discovery-basis.json',captureState:capture.state,sourceKind:'live_browser'};
   await write(authorDir+'/preflight-result.json',sealed);result.preflights.push({creatorId:author.creatorId,name:raw.basic.response?.name??author.name,state:preflight.state,reasons:preflight.reasons,ownership:preflight.ownership.state,recentTitles:preflight.completeRecentTitles,supportingTitles:preflight.supportingRecentTitles,followers:preflight.followers,resultRef:authorDir+'/preflight-result.json',resultDigest:hash(sealed)});await checkpoint();
   emit({stage:'preflight_finished',...result.preflights.at(-1)});
   if(capture.state!=='completed')throw Error(capture.stopReason??'preflight_capture_incomplete');
   if(preflight.state!=='ready_for_metrics'||result.metricResults.length>=metricLimit)continue;
   const cachedMetrics=prior?.metricsCaptureRef?await verifiedCapture(prior.metricsCaptureRef,prior.metricsCaptureDigest,author.creatorId):null;
   const start=cachedMetrics?cachedMetrics.startedAt:new Date().toISOString();await write(authorDir+'/metrics-start.json',{at:start,captureReused:Boolean(cachedMetrics),preflightRef:authorDir+'/preflight-result.json',preflightDigest:hash(sealed)});
   const metrics=cachedMetrics??await collectCreatorGoals({targets:[author],out:authorDir+'/metrics',pw:config.pwModule,profile:config.browserProfile,browserSession:session,signal:controller.signal,
    policy:{...goalPolicy,recentTarget:plan.criteria.recentSampleTarget,maxProfilePages:4,maxContentDetails:4,detailAuditCount:3,contentKeyword:'留学'},visualOcr:await read(config.ocrConfigRef),onProgress:e=>emit({stage:'metrics',name:author.name,...e})});
   const scope={projectId:'active_first_pilot',runId:'run_'+hash(author.creatorId).slice(0,32),queryId:'active'},need=validateSearchNeed({keywords:plan.keywords,rule:{groups:plan.criteria.topics.map((terms,i)=>({id:'topic'+i,terms})),minimumSupportingWorks:2},maxAuthors:1,maxWorks:10});
   const seed={scope,need,sourceKind:'live_browser',updatedAt:search.finishedAt,hits:author.works.map((w,i)=>({scope,hitId:'active_'+i,platform:'douyin',creatorId:author.creatorId,creatorUrl:author.profileUrl,name:author.name,bio:null,observedAt:w.observedAt,source:{kind:'work_search',keyword,pageToken:null,rank:i+1,url:w.sourceUrl},work:{id:w.workId,url:w.sourceUrl,title:w.title,publishedAt:w.publishedAt}})),completeTitleHitIds:[],accountEvidence:[],observations:[],sampling:[]};seed.result=evaluateSearchRun(seed);
   const built=buildCreatorGoalResults({capture:metrics,plan:{targets:[author],sourceDigest:hash(seed)},seed}),row=built.report.rows[0];
   const rawMetrics=metrics.rows[0],supplement=supplementSavedBoundTitles({row,raw:rawMetrics,criteria:plan.criteria,asOf:metrics.finishedAt});row.content=supplement.content;
   const currentProfile=assessActivePreflight({raw:rawMetrics,criteria:plan.criteria,asOf:metrics.finishedAt,policyVersion:plan.preflightPolicy??'active-author-preflight.1'});
   const retained=retainApprovedPreflightOwnership({approved:preflight,currentProfile:currentProfile.profile,currentOwnership:currentProfile.ownership,asOf:metrics.finishedAt});row.ownership=retained.ownership;
   const assessment=assessEvidenceCompleteSearchGoal(row,plan.criteria),receipt={row,assessment,metricsCaptureRef:cachedMetrics?prior.metricsCaptureRef:authorDir+'/metrics/capture.json',metricsCaptureDigest:hash(metrics),preflightRef:authorDir+'/preflight-result.json',preflightDigest:hash(sealed),metricsStartedAt:start,captureReused:Boolean(cachedMetrics),sourceKind:'live_browser',originalGoalModified:false,businessWrites:0};
   await write(authorDir+'/result.json',receipt);result.metricResults.push({creatorId:author.creatorId,name:row.name,assessment:assessment.state,samples:assessment.validLikesSamples,median:assessment.medianLikes,missing:assessment.reasons,resultRef:authorDir+'/result.json',resultDigest:hash(receipt)});emit({stage:'metrics_finished',...result.metricResults.at(-1)});await checkpoint();
   if(metrics.state!=='completed')throw Error(metrics.stopReason??'metric_capture_incomplete');
  }
 }
 result.state='completed';result.reason='bounded_active_first_pilot_completed';
}catch(e){result.state='needs_attention';result.reason=typeof controller.signal.reason==='string'?controller.signal.reason:e.message;result.manualRequired=/login|verification/.test(result.reason);emit({stage:'stopped',reason:result.reason});}
finally{
 clearTimeout(timer);clearInterval(poll);result.browserBeforeClose=session?.record();await session?.close();result.browserAfterClose=session?.record();
 const digest=Object.fromEntries(Object.keys(baseline.digests).map(t=>[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]));assert.equal(hash(digest),hash(baseline.digests));fence();db.close();
 assert.equal(hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8')),'7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9');
 result.finishedAt=new Date().toISOString();result.original11BusinessTablesUnchanged=true;result.dailyPackageUnchanged=true;await checkpoint();await write(root+'/summary.json',result);
 emit({stage:'final',state:result.state,reason:result.reason,discovery:result.discovery,preflights:result.preflights.length,metrics:result.metricResults.length,originalGoalUnchanged:true});
}
