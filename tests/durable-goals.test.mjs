import {approveSynthetic} from './helpers/owner-approve.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableGoalChatService} from '../src/long-goals/chat-service.mjs';
import {DurableGoalWorker} from '../src/long-goals/worker.mjs';
import {registerDurableGoalTools} from '../src/long-goals/harness-tools.mjs';
import {SearchSidebarService} from '../src/application/search-sidebar-service.mjs';
import {createCollectorGoalAdapter} from '../src/long-goals/collector-adapter.mjs';
import {resultPageForHumans} from '../src/long-goals/presentation.mjs';
import {createOperationBudget} from '../src/runtime/operation-budget.mjs';

const a={profileDir:'profile-a',cwd:'workspace-a',sessionId:'chat-a'},b={...a,sessionId:'chat-b'},other={...a,profileDir:'profile-b'};
const criteria={keywords:['留学'],topics:[['本科','留学']],desiredCount:1000,minFollowers:1000,minMedianLikes:50,minSamples:5};
const row=(id,state='personal_ip')=>({creatorId:id,name:id,basicData:{followers:{value:5000}},ownership:{state},content:{state:'recommendable'},statisticsByType:{video:{metrics:{likes:{median:100,validCount:20}}}}});
const outcome=(rows,extra={})=>({observations:rows,sourceKind:'synthetic',disposition:'continue',reason:'page_complete',checkpoint:{page:1},nextCursor:{page:2},...extra});
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'durable-goal-')),file=path.join(root,'goals.sqlite');let now=Date.now();const clock=()=>now,s=new DurableGoalStore({file,clock,sourceKind:'synthetic'});t.after(()=>s.close());return {s,file,clock,advance:ms=>now+=ms};}
function approved(s,input=criteria,id='request-a'){const g=s.create(a,'douyin-profile',input,id),c=s.challenge(a,g.id);return s.confirm(a,c.id,'receipt-'+id);}
const worker={profileDir:a.profileDir,connector:'douyin-profile',workerId:'worker-1',leaseMs:1000};

test('passive source observations bridge committed steps but never a paused, resumed or reclaimed epoch',async t=>{
 const {s,advance}=await fixture(t),g=approved(s),first=s.claim(worker);assert.equal(s.canObserveSource(first),true);s.commit(first,outcome([]));assert.equal(s.canObserveSource(first),true);
 assert.equal(s.canObserveSource({...first,goalId:'target_'+'0'.repeat(32)}),false);assert.equal(s.canObserveSource({...first,criteriaDigest:'tampered'}),false);
 const paused=s.control(a,g.id,{action:'pause',commandId:'pause-observer',expectedRevision:s.inspect(a,g.id).revision});assert.equal(s.canObserveSource(first),false);
 s.control(a,g.id,{action:'resume',commandId:'resume-observer',expectedRevision:paused.revision});assert.equal(s.canObserveSource(first),false);
 const fresh=s.claim(worker);assert.equal(s.canObserveSource(fresh),true);advance(1001);s.claim({...worker,workerId:'replacement'});assert.equal(s.canObserveSource(fresh),false);
});

