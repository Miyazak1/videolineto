import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs/promises';import os from'node:os';import path from'node:path';
import{MediaService}from'../src/service.mjs';import{hash as hashForTest}from'../src/discovery/candidates.mjs';
const need={keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],excludedTerms:[]},maxAuthors:1,maxWorks:2,maxMinutes:1,maxNavigations:5};
const result={version:'unified-candidate-results.1',rows:[{candidateId:'candidate1'}],candidateCount:1,evidenceDigest:'evidence',sourceRunDigest:'source',businessWrites:0,shortlistConfirmed:false};
async function root(){return fs.mkdtemp(path.join(os.tmpdir(),'discovery-run-service-'));}
const adapter=async()=>({state:'completed',stopReason:'workflow_finished',sourceKind:'synthetic',report:result});

test('diagnostics reject a foreign batch or changed raw capture and reopening does not collect',async()=>{const dir=await root();let calls=0;let s=await MediaService.openDiscoveryTrials({root:dir,adapter:async({id,dir:runDir})=>{calls++;const capture={version:'creator-goal-capture.1',rows:[]},digest=hashForTest(capture);await fs.mkdir(path.join(runDir,'goals'));await fs.writeFile(path.join(runDir,'goals/capture.json'),JSON.stringify(capture));return{state:'completed',sourceKind:'synthetic',report:{...result,goalCaptureDigest:digest,collectionDiagnostics:{version:'collection-diagnostics.1',runId:id,captureDigest:digest,rows:[]}}};}});const a=await s.start(need);await s.active.promise;assert.equal((await s.result(a.id)).collectionDiagnostics.runId,a.id);await s.close();s=await MediaService.openDiscoveryTrials({root:dir,adapter:async()=>{throw Error('must not collect');}});try{assert.equal((await s.result(a.id)).collectionDiagnostics.runId,a.id);assert.equal(calls,1);await fs.writeFile(path.join(s.dir(a.id),'goals/capture.json'),'{}');await assert.rejects(()=>s.result(a.id),/采集诊断与本轮来源不一致/);}finally{await s.close();}});
test('new goal results cannot expose a mismatched frozen source receipt',async()=>{const s=await MediaService.openDiscoveryTrials({root:await root(),adapter:async({id,dir})=>{const source={scope:{runId:id},snapshot:'synthetic'},report={...result,scope:{runId:id},collectionPolicy:{version:'test'},discoverySeeds:'fresh_user_search',sourceRunDigest:hashForTest(source)};await fs.writeFile(path.join(dir,'source.json'),JSON.stringify(source));return{state:'completed',sourceKind:'synthetic',report};}});try{const run=await s.start(need);await s.active?.promise;assert.equal((await s.result(run.id)).scope.runId,run.id);await fs.writeFile(path.join(s.dir(run.id),'source.json'),'{}');await assert.rejects(()=>s.result(run.id),/来源回执/);}finally{await s.close();}});
test('MediaService owns distinct immutable demand batches and survives reopening without rerunning',async()=>{
 const dir=await root();let calls=0;let s=await MediaService.openDiscoveryTrials({root:dir,adapter:async a=>{calls++;return adapter(a);}});
 const a=await s.start(need);await s.active.promise;const b=await s.start({...need,keywords:['摄影']});await s.active.promise;assert.notEqual(a.id,b.id);assert.deepEqual(s.record(a.id).need.keywords,['留学']);assert.equal(s.list().length,2);await s.close();
 s=await MediaService.openDiscoveryTrials({root:dir,adapter:async()=>{throw Error('must_not_run');}});assert.equal(s.list().length,2);assert.equal(calls,2);assert.equal(s.record(a.id).state,'completed');await s.close();
});
test('feedback binds frozen candidate and result, is idempotent and cannot confirm a shortlist',async()=>{
 const s=await MediaService.openDiscoveryTrials({root:await root(),adapter});const r=await s.start(need);await s.active.promise;const digest=s.record(r.id).resultDigest;
 const input={candidateId:'candidate1',label:'insufficient',note:'合成测试，不是人工意见',requestId:'req1',resultDigest:digest};const e=await s.feedback(r.id,input);assert.equal(e.shortlistConfirmed,false);assert.equal(e.independentLabelVerified,false);assert.equal((await s.feedback(r.id,input)).id,e.id);
 await assert.rejects(()=>s.feedback(r.id,{...input,note:'changed'}),/不同/);await assert.rejects(()=>s.feedback(r.id,{...input,requestId:'req2',resultDigest:'old'}),/版本/);await assert.rejects(()=>s.feedback(r.id,{...input,requestId:'req3',candidateId:'foreign'}),/不属于/);
 assert.equal((await s.detail(r.id)).feedback.length,1);assert.deepEqual(await s.result(r.id),result);await s.close();
});
test('login interruption preserves partial result and never automatically retries',async()=>{
 let calls=0;const s=await MediaService.openDiscoveryTrials({root:await root(),adapter:async()=>{calls++;return{state:'needs_attention',stopReason:'login_prompt',sourceKind:'synthetic',report:result};}});
 const r=await s.start(need);await s.active.promise;assert.equal(s.record(r.id).state,'needs_attention');assert.ok(s.record(r.id).resultDigest);assert.equal(calls,1);
 await fs.writeFile(path.join(s.dir(r.id),'result.json'),JSON.stringify({...result,candidateCount:99}));await assert.rejects(()=>s.result(r.id),/摘要不一致/);await s.close();
});
test('single owner lock, active batch cancellation and login exclusion prevent concurrent profile use',async()=>{
 const dir=await root();const waiting=async({signal})=>{await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));return{state:'stopped',stopReason:'cancelled',sourceKind:'synthetic'};};
 const s=await MediaService.openDiscoveryTrials({root:dir,adapter:waiting,loginAdapter:waiting});await assert.rejects(()=>MediaService.openDiscoveryTrials({root:dir,adapter}),/已有服务/);
 const run=await s.start(need);await assert.rejects(()=>s.start(need),/已有/);await assert.rejects(()=>s.openLogin(),/先结束/);await s.stop(run.id);await s.active.promise;assert.equal(s.record(run.id).state,'stopped');
 await s.openLogin();await assert.rejects(()=>s.start(need),/已有/);await s.closeLogin();await s.login.promise;await s.close();
});
test('unclean running metadata becomes interrupted and never auto-resubmits',async()=>{
 const dir=await root();let s=await MediaService.openDiscoveryTrials({root:dir,adapter});const run=await s.start(need);await s.active.promise;await s.close();const file=path.join(dir,'runs',run.id,'status.json'),record=JSON.parse(await fs.readFile(file,'utf8'));record.state='running';record.phase='ownership';record.finishedAt=null;await fs.writeFile(file,JSON.stringify(record));
 let calls=0;s=await MediaService.openDiscoveryTrials({root:dir,adapter:async()=>{calls++;return adapter();}});assert.equal(s.record(run.id).state,'interrupted');assert.equal(calls,0);assert.ok(s.record(run.id).resultDigest);await s.close();
});
test('unknown labels, path-like IDs and mutable result updates are rejected',async()=>{
 const s=await MediaService.openDiscoveryTrials({root:await root(),adapter});assert.throws(()=>s.record('../other'),/找不到/);await assert.rejects(()=>s.start({...need,personalIpOnly:false}),/个人IP/);await s.close();
});
