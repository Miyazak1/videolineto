import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {createContinuousDiscoveryAdapter} from '../src/long-goals/discovery-adapter.mjs';
import {createPersistentAuthorCollector} from '../src/long-goals/author-collector.mjs';
import {DiscoveryRunService} from '../src/application/discovery-run-service.mjs';
import {validateFrozenAuthorPlan,frozenAuthorSeed} from '../src/long-goals/frozen-author.mjs';
import {captureUserSearchResponse,locateUserSearchPage} from '../scripts/lib/douyin-search-pagination.mjs';
import {hash} from '../src/discovery/candidates.mjs';
const session={profileDir:'profile-a',cwd:'work-a',sessionId:'chat-a'},worker={profileDir:session.profileDir,connector:'douyin-test',workerId:'test-worker'};
const criteria={keywords:['留学','本科'],topics:[['本科','留学']],desiredCount:1000,minSamples:5};
const author=n=>({creatorId:'MS4author_'+n,name:'作者'+n,bio:'本科留学'});
const row=id=>({creatorId:id,ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}});
const packet=(authors,cursor='0',next=null,keyword='留学',sourceKind='synthetic')=>({keyword,requestCursor:cursor,nextCursor:next,hasMore:next!==null,authors,identityDigest:hash(authors.map(a=>a.creatorId)),sourceKind,observedAt:'2026-12-08T00:00:00.000Z'});
async function fixture(t,options={}){const root=await fs.mkdtemp(path.join(os.tmpdir(),'continuous-goal-')),file=path.join(root,'goals.sqlite'),store=new DurableGoalStore({file,sourceKind:options.sourceKind??'synthetic'}),g=store.create(session,worker.connector,{...criteria,...options.criteria},'test-request'),c=store.challenge(session,g.id);store.confirm(session,c.id,'native-test');t.after(()=>store.close());return {store,goal:g.id,root,file};}
const baseOutcome=(lease,extra={})=>({observations:[],sourceKind:lease.criteria.sourceKind,disposition:'continue',reason:'page_saved',checkpoint:lease.checkpoint,nextCursor:{},...extra});
test('new fixed-author review without an old child or manual permit still awaits and binds its child',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'fresh-review-child-')),a=author(1),p=packet([a],'0',null,'留学','live_browser');let calls=0,bound=null;
 const collector=await DiscoveryRunService.open({root,supportedSampleTargets:[20],adapter:async()=>{calls++;return {state:'completed',sourceKind:'live_browser',report:{rows:[row(a.creatorId)],sessionWorkflow:{pendingIds:[]}}};}});
 try{const execute=createPersistentAuthorCollector({collector}),lease={goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:worker.connector,criteria:{...criteria,recentSampleTarget:20,sourceKind:'live_browser'},cursor:{}};
 const result=await execute({lease,author:{creatorId:a.creatorId,source:{pageId:'page-test',digest:hash(p),packet:p},operationKey:'review-new-child'},signal:new AbortController().signal,assertActive:()=>{},bindChild:id=>bound=id});assert.equal(result.row.creatorId,a.creatorId);assert.equal(calls,1);assert.equal(result.source.childRunId,bound);assert.equal(collector.active,null);
 }finally{await collector.close();}
});

test('only an explicit resume after a human timeout permits reopening the bound author once',async t=>{
 for(const reason of ['manual_wait_time_limit','time_limit']){
  const {store,goal}=await fixture(t),discovery=store.claim(worker),p=packet([author(1)]);
  store.commit(discovery,baseOutcome(discovery,{discoveryPage:p,nextCursor:{phase:'collect'}}));const collecting=store.claim(worker),root='run_'+'1'.repeat(32);store.bindChild(collecting,author(1).creatorId,root);
  const waiting=store.commit(collecting,baseOutcome(collecting,{disposition:'wait',reason,nextCursor:{phase:'collect'}})).goal;assert.equal(store.claim(worker),null);
  store.control(session,goal,{action:'resume',commandId:'user-reopen',expectedRevision:waiting.revision});const resumed=store.claim(worker);
  assert.deepEqual(resumed.cursor.manualReopen,reason==='manual_wait_time_limit'?{commandId:'user-reopen',rootRunId:root}:undefined);
  store.commit(resumed,baseOutcome(resumed,{disposition:'wait',reason,nextCursor:{phase:'collect'}}));assert.equal(store.claim(worker),null);
  const replay=store.control(session,goal,{action:'resume',commandId:'user-reopen',expectedRevision:waiting.revision});assert.equal(replay.state,'waiting');assert.equal(store.claim(worker),null);
 }
});