test('goal approval binds one immutable request; duplicate request/receipt cannot duplicate steps',async t=>{
 const {s}=await fixture(t),draft=s.create(a,'douyin-profile',criteria,'one');assert.equal(s.claim(worker),null);
 const c=s.challenge(a,draft.id),g=s.confirm(a,c.id,'receipt-one');assert.equal(g.authorizationExpiresAt,null);assert.equal(g.criteria.desiredCount,1000);
 assert.equal(s.confirm(a,c.id,'receipt-one').id,g.id);assert.equal(s.create(a,'douyin-profile',criteria,'one').id,g.id);
 assert.throws(()=>s.create(a,'douyin-profile',{...criteria,desiredCount:1001},'one'),/goal_request_conflict/);
 assert.throws(()=>s.confirm(a,c.id,'other'),/goal_consent_conflict/);
 assert.ok(s.claim(worker));assert.equal(s.claim({...worker,workerId:'worker-2'}),null);
});
test('no 8h expiry: simulated clock advance permits the same goal, independently of chat existence',async t=>{
 const {s,advance}=await fixture(t),g=approved(s);advance(9*3600000);const lease=s.claim(worker);assert.equal(lease.goalId,g.id);assert.equal(s.inspect(a,g.id).authorization,'approved');
 assert.equal(s.commit(lease,outcome([row('one')])).goal.counts.matched,1);
});
test('revoke pending consent rejects late approval and never queues work',async t=>{
 const {s}=await fixture(t),g=s.create(a,'douyin-profile',criteria,'one'),c=s.challenge(a,g.id);
 s.control(a,g.id,{action:'revoke',commandId:'revoke',expectedRevision:g.revision});assert.throws(()=>s.confirm(a,c.id,'receipt-one'),/goal_consent_stale/);assert.equal(s.claim(worker),null);
});
test('revoke fences in-flight data; history stays readable and late results never count',async t=>{
 const {s}=await fixture(t),g=approved(s),lease=s.claim(worker),r=s.control(a,g.id,{action:'revoke',commandId:'revoke',expectedRevision:g.revision});
 assert.equal(r.state,'revoked');assert.throws(()=>s.heartbeat(lease),/goal_lease_stale/);assert.equal(s.commit(lease,outcome([row('late')])).accepted,false);
 assert.equal(s.results(a,g.id).goal.counts.scanned,0);assert.equal(s.claim(worker),null);assert.ok(s.audit(a,g.id).some(e=>e.kind==='late_result_quarantined'));
 assert.throws(()=>s.control(a,g.id,{action:'resume',commandId:'again',expectedRevision:r.revision+1}),/goal_revision_conflict/);
});
test('pause/resume preserves checkpoint, fences stale attempts and control command retries are idempotent',async t=>{
 const {s}=await fixture(t),g=approved(s),lease=s.claim(worker),paused=s.control(a,g.id,{action:'pause',commandId:'pause',expectedRevision:g.revision});
 assert.equal(s.control(a,g.id,{action:'pause',commandId:'pause',expectedRevision:g.revision}).revision,paused.revision);assert.equal(s.claim(worker),null);
 assert.throws(()=>s.control(a,g.id,{action:'cancel',commandId:'pause',expectedRevision:g.revision}),/goal_command_conflict/);
 const resumed=s.control(a,g.id,{action:'resume',commandId:'resume',expectedRevision:paused.revision});assert.equal(resumed.state,'queued');const newLease=s.claim(worker);assert.equal(newLease.generation,lease.generation+1);
 assert.equal(s.commit(lease,outcome([row('old')])).accepted,false);assert.equal(s.commit(newLease,outcome([row('fresh')])).goal.counts.matched,1);
});
test('lease takeover rejects original worker; replay cannot double-count or overwrite a committed step',async t=>{
 const {s,advance}=await fixture(t),g=approved(s),old=s.claim(worker);advance(1001);const current=s.claim({...worker,workerId:'worker-2'});
 assert.equal(current.stepId,old.stepId);assert.equal(current.generation,2);assert.equal(s.commit(old,outcome([row('stale')])).accepted,false);
 const value=outcome([row('fresh')]);assert.equal(s.commit(current,value).goal.counts.matched,1);assert.equal(s.commit(current,value).replayed,true);
 assert.throws(()=>s.commit(current,outcome([row('changed')])),/goal_result_conflict/);assert.equal(s.inspect(a,g.id).counts.scanned,1);
});
test('current qualification advances after new evidence without mutating the original observation',async t=>{
 const {s}=await fixture(t),g=approved(s),first=s.claim(worker);s.commit(first,outcome([row('one','needs_review')]));const before=s.results(a,g.id).rows[0];assert.equal(before.assessment,'needs_review');
 const next=s.claim(worker);s.commit(next,outcome([row('one')]));const after=s.results(a,g.id).rows[0];assert.equal(after.assessment,'matched');assert.notEqual(before.evidenceDigest,after.evidenceDigest);assert.equal(s.inspect(a,g.id).counts.scanned,1);
});
test('completion ends execution, never counts unknown ownership, and retained result access needs no collection approval',async t=>{
 const {s}=await fixture(t),g=approved(s,{...criteria,desiredCount:1}),lease=s.claim(worker);const result=s.commit(lease,outcome([row('unknown','needs_review'),row('good')]));
 assert.equal(result.goal.state,'completed');assert.equal(result.goal.authorization,'ended');assert.equal(result.goal.counts.matched,1);assert.equal(result.goal.counts.needsReview,1);assert.equal(s.claim(worker),null);assert.equal(s.results(a,g.id).rows.length,2);
});
test('new chat/profile cannot infer or control a goal; native attach only grants the explicitly confirmed goal',async t=>{
 const {s}=await fixture(t),g=approved(s);for(const session of [b,other]){assert.throws(()=>s.inspect(session,g.id),/goal_access_denied/);assert.equal(s.list(session).length,0);}
 assert.throws(()=>s.challenge(other,g.id,'attach'),/goal_access_denied/);
 const c=s.challenge(b,g.id,'attach');assert.throws(()=>s.inspect(b,g.id),/goal_access_denied/);s.confirm(b,c.id,'attach-one');assert.equal(s.inspect(b,g.id).id,g.id);
 assert.throws(()=>s.challenge(b,g.id),/goal_access_denied/);const g2=approved(s,criteria,'second');assert.throws(()=>s.inspect(b,g2.id),/goal_access_denied/);
});
test('checkpoint and ACL survive SQLite reopen; source kind mismatch cannot contaminate real goals',async t=>{
 const {s,file}=await fixture(t),g=approved(s);s.commit(s.claim(worker),outcome([row('one')],{checkpoint:{cursor:'page-2'}}));
 const reopened=new DurableGoalStore({file,sourceKind:'synthetic'});try{assert.equal(reopened.inspect(a,g.id).checkpoint.cursor,'page-2');assert.equal(reopened.results(a,g.id).rows.length,1);assert.throws(()=>reopened.commit(reopened.claim(worker),outcome([row('bad')],{sourceKind:'live_browser'})),/goal_source_kind_mismatch/);}finally{reopened.close();}
});
test('Chat requests deduplicate without asking or granting; approved controls still share one service',async t=>{
 const {s}=await fixture(t),agent={};let asks=0;const service=new DurableGoalChatService({store:s,connector:'douyin-profile',resolveSession:()=>a,ask:async()=>{asks++;throw Error('must not ask');}}),execution={signal:new AbortController().signal,callId:'call-one'},input={requestId:'chat-start',criteria};
 const [draft,duplicate]=await Promise.all([service.start(agent,input,execution),service.start(agent,input,execution)]);assert.equal(asks,0);assert.equal(draft.id,duplicate.id);assert.equal(draft.authorization,'pending');const g=await approveSynthetic(service,a,draft);assert.equal((await service.execute(agent,'pause',{goalId:g.id,commandId:'pause',expectedRevision:g.revision})).state,'paused');await assert.rejects(()=>service.execute(agent,'approve',{goalId:g.id}),/goal_action_unavailable/);
});

