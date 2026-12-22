import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {MediaService} from '../src/service.mjs';import {createSessionBrowserWorkflow} from '../scripts/lib/session-browser-workflow.mjs';
import {hash} from '../src/discovery/candidates.mjs';import {discoveryRunnerPage} from '../scripts/lib/discovery-runner-page.mjs';
import {renderSessionLedger} from '../scripts/lib/session-ledger-page.mjs';import {startDiscoveryRunnerServer} from '../scripts/lib/discovery-runner-server.mjs';
const ids=['MS4syntheticAAAA','MS4syntheticBBBB','MS4syntheticCCCC'];
const need={keywords:['合成验收'],rule:{groups:[{id:'topic',terms:['合成']}],excludedTerms:[]},maxAuthors:3,maxWorks:2,maxMinutes:1,maxNavigations:40};
const pause=()=>new Promise(r=>setTimeout(r,10));
function dependencies({count=2,mode='normal'}={}){let launches=0,searches=0,calls=[],held=null;return{
 state:()=>({launches,searches,calls,held}),
 openSession:async()=>{launches++;const id='synthetic-session-'+launches;let active=null,closed=false,n=0;
  return{id,assertLive(){if(closed)throw Error('closed');},async snapshot(){this.assertLive();return this.record();},record(){return{id,targetId:'synthetic-page-'+launches,contextId:'synthetic-context-'+launches,closed,bad:false,launchCount:1,borrowCount:n,activeLeaseId:active?.id??null};},
   async borrow(){assert.equal(active,null);active={id:'lease-'+(++n),sessionId:id,targetId:'synthetic-page-'+launches,contextId:'synthetic-context-'+launches,context:{},page:{}};return active;},release(l){assert.equal(active,l);active=null;},async close(){assert.equal(active,null);closed=true;}};},
 search:async({need,save,browserSession})=>{searches++;const lease=await browserSession.borrow();browserSession.release(lease);const s={sourceKind:'synthetic',need,result:{authors:ids.slice(0,count).map((creatorId,i)=>({creatorId,name:'合成作者'+i,accountType:{excluded:false}}))},state:'completed',navigations:1};await save(s);return s;},
 collect:async({targets:[t],out,policy,signal,browserSession})=>{const lease=await browserSession.borrow(),index=calls.filter(x=>x.creatorId===t.creatorId).length;calls.push({creatorId:t.creatorId,index,sessionId:lease.sessionId});
  if(['hold-second','hold-second-empty'].includes(mode)&&t.creatorId===ids[1]&&index===0){held=t.creatorId;if(!signal.aborted)await new Promise(r=>signal.addEventListener('abort',r,{once:true}));}
  const fault=mode==='fault-all'&&(t.creatorId===ids[2]||index===0),at=new Date().toISOString(),row={creatorId:t.creatorId,name:t.name,sourceUrl:'https://www.douyin.com/user/'+t.creatorId,
   basic:{state:'collected',identityBound:true,followers:{status:'exact_page_match',value:'0'},response:null},content:{state:'needs_evidence',works:[]},recent:{state:'collected',works:[],stopReason:fault?'pagination_loading_timeout':'observed_profile_end_not_full_account_proof',pagination:{contiguousPages:1}},timeline:[],metricAudits:[],issues:[],pages:[],responseReads:fault?[{kind:'post',state:'hard_timeout'}]:[]};
  const capture={version:'creator-goal-capture.1',sourceKind:'synthetic',policy,rows:[row],startedAt:at,updatedAt:at,finishedAt:at,navigations:1,state:signal.aborted?'partial':'completed',stopReason:signal.aborted?'cancelled':null,browserSession:{id:lease.sessionId,targetId:lease.targetId,contextId:lease.contextId,leaseId:lease.id,ownedByCollector:false}};
  if(mode==='hold-second-empty'&&signal.aborted)capture.rows=[];
  await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(capture));browserSession.release(lease);return capture;}
 };}
