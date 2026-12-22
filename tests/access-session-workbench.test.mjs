import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {EventEmitter} from 'node:events';
import {CreatorBrowserSession} from '../scripts/lib/creator-browser-session.mjs';import {createSessionBrowserWorkflow} from '../scripts/lib/session-browser-workflow.mjs';import {collectCreatorGoals} from '../scripts/lib/collect-creator-goals.mjs';import {runDouyinSearchTrial} from '../scripts/lib/douyin-search-trial.mjs';import {MediaService} from '../src/service.mjs';
const ids=['MS4syntheticGateA','MS4syntheticGateB'],need={keywords:['合成门禁测试'],rule:{groups:[{id:'topic',terms:['测试']}],excludedTerms:[]},maxAuthors:2,maxWorks:2,maxMinutes:1,maxNavigations:20},pause=()=>new Promise(r=>setTimeout(r,5));

test('explicit retry reopens an expired persisted gate on the same page and preserves the gate if human wait expires again',async()=>{
 const {session,page}=sdk(),root=await fs.mkdtemp(path.join(os.tmpdir(),'expired-gate-reopen-')),targetUrl='https://www.douyin.com/search/synthetic';await page.goto(targetUrl);page.setText('请完成以下验证');let calls=0,navigations=0;const goto=page.goto;page.goto=async u=>{navigations++;await goto(u);};
 await fs.writeFile(path.join(root,'access-gate.json'),JSON.stringify({version:'session-access-gate.1',epoch:1,gate:{code:'security_verification_required',targetUrl,sessionId:session.id},events:[{kind:'old_gate_expired'}]}));
 const workflow=createSessionBrowserWorkflow({root,headless:true,reopenExpiredGate:true,openSession:async()=>session,onAccessGate:async g=>{calls++;assert.equal(g.page,page);assert.equal(g.context.sessionId,session.id);if(calls===1)throw Error('manual_takeover_expired');page.setText('公开用户列表已经显示，本测试不连接平台');}});
 try{await workflow.initializeWorkflow();await assert.rejects(workflow.beforeRun,/manual_takeover_expired/);assert.equal(workflow.workflowStatus().accessGate.code,'security_verification_required');await workflow.beforeRun();assert.equal(calls,2);assert.equal(navigations,0);assert.equal(workflow.workflowStatus().accessGate,null);const saved=JSON.parse(await fs.readFile(path.join(root,'access-gate.json')));assert.equal(saved.events[0].kind,'old_gate_expired');assert.equal(saved.events.at(-1).kind,'explicit_gate_recheck_completed');assert.equal(saved.events.at(-1).authenticationVerified,false);}finally{await workflow.closeWorkflow();}
});

test('human recheck cannot clear a persisted gate while a challenge remains or after navigation to another page',async()=>{
 for(const mode of ['still-visible','different-page']){
  const {session,page}=sdk(),root=await fs.mkdtemp(path.join(os.tmpdir(),'gate-reopen-denied-')),targetUrl='https://www.douyin.com/search/synthetic';await page.goto(targetUrl);page.setText('请完成以下验证');
  await fs.writeFile(path.join(root,'access-gate.json'),JSON.stringify({version:'session-access-gate.1',epoch:1,gate:{code:'security_verification_required',targetUrl},events:[]}));
  const workflow=createSessionBrowserWorkflow({root,headless:true,reopenExpiredGate:true,openSession:async()=>session,onAccessGate:async()=>{if(mode==='different-page'){page.setText('公开内容已经显示，本测试不连接平台');await page.goto('https://www.douyin.com/search/other');}}});
  try{await workflow.initializeWorkflow();await assert.rejects(workflow.beforeRun,mode==='still-visible'?/security_verification_required/:/manual_gate_check_not_ready/);assert.notEqual(workflow.workflowStatus().accessGate,null);}finally{await workflow.closeWorkflow();}
 }
});

test('without a human bridge the persisted gate keeps blocking, with no browser launch',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gate-no-bridge-'));await fs.writeFile(path.join(root,'access-gate.json'),JSON.stringify({version:'session-access-gate.1',epoch:1,gate:{code:'security_verification_required',targetUrl:'https://www.douyin.com/search/synthetic'},events:[]}));
 const workflow=createSessionBrowserWorkflow({root,openSession:async()=>{throw Error('must_not_launch');}});await workflow.initializeWorkflow();await assert.rejects(workflow.beforeRun,/登录或验证门禁尚未完成核查/);
});