test('version-three pending request retains exact rules and leaves old paused goal unchanged',async t=>{
 const {s}=await fixture(t),recent={...criteria,desiredCount:2,discoveryStrategy:'recent_first'},old=approved(s,recent,'legacy-before-v3');s.control(a,old.id,{action:'pause',commandId:'freeze-old-before-v3',expectedRevision:old.revision});const original=s.inspect(a,old.id),service=new DurableGoalChatService({store:s,connector:'douyin-profile',resolveSession:()=>a,recentFirstEnabled:true,ask:async()=>{throw Error('must not ask');}}),draft=await service.start({}, {requestId:'explicit-v3',criteria:{...recent,preflightPolicy:'active-author-preflight.3'}},{signal:new AbortController().signal,callId:'v3'});assert.equal(draft.authorization,'pending');assert.equal(s.claim(worker),null);const g=await approveSynthetic(service,a,draft);assert.equal(g.authorization,'approved');assert.equal(g.criteria.preflightPolicy,'active-author-preflight.3');assert.deepEqual(s.inspect(a,old.id),original);
});

test('worker lease heartbeat aborts on revoke; adapter late result is retained without promoting candidates',async t=>{
 const {s}=await fixture(t),g=approved(s);let release,entered;const ready=new Promise(r=>entered=r);
 const w=new DurableGoalWorker({store:s,...worker,leaseMs:150,adapter:()=>new Promise(resolve=>{release=()=>resolve(outcome([row('late')]));entered();})});const running=w.tick();await ready;
 s.control(a,g.id,{action:'revoke',commandId:'revoke',expectedRevision:g.revision});await running;release();await delay(20);assert.equal(s.inspect(a,g.id).counts.scanned,0);assert.ok(s.audit(a,g.id).some(e=>e.kind==='late_result_quarantined'));
});
test('worker time budget fences late success and waits for review instead of endlessly retrying',async t=>{
 const {s}=await fixture(t),g=approved(s);let release;const w=new DurableGoalWorker({store:s,...worker,stepTimeoutMs:100,adapter:()=>new Promise(r=>release=()=>r(outcome([row('late')])))});
 assert.equal((await w.tick()).accepted,false);release();await delay(20);const goal=s.inspect(a,g.id);assert.equal(goal.state,'waiting');assert.equal(goal.reason,'step_timeout_requires_review');assert.equal(goal.counts.scanned,0);assert.equal(s.claim(worker),null);
 const receipt=s.audit(a,g.id).find(e=>e.kind==='step_budget_recorded').detail;assert.equal(receipt.budget.expired,'time_limit');assert.equal(receipt.budget.activeUsedMs,100);assert.equal(receipt.attemptDisposition,'interrupted');
});