test('human timeout reopening follows one persisted successor per explicit control, including replay',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'manual-author-reopen-')),a=author(1),p=packet([a],'0',null,'留学','live_browser');let calls=0;
 const collector=await DiscoveryRunService.open({root,supportedSampleTargets:[20,40,80],adapter:async()=>{calls++;return calls<3?{state:'interrupted',stopReason:'manual_wait_time_limit',sourceKind:'live_browser',report:{rows:[],sessionWorkflow:{pendingIds:[a.creatorId]}}}:{state:'completed',sourceKind:'live_browser',report:{rows:[row(a.creatorId)],sessionWorkflow:{pendingIds:[]}}};},resumeAdapter:async({record})=>({parentRunId:record.id,checkpointDigest:'checkpoint',needDigest:record.needDigest,generation:1})});
 try{
  const execute=createPersistentAuthorCollector({collector}),lease={goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:worker.connector,criteria:{...criteria,recentSampleTarget:20,sourceKind:'live_browser'},cursor:{phase:'collect'}},queue={creatorId:a.creatorId,source:{pageId:'page-test',digest:hash(p),packet:p},operationKey:'manual-author',childRunId:null};
  const args={lease,author:queue,signal:new AbortController().signal,assertActive:()=>{},bindChild:id=>queue.childRunId=id};
  assert.equal((await execute(args)).reason,'manual_wait_time_limit');assert.equal(calls,1);
  lease.cursor.manualReopen={commandId:'explicit-first',rootRunId:'run_'+'0'.repeat(32)};assert.equal((await execute(args)).reason,'manual_wait_time_limit');assert.equal(calls,1);
  lease.cursor.manualReopen={commandId:'explicit-first',rootRunId:queue.childRunId};assert.equal((await execute(args)).reason,'manual_wait_time_limit');assert.equal(calls,2);
  assert.equal((await execute(args)).reason,'manual_wait_time_limit');assert.equal(calls,2);
  lease.cursor.manualReopen={commandId:'explicit-second',rootRunId:queue.childRunId};const done=await execute(args);assert.equal(done.row.creatorId,a.creatorId);assert.equal(calls,3);
  assert.equal((await execute(args)).source.childRunId,done.source.childRunId);assert.equal(calls,3);assert.equal(collector.list().length,3);
 }finally{await collector.close();}
});