async function setup(options){const root=await fs.mkdtemp(path.join(os.tmpdir(),'session-workbench-')),d=dependencies(options),adapters=createSessionBrowserWorkflow({root,...d,experimentLabel:'合成测试，不是平台验收'}),service=await MediaService.openDiscoveryTrials({root,...adapters});return{root,d,adapters,service};}
test('stop preserves the first author and resumes only the unfinished author in the SAME page/session',async()=>{
 const {root,d,service}=await setup({mode:'hold-second'});try{const a=await service.start(need);while(!d.state().held)await pause();await service.stop(a.id);await service.active?.promise;
  const first=await service.result(a.id),before=hash(first),cp=JSON.parse(await fs.readFile(path.join(service.dir(a.id),'checkpoint.json')));assert.deepEqual(cp.completedIds,[ids[0]]);assert.equal(first.sessionWorkflow.pendingIds.length,1);
  const b=await service.resume(a.id);await service.active?.promise;const next=await service.result(b.id);assert.notEqual(a.id,b.id);assert.equal(service.record(a.id).state,'stopped');assert.equal(service.record(b.id).state,'completed');assert.equal(hash(await service.result(a.id)),before);
  assert.equal(d.state().launches,1);assert.equal(d.state().searches,1);assert.deepEqual(d.state().calls.map(x=>x.creatorId),[ids[0],ids[1],ids[1]]);assert.equal(new Set(d.state().calls.map(x=>x.sessionId)).size,1);assert.equal(next.rows.length,2);assert.equal(next.sessionWorkflow.inheritsSavedAuthors,true);assert.equal(next.sessionWorkflow.selected[ids[0]],cp.selected[ids[0]]);assert.equal(next.businessWrites,0);
  await assert.rejects(()=>service.resume(b.id),/没有待接续/);await assert.rejects(()=>service.resume(a.id),/已有接续/);await service.endSession();assert.equal(service.status().browserSession.closed,true);
 }finally{await service.close();}
});
test('recovery has a chain-wide budget and a failed original never disappears behind its successful revisit',async()=>{
 const {service,d}=await setup({count:3,mode:'fault-all'});try{const a=await service.start(need);await service.active?.promise;const report=await service.result(a.id),ledger=report.sessionWorkflow;
  assert.equal(ledger.recoveryUsed,2);assert.equal(ledger.attempts.length,5);assert.equal(ledger.pendingIds.length,1);assert.equal(ledger.attempts.filter(r=>r.evaluation?.transportRecovered).length,2);
  assert.equal(ledger.attempts.filter(r=>r.kind==='original'&&r.stopReason==='pagination_loading_timeout').length,3);assert.ok(ledger.attempts.filter(r=>r.kind==='recovery').every(r=>r.original.captureDigest));
  const b=await service.resume(a.id);await service.active?.promise;const child=(await service.result(b.id)).sessionWorkflow;assert.equal(child.recoveryUsed,2);assert.equal(child.attempts.length,6);assert.equal(d.state().searches,1);assert.equal(child.pendingIds.length,1);assert.equal(d.state().launches,1);await assert.rejects(()=>service.resume(a.id),/已有接续/);
 }finally{await service.close();}
});
test('stopping before any author fields exist preserves the empty step and still permits explicit continuation',async()=>{
 const {service,d}=await setup({mode:'hold-second-empty'});try{const a=await service.start(need);while(!d.state().held)await pause();await service.stop(a.id);await service.active?.promise;const parent=await service.result(a.id);assert.equal(parent.sessionWorkflow.pendingIds.length,1);
  assert.equal((await service.attempt(a.id,'step_002')).capture.rows.length,0);const b=await service.resume(a.id);await service.active?.promise;assert.equal(service.record(b.id).state,'completed');assert.equal((await service.result(b.id)).sessionWorkflow.attempts.length,3);
 }finally{await service.close();}
});
test('tampering with a parent raw step rejects aggregate reads, attempt access and continuation',async()=>{
 const {service}=await setup({mode:'hold-second'});try{const a=await service.start(need);while(service.record(a.id).progress.currentCreatorId!==ids[1])await pause();await service.stop(a.id);await service.active?.promise;
  const cp=JSON.parse(await fs.readFile(path.join(service.dir(a.id),'checkpoint.json'))),ref=cp.attempts[0];await fs.writeFile(path.join(service.dir(a.id),'attempts',ref.key,'goals/capture.json'),'{}');
  await assert.rejects(()=>service.result(a.id),/摘要|账号/);await assert.rejects(()=>service.resume(a.id),/摘要|账号/);await assert.rejects(()=>service.attempt(a.id,ref.key),/摘要|账号/);
 }finally{await service.close();}
});
test('server restart restores artifacts without collecting and explicit continuation records a NEW session',async()=>{
 const {root,d,service}=await setup({mode:'hold-second'});const a=await service.start(need);while(!d.state().held)await pause();await service.stop(a.id);await service.active?.promise;await service.close();
 const other=dependencies(),s=await MediaService.openDiscoveryTrials({root,...createSessionBrowserWorkflow({root,...other,experimentLabel:'合成测试，不是平台验收'})});
 try{assert.equal(other.state().calls.length,0);assert.equal(other.state().launches,0);await s.result(a.id);assert.equal(other.state().calls.length,0);const b=await s.resume(a.id);await s.active?.promise;assert.equal(s.record(b.id).state,'completed');assert.equal(other.state().launches,1);assert.equal(other.state().searches,0);}finally{await s.close();}
});
test('session UI parses, escapes evidence and explains retained failure and continuation boundaries',()=>{
 const html=discoveryRunnerPage('fixed',{separatedGoals:true,singleSession:true});new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]);assert.match(html,/不恢复原请求或旧游标|不接用|从主页重新观察/);assert.match(html,/id="resume"/);assert.match(html,/结束空闲浏览器会话/);
 const view=renderSessionLedger({runId:'run_'+'a'.repeat(32),completedIds:[],pendingIds:[],maximumRecoveryRevisits:2,recoveryUsed:0,selected:{},attempts:[{runId:'bad',key:'bad',name:'<img onerror=x>',creatorId:'a',samples:0,stopReason:'x'}]});assert.ok(!view.includes('<img'));assert.match(view,/不重复累加/);
});
test('new resume/close APIs require same-origin token and reject supplied paths or changed demands',async()=>{
 const {service}=await setup();const app=await startDiscoveryRunnerServer(service,{workflowMode:'single_session'});
 try{const token=(await(await fetch(app.url)).text()).match(/const token="([a-f0-9]+)"/)[1],headers={origin:app.url,'content-type':'application/json','x-run-token':token},a=await service.start(need);await service.active?.promise;
  assert.equal((await fetch(app.url+'/api/runs/'+a.id+'/resume',{method:'POST',headers,body:JSON.stringify({profile:'other'})})).status,400);
  assert.equal((await fetch(app.url+'/api/session/close',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(app.url+'/api/runs/'+a.id+'/resume',{method:'POST',headers,body:'{}'})).status,409);
  assert.equal((await fetch(app.url+'/runs/'+a.id+'/attempts/step_001/')).status,200);assert.equal((await fetch(app.url+'/runs/'+a.id+'/attempts/../')).status,404);
 }finally{await app.close();}
});