test('worker keeps active time across human wait and retains specific timeout causes',async t=>{
 let at=0,id=0;const timers=new Map(),createBudget=opts=>createOperationBudget({...opts,now:()=>at,schedule:(fn,ms)=>{timers.set(++id,{fn,due:at+ms});return id;},unschedule:id=>timers.delete(id)}),advance=ms=>{at+=ms;for(const [id,timer]of [...timers])if(timer.due<=at){timers.delete(id);timer.fn();}};
 const {s}=await fixture(t),g=approved(s);const w=new DurableGoalWorker({store:s,...worker,createBudget,stepTimeoutMs:150,manualWaitMs:500,adapter:async({withManualWait})=>{await withManualWait(async()=>advance(220));return outcome([row('after-human')]);}});
 assert.equal((await w.tick()).accepted,true);assert.equal(s.inspect(a,g.id).counts.scanned,1);
 const saved=s.audit(a,g.id).find(e=>e.kind==='step_budget_recorded').detail;assert.equal(saved.budget.manualUsedMs,220);assert.equal(saved.budget.activeUsedMs,0);assert.equal(saved.budget.expired,null);assert.equal(saved.attemptDisposition,'committed');assert.equal(saved.criteriaDigest,g.criteriaDigest);
 const second=approved(s,criteria,'manual-timeout');s.control(a,g.id,{action:'pause',commandId:'pause-test',expectedRevision:s.inspect(a,g.id).revision});
 const blocked=new DurableGoalWorker({store:s,...worker,createBudget,stepTimeoutMs:1000,manualWaitMs:30,adapter:async({withManualWait})=>{await withManualWait(async()=>advance(100));return outcome([row('late-human')]);}});
 await blocked.tick();assert.equal(s.inspect(a,second.id).reason,'manual_wait_time_limit');assert.equal(s.inspect(a,second.id).counts.scanned,0);
 const expired=s.audit(a,second.id).find(e=>e.kind==='step_budget_recorded').detail;assert.equal(expired.budget.manualUsedMs,30);assert.equal(expired.budget.activeUsedMs,0);assert.equal(expired.budget.expired,'manual_wait_time_limit');
});