test('continuous source pages exceed former three rounds and count each qualified author once',async t=>{
 const {store,goal}=await fixture(t,{criteria:{keywords:['留学'],desiredCount:30}});let pages=0,collections=0;
 const execute=createContinuousDiscoveryAdapter({store,bufferTarget:4,discoverPage:async({position})=>{const n=Number(position.requestCursor);pages++;return packet([author(n),author(n+1)],String(n),n<30?String(n+1):null);},collectAuthor:async({author})=>{collections++;return {row:row(author.creatorId)};}});
 for(let n=0;n<150;n++){const lease=store.claim(worker);if(!lease)break;const result=await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)});store.commit(lease,result);}
 const g=store.inspect(session,goal);assert.equal(g.state,'completed');assert.equal(g.counts.matched,30);assert.equal(collections,30);assert.ok(pages>3);assert.equal(store.claim(worker),null);
});
test('discovery page, deduplicated author queue and checkpoint commit atomically and survive reopen',async t=>{
 const {store,goal,file}=await fixture(t),lease=store.claim(worker),p=packet([author(1),author(1),author(2)],'0','10');store.commit(lease,baseOutcome(lease,{discoveryPage:p,checkpoint:{discovery:{requestCursor:'10'}}}));
 const reopened=new DurableGoalStore({file,sourceKind:'synthetic'});try{const l=reopened.claim({...worker,workerId:'next-worker'}),state=reopened.workState(l);assert.equal(state.pending,2);assert.equal(state.pages,1);assert.equal(state.discovered,2);assert.equal(l.checkpoint.discovery.requestCursor,'10');assert.equal(hash(state.author.source.packet),state.author.source.digest);assert.equal(reopened.inspect(session,goal).counts.matched,0);}finally{reopened.close();}
});
test('bad page or changed source cannot partially insert authors or advance checkpoint',async t=>{
 const {store}=await fixture(t),lease=store.claim(worker),bad=packet([author(1),{creatorId:'invalid id'}],'0','10');assert.throws(()=>store.commit(lease,baseOutcome(lease,{discoveryPage:bad})));assert.equal(store.workState(lease).pending,0);assert.equal(store.workState(lease).pages,0);
 const good=packet([author(1)],'0','10');store.commit(lease,baseOutcome(lease,{discoveryPage:good}));const next=store.claim(worker);assert.throws(()=>store.commit(next,baseOutcome(next,{discoveryPage:packet([author(2)],'0','10')})),/goal_discovery_page_changed/);assert.equal(store.workState(next).pending,1);
});
test('revoke fences a late discovered page as well as collected observations',async t=>{
 const {store,goal}=await fixture(t),lease=store.claim(worker),current=store.inspect(session,goal);store.control(session,goal,{action:'revoke',commandId:'revoke',expectedRevision:current.revision});assert.equal(store.commit(lease,baseOutcome(lease,{discoveryPage:packet([author(1)])})).accepted,false);assert.equal(store.claim(worker),null);
});
test('source exhaustion drains already discovered authors before attention, never fakes target completion',async t=>{
 const {store,goal}=await fixture(t,{criteria:{keywords:['留学'],desiredCount:5}}),execute=createContinuousDiscoveryAdapter({store,discoverPage:async()=>packet([author(1),author(2)]),collectAuthor:async({author})=>({row:row(author.creatorId)})});
 for(let n=0;n<4;n++){const lease=store.claim(worker);if(!lease)break;store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));}
 const g=store.inspect(session,goal);assert.equal(g.state,'waiting');assert.equal(g.reason,'search_exhausted');assert.equal(g.counts.matched,2);
});
test('one missing author checkpoint pauses without consuming that queued author',async t=>{
 const {store,goal}=await fixture(t,{criteria:{keywords:['留学']}}),execute=createContinuousDiscoveryAdapter({store,discoverPage:async()=>packet([author(1)]),collectAuthor:async()=>({reason:'author_checkpoint_requires_reconciliation'})});
 let lease=store.claim(worker);store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));lease=store.claim(worker);store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));assert.equal(store.inspect(session,goal).counts.scanned,0);assert.equal(store.inspect(session,goal).reason,'author_checkpoint_requires_reconciliation');
 const g=store.inspect(session,goal);store.control(session,goal,{action:'resume',commandId:'resume',expectedRevision:g.revision});assert.equal(store.workState(store.claim(worker)).pending,1);
});
test('schema 1 upgrades without extending approvals or changing historical observations',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'goal-migration-')),file=path.join(root,'db.sqlite');let s=new DurableGoalStore({file,sourceKind:'synthetic'});const g=s.create(session,worker.connector,criteria,'old');s.close();const db=new DatabaseSync(file);db.exec('DROP TABLE author_queue; DROP TABLE discovery_pages; DROP TABLE worker_slots; PRAGMA user_version=1');db.close();s=new DurableGoalStore({file,sourceKind:'synthetic'});try{assert.equal(s.inspect(session,g.id).authorization,'pending');assert.equal(s.claim(worker),null);}finally{s.close();}
});
test('browser response parser binds cursors and never invents an official search API',()=>{
 const p=captureUserSearchResponse('https://www.douyin.com/aweme/v1/web/discover/search/?offset=0&keyword=x',{status_code:0,cursor:10,has_more:1,user_list:[{user_info:{sec_uid:author(1).creatorId,nickname:'作者'}}]});assert.equal(p.requestCursor,'0');assert.equal(p.nextCursor,'10');assert.equal(p.users.length,1);assert.equal(captureUserSearchResponse('https://evil.test/discover/search/?offset=0',{}),null);assert.equal(captureUserSearchResponse('https://www.douyin.com/discover/search/',{status_code:0,user_list:[]}),null);
});
test('search replay rejects changed prefix and stalled cursor before advancing or counting data',async()=>{
 const p={requestCursor:'0',nextCursor:'10',hasMore:true,identityDigest:'new',users:[]},options={page:{},search:{pages:[p]},position:{requestCursor:'10',replay:[{requestCursor:'0',nextCursor:'10',identityDigest:'old'}]},guard:()=>{},access:async()=>{},timeoutMs:10};await assert.rejects(()=>locateUserSearchPage(options),/search_resume_changed/);
 await assert.rejects(()=>locateUserSearchPage({...options,search:{pages:[{...p,nextCursor:'0'}]},position:{requestCursor:'0',replay:[]}}),/search_pagination_cursor_stalled/);
});
test('frozen author seed preserves discovery origin, rejects swapped page and never counts fresh search',()=>{
 const p=packet([author(1)],'0',null,'留学','live_browser'),plan={mode:'frozen_author',goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),creatorId:author(1).creatorId,source:{pageId:'page-test',digest:hash(p),packet:p}};
 const need={keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],minimumSupportingWorks:2},maxAuthors:1,maxWorks:2,maxMinutes:1,personalIpOnly:true};const seed=frozenAuthorSeed({plan,need,runId:'run_'+'1'.repeat(32)});assert.equal(seed.result.authors[0].creatorId,author(1).creatorId);assert.equal(seed.discoveryOrigin.notNewSearch,true);assert.equal(seed.updatedAt,p.observedAt);assert.throws(()=>validateFrozenAuthorPlan({...plan,source:{...plan.source,packet:{...p,keyword:'换词'}}}),/invalid_frozen_author_source/);
});
test('persistent author collector resumes same child chain and retry returns the existing successor',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'author-resume-')),a=author(1),p=packet([a],'0',null,'留学','live_browser');let calls=0;
 const collector=await DiscoveryRunService.open({root,supportedSampleTargets:[20,40,80],adapter:async()=>{calls++;return calls===1?{state:'interrupted',sourceKind:'live_browser',report:{rows:[],sessionWorkflow:{pendingIds:[a.creatorId]}}}:{state:'completed',sourceKind:'live_browser',report:{rows:[row(a.creatorId)],sessionWorkflow:{pendingIds:[]}}};},resumeAdapter:async({record})=>({parentRunId:record.id,checkpointDigest:'checkpoint',needDigest:record.needDigest,generation:1})});
 try{const execute=createPersistentAuthorCollector({collector}),lease={goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:worker.connector,criteria:{...criteria,recentSampleTarget:20,sourceKind:'live_browser'}},queue={creatorId:a.creatorId,source:{pageId:'page-test',digest:hash(p),packet:p},operationKey:'author-test',childRunId:null};
  const args={lease,author:queue,signal:new AbortController().signal,assertActive:()=>{},bindChild:id=>queue.childRunId=id},result=await execute(args);assert.equal(result.row.creatorId,a.creatorId);assert.equal(calls,2);const repeated=await execute(args);assert.equal(repeated.source.childRunId,result.source.childRunId);assert.equal(calls,2);assert.equal(collector.list().filter(r=>r.continuation).length,1);
 }finally{await collector.close();}
});
test('response arrival order is independent of the request cursor chain',async()=>{
 const p0={requestCursor:'0',nextCursor:'10',identityDigest:'first',hasMore:true,users:[]},p1={requestCursor:'10',nextCursor:'20',identityDigest:'second',hasMore:true,users:[]},p2={requestCursor:'20',nextCursor:'30',identityDigest:'third',hasMore:true,users:[]};
 const page={locator:()=>({evaluateAll:async()=>[]}),mouse:{move:async()=>{},wheel:async()=>{}}};
 const r=await locateUserSearchPage({page,search:{pages:[p2,p0,p1]},position:{requestCursor:'20',replay:[p0,p1]},startPage:1,guard:()=>{},access:async()=>{},timeoutMs:2000});assert.equal(r.requestCursor,'20');
});