test('ordinary batch preflight never reopens a gate merely because it has a human callback',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'gate-reopen-opt-in-'));await fs.writeFile(path.join(root,'access-gate.json'),JSON.stringify({version:'session-access-gate.1',epoch:1,gate:{code:'security_verification_required',targetUrl:'https://www.douyin.com/search/synthetic'},events:[]}));
 const workflow=createSessionBrowserWorkflow({root,onAccessGate:async()=>{throw Error('must_not_reopen');},openSession:async()=>{throw Error('must_not_launch');}});await workflow.initializeWorkflow();await assert.rejects(workflow.beforeRun,/登录或验证门禁尚未完成核查/);
});

test('expired human handoff retains its precise cause even when the challenge is still visible',async()=>{
 const {session,page}=sdk();page.setText('请完成以下验证');
 try{const r=await runDouyinSearchTrial({need,runId:'run_'+'f'.repeat(32),browserSession:session,manualWaitMs:240000,onAccessGate:async()=>{throw Object.assign(Error('manual_takeover_expired'),{code:'manual_takeover_expired'});},save:async()=>{}});
 assert.equal(r.stopReason,'manual_takeover_expired');assert.equal(r.failureOperation.lateGateDetected,true);
 }finally{await session.close();}
});

test('real search collector path preserves a one-minute active allowance after 65 seconds of controlled human wait',async t=>{
 const {session,page}=sdk();page.setText('请完成以下验证');let entered,navigated=false,at=0;
 const gateEntered=new Promise(resolve=>entered=resolve);t.mock.method(performance,'now',()=>at);t.mock.timers.enable({apis:['setTimeout','Date']});
 page.goto=async()=>{navigated=true;throw Error('controlled_stop_after_human_return');};
 try{
  const running=runDouyinSearchTrial({need,runId:'run_'+'e'.repeat(32),browserSession:session,manualWaitMs:120000,save:async()=>{},onAccessGate:async()=>{entered();await new Promise(resolve=>setTimeout(resolve,65000));page.setText('公开页面已加载，内容足够；本测试不连接平台');}});
  await gateEntered;at=65000;t.mock.timers.tick(65000);const r=await running;
  assert.equal(navigated,true);assert.notEqual(r.stopReason,'time_limit');assert.equal(r.timeBudget.manualUsedMs,65000);assert.equal(r.timeBudget.activeUsedMs,0);assert.equal(r.timeBudget.expired,null);
 }finally{await session.close();}
});
test('observed gateway permits only one homepage fallback; an unavailable homepage or login gate never submits search',async()=>{
 for(const mode of ['ready','gateway','login']){
  const {session,page}=sdk(),navigations=[];let url='https://www.douyin.com/',submissions=0;
  page.url=()=>url;page.goto=async value=>{url=value;navigations.push(value);return{status:()=>url.includes('/search/')||mode==='gateway'?502:200};};
  page.title=async()=>url.includes('/search/')||mode==='gateway'?'502 Bad Gateway':'抖音';
  const input={filter(){return this;},count:async()=>!url.includes('/search/')&&mode==='ready'?1:0,fill:async()=>{},press:async()=>{submissions++;throw Error('synthetic_submit_stop');}};
  page.getByPlaceholder=()=>input;
  page.locator=selector=>selector==='body'?{innerText:async()=>navigations.length>1&&!url.includes('/search/')&&mode==='login'?'扫码登录 验证码登录':'502 Bad Gateway'}:{filter(){return this;},evaluateAll:async()=>[]};
  try{
   const source=await runDouyinSearchTrial({need,runId:'run_'+'c'.repeat(32),browserSession:session,save:async()=>{}});
   assert.deepEqual(navigations,[`https://www.douyin.com/search/${encodeURIComponent(need.keywords[0])}`,'https://www.douyin.com/']);
   assert.equal(source.searchEntryFallbacks.length,1);assert.equal(source.searchEntryFallbacks[0].reason,'observed_upstream_bad_gateway');
   assert.equal(submissions,mode==='ready'?1:0);assert.equal(session.record().activeLeaseId,null);
   if(mode==='login')assert.equal(source.stopReason,'login_prompt');
   if(mode==='gateway')assert.equal(source.stopReason,'search_page_not_ready');
  }finally{await session.close();}
 }
});
function sdk(index=1){const page=new EventEmitter(),context=new EventEmitter(),browser=new EventEmitter();let pageClosed=false,contextClosed=false,url='https://www.douyin.com/',text='公开页面已加载，内容足够用于门禁核查，不代表已登录';
 page.isClosed=()=>pageClosed;page.setDefaultTimeout=()=>{};page.url=()=>url;page.setText=v=>{text=v;};page.goto=async v=>{url=v;};page.locator=()=>({innerText:async()=>text,filter(){return this;},evaluateAll:async()=>[]});page.close=async()=>{pageClosed=true;page.emit('close');};browser.isConnected=()=>!contextClosed;context.browser=()=>browser;context.close=async()=>{contextClosed=true;await page.close();context.emit('close');browser.emit('disconnected');};
 const session=new CreatorBrowserSession({context,page,cdp:{send:async()=>({targetInfo:{targetId:'target-'+index,browserContextId:'context-'+index}})},targetId:'target-'+index,contextId:'context-'+index});return {session,page,context};}