test('historical worker budgets stay bound to their attempt and never restore a revoked goal',async t=>{
 const {s}=await fixture(t),g=approved(s),lease=s.claim(worker),budget={activeLimitMs:1000,manualLimitMs:500,activeUsedMs:20,manualUsedMs:200,mode:'active',expired:null};
 const receipt={startedAt:'2026-12-09T09:00:00.000Z',finishedAt:'2026-12-09T09:00:00.220Z',budget};
 const revoked=s.control(a,g.id,{action:'revoke',commandId:'revoke-budget',expectedRevision:g.revision});
 assert.equal(s.recordAttemptBudget(lease,receipt).recorded,true);assert.equal(s.inspect(a,g.id).revision,revoked.revision);assert.equal(s.inspect(a,g.id).state,'revoked');assert.equal(s.inspect(a,g.id).counts.scanned,0);
 assert.throws(()=>s.recordAttemptBudget({...lease,criteriaDigest:'wrong'},receipt),/goal_worker_denied/);
 assert.throws(()=>s.recordAttemptBudget({...lease,epoch:lease.epoch+1},receipt),/goal_worker_denied/);
 assert.throws(()=>s.recordAttemptBudget({...lease,token:'wrong'},receipt),/goal_worker_denied/);
 assert.throws(()=>s.recordAttemptBudget(lease,{...receipt,budget:{...budget,manualUsedMs:501}}),/goal_budget_invalid/);
 assert.equal(s.audit(a,g.id).filter(e=>e.kind==='step_budget_recorded').length,1);
});

test('known collection and manual timeouts do not become a generic adapter failure',async t=>{
 for(const code of ['time_limit','manual_takeover_expired','manual_wait_time_limit']){
  const {s}=await fixture(t),g=approved(s);const w=new DurableGoalWorker({store:s,...worker,adapter:async()=>{throw Object.assign(Error(code),{code});}});
  await w.tick();assert.equal(s.inspect(a,g.id).reason,code);
 }
});
test('exhausted search enters recoverable attention; team exclusion and paginated result limits apply',async t=>{
 const {s}=await fixture(t),g=approved(s,{...criteria,acceptPersonalWithTeam:false});s.commit(s.claim(worker),outcome([row('a','personal_with_team'),row('b'),row('c')],{disposition:'exhausted',reason:'search_exhausted'}));
 const result=s.results(a,g.id,{limit:2});assert.equal(result.goal.state,'waiting');assert.equal(result.goal.counts.excluded,1);assert.equal(result.nextAfter,'b');assert.deepEqual(s.results(a,g.id,{limit:2,after:result.nextAfter}).rows.map(r=>r.creatorId),['c']);assert.equal(s.claim(worker),null);
});
test('connector lease is exclusive across two goals and two SQLite connections',async t=>{
 const {s,file,clock}=await fixture(t),first=approved(s),second=approved(s,criteria,'second');const another=new DurableGoalStore({file,clock,sourceKind:'synthetic'});
 try{const lease=s.claim(worker);assert.equal(lease.goalId,first.id);assert.equal(another.claim({...worker,workerId:'second-worker'}),null);s.commit(lease,outcome([],{disposition:'wait',reason:'manual_check'}));assert.equal(another.claim({...worker,workerId:'second-worker'}).goalId,second.id);}finally{another.close();}
});
test('native tool registry and sidebar call the same persistent service without old 8h grants',async t=>{
 const {s}=await fixture(t),agent={},otherAgent={},service=new DurableGoalChatService({store:s,connector:'douyin-profile',resolveSession:x=>x===agent?a:b,ask:async r=>({answers:[{id:r.questions[0].id,selected:[r.questions[0].options[0].label]}]})});
 const registered=new Map(),ctx={tools:{register:tool=>registered.set(tool.name,tool)}};
 const names=registerDurableGoalTools({ctx,service,defineTool:x=>x});assert.equal(names.length,13);for(const action of ['review_start','review_state','review_results','review_stop'])assert(registered.has('media_ops_goal_'+action));assert.equal(registered.has('media_ops_goal_approve'),false);
 const execution={agent,signal:new AbortController().signal,callId:'native-test-call'},start=JSON.parse(await registered.get('media_ops_goal_start').execute({input:JSON.stringify({requestId:'native-tools',criteria})},execution));assert.equal(start.ok,true);
 const sidebar=new SearchSidebarService({durable:service,resolveAgent:async sessionId=>sessionId==='session-a'?agent:otherAgent});const g=await approveSynthetic(service,a,start.value);
 assert.equal((await sidebar.execute('session-a','durable-list',{})).goals[0].id,g.id);
 assert.equal((await sidebar.execute('session-a','durable-state',{goalId:g.id})).authorization,'approved');
 await assert.rejects(()=>sidebar.execute('session-b','durable-state',{goalId:g.id}),/goal_access_denied/);
 const stopped=await sidebar.execute('session-a','durable-cancel',{goalId:g.id,commandId:'cancel-native',expectedRevision:g.revision});assert.equal(stopped.state,'cancelled');
 assert.equal((await service.execute(agent,'results',{goalId:g.id})).rows.length,0);
});
test('session replacement cannot submit an owner confirmation prepared in the old chat',async t=>{
 const {s}=await fixture(t);let current=a;const service=new DurableGoalChatService({store:s,connector:'douyin-profile',resolveSession:()=>current,ask:async()=>{throw Error('must not ask');}}),g=await service.start({}, {requestId:'late-native',criteria},{signal:new AbortController().signal,callId:'pending-call'});current=b;await assert.rejects(()=>approveSynthetic(service,b,g),/denied/);assert.equal(s.claim(worker),null);
});

