import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DiscoveryRunService} from '../src/application/discovery-run-service.mjs';
import {createSessionBrowserWorkflow} from '../scripts/lib/session-browser-workflow.mjs';
import {createPersistentAuthorCollector} from '../src/long-goals/author-collector.mjs';
import {hash} from '../src/discovery/candidates.mjs';
import {assessSearchGoal} from '../src/discovery/search-goal.mjs';

test('real session workflow uses frozen discovery and resumes original incomplete author after service reopen',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'frozen-workflow-')),creatorId='MS4synthetic_author_1',at=new Date().toISOString();let searches=0,collects=0,holding,entered,stale=false,launches=0;
 const ready=new Promise(r=>entered=r),packet={keyword:'留学',requestCursor:'0',nextCursor:null,hasMore:false,sourceKind:'live_browser',observedAt:at,authors:[{creatorId,name:'留学小明',bio:'我是本科留学生',visibleText:'留学小明 我是本科留学生'}]};
 const lease={goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:'test-only',criteria:{keywords:['留学'],topics:[['留学']],recentSampleTarget:20,sourceKind:'live_browser'}},author={creatorId,seed:packet.authors[0],source:{pageId:'page-test',digest:hash(packet),packet},operationKey:'frozen-author-one',childRunId:null};
 function workflow(){return createSessionBrowserWorkflow({root,search:async()=>{searches++;throw Error('must_not_search_again');},openSession:async()=>{const id='synthetic-browser-'+(++launches);let active=null,closed=false;return {id,assertLive(){assert.equal(closed,false);},record(){return {id,targetId:'target',contextId:'context',closed,bad:false};},async snapshot(){return this.record();},async borrow(){assert.equal(active,null);active={id:'lease',sessionId:id,targetId:'target',contextId:'context'};return active;},release(){active=null;},async close(){assert.equal(active,null);closed=true;}};},collect:async({out,signal,browserSession,policy})=>{
  collects++;const l=await browserSession.borrow();if(collects===1){holding=true;entered();await new Promise(r=>signal.addEventListener('abort',r,{once:true}));}
  const capture={version:'creator-goal-capture.1',sourceKind:'synthetic',policy,rows:signal.aborted?[]:[{creatorId,name:'留学小明',sourceUrl:'https://www.douyin.com/user/'+creatorId,basic:{state:'collected',identityBound:true,followers:{status:'exact_page_match',value:'5000'},response:null},content:{state:'needs_evidence',works:[]},recent:{state:'collected',works:[],stopReason:'observed_profile_end_not_full_account_proof',pagination:{contiguousPages:1}},timeline:[],metricAudits:[],issues:[],pages:[],responseReads:[]}],startedAt:at,updatedAt:at,finishedAt:at,navigations:1,state:signal.aborted?'partial':'completed',stopReason:signal.aborted?'cancelled':null,browserSession:{id:l.sessionId,targetId:l.targetId,contextId:l.contextId,leaseId:l.id,ownedByCollector:false}};
  await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(capture));browserSession.release(l);return capture;
 }});}
 let collector=await DiscoveryRunService.open({root,...workflow()});
 try{
  const first=createPersistentAuthorCollector({collector})({lease,author,signal:new AbortController().signal,assertActive:()=>{if(stale)throw Error('controlled_process_boundary');},bindChild:id=>author.childRunId=id});await ready;assert.equal(holding,true);stale=true;await collector.stop(collector.active.id);await assert.rejects(()=>first,/controlled_process_boundary/);await collector.close();
  const originalId=author.childRunId,original=JSON.parse(await fs.readFile(path.join(root,'runs',originalId,'status.json'))),originalReport=JSON.parse(await fs.readFile(path.join(root,'runs',originalId,'result.json')));assert.equal(originalReport.sessionWorkflow.pendingIds.length,1);
  collector=await DiscoveryRunService.open({root,...workflow()});stale=false;const result=await createPersistentAuthorCollector({collector})({lease,author,signal:new AbortController().signal,assertActive:()=>{},bindChild:()=>{throw Error('must_keep_root_child');}});
  assert.equal(result.row.creatorId,creatorId);assert.notEqual(result.source.childRunId,originalId);assert.equal(searches,0);assert.equal(collects,2);assert.equal(launches,2);assert.equal(hash(JSON.parse(await fs.readFile(path.join(root,'runs',originalId,'result.json')))),hash(originalReport));assert.equal(JSON.parse(await fs.readFile(path.join(root,'runs',originalId,'status.json'))).state,original.state);
  const resumed=await collector.result(result.source.childRunId);assert.equal(resumed.sessionWorkflow.parent.parentRunId,originalId);assert.equal(resumed.sessionWorkflow.pendingIds.length,0);assert.equal(resumed.discoverySeeds,'frozen_parent_search_continuation');assert.equal(resumed.businessWrites,0);
 }finally{await collector.close();}
});