test('failed cached pagination retains cursor evidence and forces fresh prefix verification on explicit continuation',async()=>{
 const {session,page}=sdk();let navigations=0;const goto=page.goto;page.goto=async u=>{navigations++;return goto(u);};page.title=async()=> '受控搜索';page.waitForTimeout=async()=>new Promise(r=>setTimeout(r,1));
 const user={sec_uid:ids[0],nickname:'合成门禁测试',signature:'测试'},url='https://www.douyin.com/aweme/v1/web/discover/search/?keyword='+encodeURIComponent(need.keywords[0])+'&offset=0';
 const chain={filter(){return this;},first(){return this;},count:async()=>1,waitFor:async()=>{},fill:async()=>{},press:async()=>{},click:async()=>{const req={frame:()=>({url:page.url})};page.emit('request',req);page.emit('response',{request:()=>req,url:()=>url,headers:()=>({'content-type':'application/json'}),status:()=>200,text:async()=>JSON.stringify({status_code:0,cursor:10,has_more:1,user_list:[{user_info:user}]})});}};
 page.getByPlaceholder=()=>chain;page.getByText=()=>chain;const loc=page.locator;page.locator=s=>s==='body'?loc(s):{...chain,evaluateAll:async()=>s.startsWith('a[href*=')?[{creatorId:ids[0],text:'合成门禁测试'}]:[]};
 page.mouse={move:async()=>{},wheel:async()=>{throw Error('controlled_missing_page_response');}};
 const run=position=>runDouyinSearchTrial({need,runId:'run_'+'d'.repeat(32),browserSession:session,discoveryOnly:true,searchPage:{...position,searchKey:'synthetic-prefix'},save:async()=>{}});
 try{
  const first=await run({requestCursor:'0',replay:[]});assert.equal(first.state,'completed',JSON.stringify({reason:first.stopReason,failure:first.failureOperation}));assert.equal(navigations,1);
  const p=first.discoveryPage,second=await run({requestCursor:'10',replay:[{requestCursor:p.requestCursor,nextCursor:p.nextCursor,identityDigest:p.identityDigest}]});
  assert.equal(second.state,'failed');assert.equal(second.discoveryPageNavigation.sameSearchPageReused,true);assert.equal(second.searchPageDiagnostics.cacheInvalidated,true);assert.deepEqual(second.searchPageDiagnostics.receivedCursors,['0']);assert.equal(second.searchPageDiagnostics.requestedCursor,'10');
  const third=await run({requestCursor:'0',replay:[]});assert.equal(third.state,'completed');assert.equal(third.discoveryPageNavigation.sameSearchPageReused,false);assert.equal(navigations,2);assert.equal(page.listenerCount('response'),0);
 }finally{await session.close();}
});
async function fixture(mode){const root=await fs.mkdtemp(path.join(os.tmpdir(),'access-workbench-')),sessions=[];let calls=0;
 const make=()=>createSessionBrowserWorkflow({root,experimentLabel:'合成测试，不是平台验收',openSession:async()=>{const s=sdk(sessions.length+1);sessions.push(s);return s.session;},
  search:async({need})=>({sourceKind:'synthetic_identity_only',need,navigations:0,state:'completed',result:{authors:ids.map((creatorId,i)=>({creatorId,name:'合成'+i,accountType:{excluded:false}}))}}),
  collect:async({targets:[t],out,policy,browserSession})=>{calls++;const lease=await browserSession.borrow(),gate=mode==='gate'&&calls===1,loss=mode==='loss'&&calls===2;
   if(gate)sessions.at(-1).page.setText('扫码登录 验证码登录 请输入手机号');if(loss)await sessions.at(-1).context.close();
   const at=new Date().toISOString(),c={version:'creator-goal-capture.1',sourceKind:'synthetic',policy,state:gate||loss?'partial':'completed',stopReason:gate?'login_prompt':loss?'browser_session_lost_no_automatic_restart':null,navigations:1,startedAt:at,updatedAt:at,finishedAt:at,
    rows:gate?[]:[{creatorId:t.creatorId,name:t.name,sourceUrl:'https://www.douyin.com/user/'+t.creatorId,basic:{identityBound:!loss,state:loss?'pending':'collected',followers:{value:'0',status:'exact_page_match'}},content:{state:'pending',works:[]},recent:{works:[],state:'partial',stopReason:'observed_profile_end_not_full_account_proof'},timeline:[],metricAudits:[],issues:[]}],browserSession:{id:lease.sessionId,targetId:lease.targetId,contextId:lease.contextId,leaseId:lease.id}};
   await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'capture.json'),JSON.stringify(c));browserSession.release(lease);return c;}});
 return {root,sessions,make,service:await MediaService.openDiscoveryTrials({root,...make()})};}