test('cached search prefix scrolls for an unseen next page without replaying known pages',async()=>{
 const packet=(cursor,next)=>({requestCursor:cursor,nextCursor:next,hasMore:true,identityDigest:'digest-'+cursor,users:[]}),p0=packet('0','10'),p1=packet('10','20'),p2=packet('20','30'),search={pages:[p0,p1]};let wheels=0;
 const page={mouse:{move:async()=>{},wheel:async()=>{wheels++;search.pages.push(p2);}},locator:()=>({evaluateAll:async()=>[]})};
 const result=await locateUserSearchPage({page,search,position:{requestCursor:'20',replay:[p0,p1]},startPage:2,guard:()=>{},access:async()=>{},timeoutMs:800});
 assert.equal(result.requestCursor,'20');assert.equal(wheels,1);
});
test('ordering drift starts a bounded new search epoch; original pages and author dedup remain',async t=>{
 const {store,goal}=await fixture(t,{criteria:{keywords:['留学']}}),execute=createContinuousDiscoveryAdapter({store,maxSourceRestarts:1,discoverPage:async({position})=>{if(position.requestCursor!=='0')throw Error('search_resume_changed');return packet([author(1),author(position.searchEpoch==='0'?2:3)],'0','10');},collectAuthor:async({author})=>({row:row(author.creatorId)})});
 for(let i=0;i<4;i++){const lease=store.claim(worker);store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));}
 const g=store.inspect(session,goal);assert.equal(g.state,'waiting');assert.equal(g.reason,'search_resume_changed_requires_review');assert.equal(g.discovery.pages,2);assert.equal(g.discovery.authors,3);assert.equal(g.checkpoint.discovery.searchEpoch,1);assert.equal(store.audit(session,goal).filter(e=>e.kind==='source_search_restarted').length,1);
});
test('repeated pages with no new authors pause instead of producing an endless background loop',async t=>{
 const {store,goal}=await fixture(t,{criteria:{keywords:['留学']}}),execute=createContinuousDiscoveryAdapter({store,discoverPage:async({position})=>packet([author(1)],position.requestCursor,String(Number(position.requestCursor)+10)),collectAuthor:async({author})=>({row:row(author.creatorId)})});
 for(let i=0;i<10;i++){const lease=store.claim(worker);if(!lease)break;store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));}
 const g=store.inspect(session,goal);assert.equal(g.state,'waiting');assert.equal(g.reason,'search_no_new_authors_requires_review');assert.equal(g.discovery.authors,1);assert.equal(g.discovery.pages,4);assert.equal(g.counts.matched,0);
});