test('collector bridge reuses immutable request identity and pauses exhausted / interrupted collection',async t=>{
 const {s}=await fixture(t),g=approved(s);let requests=[],state='completed',resultDigest='saved-result';
 const collector={startSubmitted:async(need,submission)=>{requests.push({need,submission});return {id:'child-one'};},record:()=>({state,resultDigest,sourceKind:'synthetic'}),result:async()=>({rows:[row('collected')]}),stop:async()=>{}};
 const adapter=createCollectorGoalAdapter({collector}),lease=s.claim(worker),parameters={lease,signal:new AbortController().signal,assertActive:()=>s.heartbeat(lease)};
 const result=await adapter(parameters);assert.equal(result.disposition,'exhausted');assert.equal(result.reason,'search_exhausted');assert.equal(result.observations.length,1);
 await adapter(parameters);assert.deepEqual(requests[0].submission,requests[1].submission);assert.equal(requests[0].need.recentSampleTarget,20);
 state='interrupted';resultDigest=null;const failed=await adapter(parameters);assert.equal(failed.disposition,'wait');assert.equal(failed.reason,'child_result_requires_reconciliation');assert.deepEqual(failed.nextCursor,lease.cursor);
 assert.equal(s.commit(lease,result).goal.state,'waiting');assert.equal(s.inspect(a,g.id).counts.matched,1);
});
test('human result page is complete bounded JSON and exposes a continuation without spilling raw works',async t=>{
 const {s}=await fixture(t),g=approved(s),lease=s.claim(worker);const rows=Array.from({length:30},(_,i)=>({...row('a'+String(i).padStart(2,'0')),name:'作者'.repeat(150),workTitles:{large:'x'.repeat(20000)}}));s.commit(lease,outcome(rows));
 const page=resultPageForHumans(s.results(a,g.id,{limit:50}),7000);assert.ok(page.rows.length>0&&page.rows.length<30);assert.ok(Buffer.byteLength(JSON.stringify(page))<=7000);assert.equal(page.nextAfter,page.rows.at(-1).creatorId);assert.equal(Object.hasOwn(page.rows[0].observation,'workTitles'),false);assert.equal(s.results(a,g.id,{after:page.nextAfter}).rows[0].creatorId,rows[page.rows.length].creatorId);
});
test('sidebar detail is bound to the current goal, verifies evidence digest and excludes invisible plays',async t=>{
 const {s}=await fixture(t),g=approved(s),lease=s.claim(worker),r=row('one');r.profileUrl='https://www.douyin.com/user/MS4synthetic_author_1';r.statisticsByType.video.metrics.plays={median:1000,validCount:20};s.commit(lease,outcome([r]));
 const service=new DurableGoalChatService({store:s,connector:'douyin-profile',resolveSession:agent=>agent==='other'?b:a,ask:async()=>{throw Error('not used');}}),detail=await service.execute('self','detail',{goalId:g.id,creatorId:'one'});assert.equal(detail.goalId,g.id);assert.equal(detail.candidate.name,'one');assert.equal(detail.observation,undefined);assert.equal(detail.candidate.statistics.video.metrics.plays,undefined);await assert.rejects(()=>service.execute('other','detail',{goalId:g.id,creatorId:'one'}),/goal_access_denied/);await assert.rejects(()=>service.execute('self','detail',{goalId:g.id,creatorId:'foreign'}),/goal_candidate_unavailable/);
});