test('real collector propagates page loss as a partial step, not a completed row or user cancellation',async()=>{const {session,page}=sdk(),out=await fs.mkdtemp(path.join(os.tmpdir(),'lost-collector-'));page.goto=async()=>page.close();try{const c=await collectCreatorGoals({targets:[{creatorId:ids[0],name:'合成'}],out,browserSession:session});assert.equal(c.state,'partial');assert.equal(c.stopReason,'browser_session_lost_no_automatic_restart');assert.equal(session.record().activeLeaseId,null);assert.equal(session.record().borrowCount,session.record().releaseCount);assert.equal(page.listenerCount('request'),0);assert.equal(session.lostSignal.aborted,true);}finally{await session.close();}});
test('search borrower also records session loss and releases its listener/lease without silently restarting',async()=>{const {session,page}=sdk();page.goto=async()=>page.close();try{const source=await runDouyinSearchTrial({need,runId:'run_'+'a'.repeat(32),browserSession:session,save:async()=>{}});assert.equal(source.state,'needs_attention');assert.equal(source.stopReason,'browser_session_lost_no_automatic_restart');assert.equal(session.record().activeLeaseId,null);assert.equal(page.listenerCount('request'),0);assert.equal(page.listenerCount('response'),0);}finally{await session.close();}});
test('a login gate arriving DURING a UI click is rechecked; ordinary timeouts are not invented as login gates',async()=>{for(const lateGate of [true,false]){const {session,page}=sdk();const chain={filter(){return this;},first(){return this;},waitFor:async()=>{},count:async()=>1,fill:async()=>{},press:async()=>{},click:async()=>{if(lateGate)page.setText('扫码登录 验证码登录');throw Object.assign(Error('locator.click: Timeout 4000ms exceeded'),{name:'TimeoutError'});}};page.getByPlaceholder=()=>chain;page.getByText=()=>chain;page.title=async()=>'';page.locator=selector=>selector==='body'?{innerText:async()=>lateGate&&page.gated?'扫码登录':'普通公开页面'}:{...chain,evaluateAll:async()=>[]};let text='公开页面';page.setText=v=>{text=v;};const loc=page.locator;page.locator=selector=>selector==='body'?{innerText:async()=>text}:loc(selector);try{const source=await runDouyinSearchTrial({need,runId:'run_'+'b'.repeat(32),browserSession:session,save:async()=>{}});assert.equal(source.state,lateGate?'needs_attention':'failed');assert.equal(source.failureOperation.lateGateDetected,lateGate);if(lateGate){assert.equal(source.stopReason,'login_prompt');assert.equal(source.accessGateEvidence.code,'login_prompt');}assert.equal(session.record().activeLeaseId,null);}finally{await session.close();}}});
test('lost session blocks resume BEFORE creating a child; explicit reset creates a clearly NEW session',async()=>{const {service,sessions}=await fixture('loss');try{const a=await service.start(need);await service.active?.promise;const parent=await service.result(a.id);assert.equal(service.record(a.id).state,'needs_attention');assert.equal(parent.sessionWorkflow.pendingIds.length,1);assert.equal(parent.sessionWorkflow.recoveryUsed,0);
  await assert.rejects(()=>service.resume(a.id),/会话已失效/);assert.equal(service.list().length,1);await service.endSession();const b=await service.resume(a.id);await service.active?.promise;const child=await service.result(b.id);assert.equal(service.record(b.id).state,'completed');assert.equal(child.sessionWorkflow.sessionBoundary.mode,'new_session_explicit_continuation');assert.equal(child.sessionWorkflow.sessionBoundary.previousSessionLost,true);assert.notEqual(child.sessionWorkflow.currentSession.id,parent.sessionWorkflow.currentSession.id);assert.equal(sessions.length,2);
 }finally{await service.close();}});