test('unstable keyword defers only to another approved keyword and never labels the gap exhausted',async t=>{
 const {store,goal}=await fixture(t),calls=[];
 const execute=createContinuousDiscoveryAdapter({store,maxSourceRestarts:0,discoverPage:async({keyword})=>{calls.push(keyword);if(keyword==='留学')throw Error('search_resume_changed');return packet([author(901)],'0',null,keyword);},collectAuthor:async({author})=>({row:row(author.creatorId)})});
 for(let i=0;i<3;i++){const lease=store.claim(worker);store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));}
 const g=store.inspect(session,goal);assert.deepEqual(calls,['留学','本科']);assert.equal(g.state,'waiting');assert.equal(g.reason,'search_partial_sources_require_review');assert.equal(g.counts.scanned,1);assert.equal(g.checkpoint.discovery.gaps[0].keyword,'留学');assert.equal(g.checkpoint.discovery.gaps[0].continuousCoverageVerified,false);assert.equal(g.criteria.keywords.length,2);assert.equal(store.claim(worker),null);
});

test('duplicate-only pages defer to the next approved keyword once, retaining the gap and eventual partial coverage',async t=>{
 const {store,goal}=await fixture(t),calls=[];
 const execute=createContinuousDiscoveryAdapter({store,discoverPage:async({keyword,position})=>{calls.push(keyword);return packet([author(1)],position.requestCursor,keyword==='留学'?String(Number(position.requestCursor)+10):null,keyword);},collectAuthor:async({author})=>({row:row(author.creatorId)})});
 for(let i=0;i<10;i++){const lease=store.claim(worker);if(!lease)break;store.commit(lease,await execute({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));}
 const g=store.inspect(session,goal);assert.equal(g.state,'waiting');assert.equal(g.reason,'search_partial_sources_require_review');assert.equal(g.discovery.authors,1);assert.equal(g.counts.scanned,1);assert.equal(g.checkpoint.discovery.gaps[0].keyword,'留学');assert.equal(g.checkpoint.discovery.gaps[0].reason,'search_no_new_authors_requires_review');assert.equal(g.checkpoint.discovery.gaps[0].continuousCoverageVerified,false);assert.equal(calls.filter(k=>k==='本科').length,1);assert.equal(store.claim(worker),null);
});
test('a bound official institution is excluded without blocking the author queue or inventing metrics',async()=>{
 const a={creatorId:author(1).creatorId,name:'新东方留学',bio:'官方账号',visibleText:'新东方留学 官方账号'},p=packet([a],'0',null,'留学','live_browser'),execute=createPersistentAuthorCollector({collector:{startFrozenAuthor:async()=>{throw Error('official must not start collection');}}});
 const result=await execute({lease:{goalId:'target_'+'a'.repeat(32),criteriaDigest:'b'.repeat(64),connector:worker.connector,criteria:{...criteria,sourceKind:'live_browser',recentSampleTarget:20}},author:{creatorId:a.creatorId,seed:a,source:{pageId:'page-test',digest:hash(p),packet:p},operationKey:'official-test'},signal:new AbortController().signal,assertActive:()=>{},bindChild:()=>{throw Error('no child expected');}});assert.equal(result.row.ownership.state,'institution_official');assert.equal(result.row.statistics,null);assert.equal(result.source.metricsNotCollected,true);
});
