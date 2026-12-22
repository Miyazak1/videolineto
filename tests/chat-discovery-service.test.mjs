import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DiscoveryRunService} from '../src/application/discovery-run-service.mjs';
import {ChatDiscoveryService} from '../src/application/chat-discovery-service.mjs';

const input={requestId:'chat-request-1',keywords:['本科留学'],topics:[['留学']],maxAuthors:1,maxMinutes:1};
test('terminal no-result exposes only bound gateway diagnostics and never invents candidates',async()=>{
 const f=await fixture();try{
  const a=await f.service.execute(f.agent,'start',input);await f.service.execute(f.agent,'stop',{taskId:a.taskId});await f.runner.active?.promise;
  const record=f.runner.record(a.taskId);record.resultDigest=null;
  const source={scope:{runId:a.taskId},needDigest:record.needDigest,lastNavigation:{httpStatus:200},failurePage:{title:'502 Bad Gateway',visibleText:'never export arbitrary page text'},finishedAt:record.finishedAt};
  const file=path.join(f.runner.dir(a.taskId),'discovery-source.json');await fs.writeFile(file,JSON.stringify(source));
  const r=await f.service.execute(f.agent,'results',{taskId:a.taskId});assert.equal(r.available,false);assert.equal(r.total,0);assert.equal(r.failureEvidence.code,'upstream_bad_gateway');assert.equal(r.failureEvidence.httpStatus,200);assert.equal(JSON.stringify(r).includes('never export'),false);
  source.scope.runId='foreign';await fs.writeFile(file,JSON.stringify(source));assert.equal((await f.service.execute(f.agent,'progress',{taskId:a.taskId})).failureEvidence,null);
 }finally{await f.runner.close();}
});
test('result projection preserves missing values and source while removing invisible plays and raw bio',async()=>{
 const f=await fixture();try{
  const a=await f.service.execute(f.agent,'start',input);await f.service.execute(f.agent,'stop',{taskId:a.taskId});await f.runner.active?.promise;
  f.runner.result=async()=>({rows:[{name:'合成样例',profileUrl:'https://www.douyin.com/user/test',profile:{bio:'do not export'},basicData:{followers:{value:null,status:'missing'}},statistics:{sampleCount:2,windowDays:180,metrics:{likes:{validCount:1,missingCount:1,median:10},plays:{validCount:2,median:500}},works:[{sourceUrl:'https://www.douyin.com/note/1',metrics:{likes:{value:null,status:'missing'},plays:{value:500}}}]}}]});
  const r=await f.service.execute(f.agent,'results',{taskId:a.taskId}),c=r.candidates[0];
  assert.equal(c.followers.value,null);assert.equal(c.statistics.sampleCount,2);assert.equal(c.statistics.metrics.likes.missingCount,1);
  assert.equal(c.statistics.samples[0].sourceUrl,'https://www.douyin.com/note/1');assert.equal(c.statistics.samples[0].metrics.likes.value,null);
  assert.equal(JSON.stringify(r).includes('plays'),false);assert.equal(JSON.stringify(r).includes('do not export'),false);
  f.grants[0].expiresAt='2000-01-01T00:00:00Z';await fs.writeFile(f.grantRef,JSON.stringify({version:1,grants:f.grants}));
  await assert.rejects(()=>f.service.execute(f.agent,'progress',{taskId:a.taskId}),/授权/);
 }finally{await f.runner.close();}
});
async function fixture(){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'chat-search-')),grantRef=path.join(root,'grants.json');
 const agent={},other={},sessions=new Map([[agent,{sessionId:'s1',profileDir:'profile',cwd:'cwd'}],[other,{sessionId:'s2',profileDir:'profile',cwd:'cwd'}]]);
 const grants=[...sessions.values()].map(s=>({...s,subject:'operator',actions:['start','progress','results','stop'],expiresAt:new Date(Date.now()+3600000).toISOString()}));
 await fs.writeFile(grantRef,JSON.stringify({version:1,grants}));let calls=0;
 const options={root:path.join(root,'runs-root'),supportedSampleTargets:[20,40,80],adapter:async({signal})=>{calls++;await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));return {state:'stopped',sourceKind:'synthetic',report:{rows:[],candidateCount:0}};}};
 const runner=await DiscoveryRunService.open(options),service=new ChatDiscoveryService({runner,grantRef,resolveSession:a=>sessions.get(a)});
 return {root,grantRef,agent,other,grants,options,runner,service,calls:()=>calls};
}
test('concurrent retries return one durable task; changed request and foreign chat are denied',async()=>{
 const f=await fixture();try{
  const [a,b]=await Promise.all([f.service.execute(f.agent,'start',input),f.service.execute(f.agent,'start',input)]);
  assert.equal(a.taskId,b.taskId);assert.equal(f.calls(),1);
  await assert.rejects(()=>f.service.execute(f.agent,'start',{...input,keywords:['摄影']}),/改变/);
  for(const action of ['progress','results','stop'])await assert.rejects(()=>f.service.execute(f.other,action,{taskId:a.taskId}),/授权/);
  await assert.rejects(()=>f.service.execute({},'start',input),/授权/);
  await assert.rejects(()=>f.service.execute(f.agent,'progress',{taskId:a.taskId,subject:'operator'}),/fields/);
  const stopped=await f.service.execute(f.agent,'stop',{taskId:a.taskId});assert.equal(stopped.cancelRequested,true);
  await f.runner.active?.promise;assert.equal(f.runner.record(a.taskId).state,'stopped');
 }finally{await f.runner.close();}
});
test('restart keeps request binding and results without recollecting; revocation takes effect immediately',async()=>{
 const f=await fixture();let reopened;try{
  const a=await f.service.execute(f.agent,'start',input);await f.service.execute(f.agent,'stop',{taskId:a.taskId});await f.runner.active?.promise;await f.runner.close();
  reopened=await DiscoveryRunService.open(f.options);
  const service=new ChatDiscoveryService({runner:reopened,grantRef:f.grantRef,resolveSession:x=>x===f.agent?{sessionId:'s1',profileDir:'profile',cwd:'cwd'}:null});
  assert.equal((await service.execute(f.agent,'start',input)).taskId,a.taskId);assert.equal(f.calls(),1);
  assert.equal((await service.execute(f.agent,'results',{taskId:a.taskId})).sourceKind,'synthetic');
  await fs.writeFile(f.grantRef,JSON.stringify({version:1,grants:[]}));
  await assert.rejects(()=>service.execute(f.agent,'stop',{taskId:a.taskId}),/授权/);
 }finally{await reopened?.close();if(!reopened)await f.runner.close();}
});