test('gate persists across service restart and cannot be cleared by ending a still-blocked login operation',async()=>{const f=await fixture('gate');let s=f.service;try{const a=await s.start(need);await s.active?.promise;assert.equal(s.status().browserSession.accessGate.code,'login_prompt');await assert.rejects(()=>s.resume(a.id),/门禁尚未完成/);assert.equal(s.list().length,1);
  await s.openLogin();while(!s.status().loginReady)await pause();await s.closeLogin();await s.login?.promise;assert.equal(s.status().loginError,'login_prompt');assert.equal(s.status().browserSession.accessGate.code,'login_prompt');await s.close();s=await MediaService.openDiscoveryTrials({root:f.root,...f.make()});await assert.rejects(()=>s.start(need),/门禁尚未完成/);assert.equal(s.list().length,1);
  await s.openLogin();while(!s.status().loginReady)await pause();f.sessions.at(-1).page.setText('已返回可见公开页面，登录门禁没有显示，但账号身份没有核验');await s.closeLogin();await s.login?.promise;assert.equal(s.status().browserSession.accessGate,null);const record=JSON.parse(await fs.readFile(path.join(f.root,'access-gate.json')));assert.equal(record.authenticationVerified,false);const b=await s.resume(a.id);await s.active?.promise;assert.equal(s.record(b.id).state,'completed');
 }finally{await s.close();}});
test('closing the actual login page ends the login lease and clears loginOpen instead of waiting forever',async()=>{const {service,sessions}=await fixture('normal');try{await service.openLogin();while(!service.status().loginReady)await pause();await sessions[0].page.close();await service.login?.promise;assert.equal(service.status().loginOpen,false);assert.equal(service.status().loginError,'browser_session_lost_no_automatic_restart');assert.equal(service.status().browserSession.activeLeaseId,null);await assert.rejects(()=>service.start(need),/会话已失效/);assert.equal(service.list().length,0);await service.endSession();}finally{await service.close();}});
test('a saved failure-page gate is only a bound historical review, never proof of the current session gate',async()=>{const f=await fixture('normal');try{f.service.adapter=async({id,dir,need})=>{const {hash}=await import('../src/discovery/candidates.mjs');await fs.writeFile(path.join(dir,'discovery-source.json'),JSON.stringify({scope:{runId:id},needDigest:hash(need),failurePage:{visibleText:'扫码登录 验证码登录'},finishedAt:'2026-12-06T15:53:16Z'}));return {state:'failed',stopReason:'run_failed_check_diagnostics',sourceKind:'synthetic'};};const r=await f.service.start(need);await f.service.active?.promise;const d=await f.service.detail(r.id);assert.equal(d.record.state,'failed');assert.equal(d.failureReview.code,'login_prompt');assert.equal(d.failureReview.currentGateVerified,false);assert.equal(f.service.status().browserSession.accessGate,null);}finally{await f.service.close();}});
