import {approveSynthetic} from './helpers/owner-approve.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableWorkerSupervisor} from '../src/long-goals/supervisor.mjs';
import {DurableGoalChatService} from '../src/long-goals/chat-service.mjs';
const session={profileDir:'profile-test',cwd:'workspace-test',sessionId:'chat-test'};
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'worker-supervisor-')),database=path.join(root,'goals.sqlite');let now=Date.now();const store=new DurableGoalStore({file:database,sourceKind:'synthetic',clock:()=>now});t.after(()=>store.close());const config={nodePath:process.execPath,workerScript:path.resolve('scripts/run-durable-goal-worker.mjs'),adapterModule:path.resolve('scripts/lib/durable-browser-adapter.mjs'),adapterConfig:path.join(root,'adapter.json'),logRoot:path.join(root,'logs')};await fs.writeFile(config.adapterConfig,'{}');return {root,database,store,config,advance:ms=>now+=ms};}
test('supervisor starts one hidden detached worker with explicit paths and no inherited model credentials',async t=>{
 const f=await fixture(t);let calls=[];const spawnProcess=(exe,args,options)=>{calls.push({exe,args,options});const child=new EventEmitter();child.unref=()=>{};queueMicrotask(()=>child.emit('spawn'));return child;};const s=new DurableWorkerSupervisor({...f,profileDir:session.profileDir,connector:'test-connector',spawnProcess});
 assert.equal((await s.wake()).requested,true);assert.equal((await s.wake()).requested,false);assert.equal(calls.length,1);assert.equal(calls[0].options.windowsHide,true);assert.equal(calls[0].options.detached,true);assert.equal(calls[0].options.env.DEEPSEEK_API_KEY,undefined);assert.equal(calls[0].options.env.MEDIA_MODEL_DISABLED,'1');assert.equal(calls[0].args.includes('--control-ref'),true);
 const nonce=calls[0].args[calls[0].args.indexOf('--launch-nonce')+1];f.store.workerPresence({profileDir:session.profileDir,connector:'test-connector',nonce,state:'running'});assert.equal((await s.wake()).requested,false);
 f.advance(16000);assert.equal((await s.wake()).requested,true);assert.throws(()=>f.store.workerPresence({profileDir:session.profileDir,connector:'test-connector',nonce,state:'running'}),/goal_worker_presence_stale/);
});
test('native consent is required before wake; pause does not start work and resume wakes existing goal',async t=>{
 const f=await fixture(t);let wakes=0,approve=false;const service=new DurableGoalChatService({store:f.store,connector:'test-connector',resolveSession:()=>session,onRunnable:async()=>{wakes++;},ask:async q=>({answers:[{id:q.questions[0].id,selected:[q.questions[0].options[approve?0:1].label]}]})}),execution={signal:new AbortController().signal,callId:'test-native'},input={requestId:'one',criteria:{keywords:['留学'],topics:[['留学']],desiredCount:2}};
 const draft=await service.start({},input,execution);assert.equal(draft.authorization,'pending');assert.equal(wakes,0);let g=await approveSynthetic(service,session,draft);assert.equal(wakes,1);g=await service.execute({},'pause',{goalId:g.id,commandId:'pause',expectedRevision:g.revision});assert.equal(wakes,1);g=await service.execute({},'resume',{goalId:g.id,commandId:'resume',expectedRevision:g.revision});assert.equal(wakes,2);assert.equal(g.id,f.store.list(session)[0].id);
});
test('worker liveness never discloses another goal identifier to the current chat',async t=>{
 const f=await fixture(t),g=f.store.create(session,'test-connector',{keywords:['留学'],topics:[['留学']],desiredCount:1},'one');const nonce='worker-one';f.store.reserveWorker({profileDir:session.profileDir,connector:'test-connector',nonce});f.store.workerPresence({profileDir:session.profileDir,connector:'test-connector',nonce,state:'running',activeGoalId:g.id});const view=f.store.inspect(session,g.id);assert.equal(view.worker.online,true);assert.equal(view.worker.executingThisGoal,true);assert.equal(Object.hasOwn(view.worker,'activeGoalId'),false);
});