test('explicit private content completes only the observation, remains unqualified, and does not create a successor loop',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'private-author-workflow-')),creatorId='MS4synthetic_private_1',at=new Date().toISOString();let collects=0;
 const packet={keyword:'留学',requestCursor:'0',nextCursor:null,hasMore:false,sourceKind:'live_browser',observedAt:at,authors:[{creatorId,name:'留学小明',bio:'留学',visibleText:'留学小明 留学'}]};
 const criteria={keywords:['留学'],topics:[['留学']],recentSampleTarget:20,sourceKind:'live_browser',minFollowers:1000,minMedianLikes:50,minSamples:5};
 const lease={goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:'test-only',criteria},author={creatorId,source:{pageId:'page-private',digest:hash(packet),packet},operationKey:'private-author-one',childRunId:null};
 const workflow=createSessionBrowserWorkflow({root,search:async()=>{throw Error('must_not_search');},openSession:async()=>{let active=false;return{id:'synthetic-private-browser',assertLive(){},record(){return{id:this.id,targetId:'target',contextId:'context',closed:false,bad:false};},async snapshot(){return this.record();},async borrow(){assert.equal(active,false);active=true;return{id:'lease',sessionId:this.id,targetId:'target',contextId:'context'};},release(){active=false;},async close(){assert.equal(active,false);}};},collect:async({out,browserSession,policy})=>{
  collects++;const l=await browserSession.borrow(),capture={version:'creator-goal-capture.1',sourceKind:'synthetic',policy,rows:[{creatorId,name:'留学小明',sourceUrl:'https://www.douyin.com/user/'+creatorId,basic:{state:'collected',identityBound:true,followers:{status:'exact_page_match',value:'5000'},response:null},contentAccess:{state:'private_account',contentAvailable:false,followRequestSent:false,evidence:'私密账号；发起关注请求，通过后即可查看该账号内容'},content:{state:'unavailable',works:[]},recent:{state:'unavailable',works:[],stopReason:'private_account_content_unavailable'},timeline:[],metricAudits:[],issues:[],pages:[],responseReads:[{kind:'post',state:'platform_status_not_success'}]}],startedAt:at,updatedAt:at,finishedAt:at,navigations:1,state:'completed',stopReason:null,browserSession:{id:l.sessionId,targetId:l.targetId,contextId:l.contextId,leaseId:l.id,ownedByCollector:false}};
  await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(capture));browserSession.release(l);return capture;
 }});
 const collector=await DiscoveryRunService.open({root,...workflow});
 try{
  const result=await createPersistentAuthorCollector({collector})({lease,author,signal:new AbortController().signal,assertActive:()=>{},bindChild:id=>author.childRunId=id});
  const report=await collector.result(result.source.childRunId);
  assert.equal(collects,1);assert.equal(collector.list().length,1);assert.equal(collector.record(result.source.childRunId).state,'completed');assert.deepEqual(report.sessionWorkflow.pendingIds,[]);
  assert.equal(assessSearchGoal(result.row,criteria).state,'needs_review');assert.equal(result.row.statisticsByType.video.sampleCount,0);assert.equal(result.row.statisticsByType.video.metrics.likes.median,null);assert.equal(report.businessWrites,0);
 }finally{await collector.close();}
});
