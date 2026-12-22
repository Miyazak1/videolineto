import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableWorkerSupervisor} from '../src/long-goals/supervisor.mjs';
import {hash} from '../src/discovery/candidates.mjs';

// One incident, operator-only. No caller paths, new goals or consent generation.
const base='E:/CodexData/build/videoline/',run=base+'durable-chat-live-20261210-12',id='target_0f3f818baaa24d4d8186adb80ca0afa7';
const read=async p=>JSON.parse((await fs.readFile(p,'utf8')).replace(/^\uFEFF/,''));
const config=await read(run+'/chat-config.json'),worker=await read(config.durableWorkerConfig),adapter=await read(worker.adapterConfig),identity=await read(run+'/reports/lock-owner-20261211-01.json');
assert.equal(identity.Pid,25884);
const root=adapter.dataRoot,lockRef=path.join(root,'runner.lock');
assert.equal(path.resolve(root).toLowerCase(),(await fs.realpath(root)).toLowerCase());
assert.equal(root.toLowerCase(),path.resolve(base+'durable-chat-live-20261210-01/worker/data').toLowerCase());
const info=await fs.lstat(lockRef);assert(info.isFile()&&!info.isSymbolicLink());
const rawLock=await fs.readFile(lockRef,'utf8'),lock=JSON.parse(rawLock);
assert.equal(lock.pid,25884);assert.equal(lock.nonce,'df6ee143-2b2b-4e00-83cc-7b77d8ded64a');assert.equal(lock.startedAt,'2026-12-10T14:42:20.978Z');
assert(!identity.Exists||identity.Name==='conhost.exe'&&Date.parse(identity.CreatedAt)>Date.parse(lock.startedAt));
const store=new DurableGoalStore({file:config.durableGoalDatabase,sourceKind:'live_browser'});
try{
 const db=store; // Public API checks access; read-only SQL is used for incident fences.
 const {DatabaseSync}=await import('node:sqlite'),inspection=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
 let goals,slot;
 try{
  goals=inspection.prepare('SELECT id,state,authorization,revision,digest FROM goals').all();slot=inspection.prepare('SELECT * FROM worker_slots').get();
  const goal=goals.find(g=>g.id===id),consent=inspection.prepare('SELECT consumed,receipt FROM consents WHERE goal=? ORDER BY rowid DESC LIMIT 1').get(id);
  assert.equal(goal.state,'queued');assert.equal(goal.authorization,'approved');assert.equal(goal.revision,1);assert.equal(goal.digest,'6195318402775f13cf0f4e14b1e4472aeef81b39049fa60437cb577453eb6b4b');
  assert.equal(consent.consumed,1);assert.equal(typeof consent.receipt,'string');assert.equal(slot.state,'stopped');assert.equal(slot.active_goal,null);
  assert(goals.filter(g=>g.id!==id).every(g=>['paused','waiting'].includes(g.state)));
 }finally{inspection.close();}
 const archive=path.join(root,'runner.lock.stale-pid-reused-20261211-01');
 assert.equal(path.dirname(archive),path.dirname(lockRef));
 try{await fs.access(archive);assert.fail('archive already exists');}catch(e){if(e.code!=='ENOENT')throw e;}
 assert.equal(await fs.readFile(lockRef,'utf8'),rawLock);
 await fs.rename(lockRef,archive);
 const record={at:new Date().toISOString(),goalId:id,oldLock:lockRef,archive,lockDigest:hash(rawLock),identity,goalsBefore:goals,slotBefore:slot,reason:'Old Node PID reused by newer conhost; not a live collector',processStopped:false,oldGoalsResumed:false,oldDataDeleted:false};
 await fs.writeFile(run+'/reports/stale-runner-recovery-20261211-01.json',JSON.stringify(record,null,2),{flag:'wx'});
 const profileDir=path.join(base+'durable-chat-live-20261210-01','host-home/profiles/media-chat');
 const supervisor=new DurableWorkerSupervisor({store:db,database:config.durableGoalDatabase,profileDir,connector:config.durableGoalConnector,config:worker});
 const wake=await supervisor.wake();assert.equal(wake.requested,true);
 await fs.writeFile(run+'/reports/stale-runner-wake-20261211-01.json',JSON.stringify({at:new Date().toISOString(),goalId:id,wake,existingNativeApprovalReused:true,newGoalCreated:false},null,2),{flag:'wx'});
 console.log(JSON.stringify({archivedStaleLock:true,unrelatedProcessStopped:false,existingApprovedGoal:id,wake}));
}finally{store.close();}
