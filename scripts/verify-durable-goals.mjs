import fs from 'node:fs/promises';
import path from 'node:path';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {parseOptions} from './lib/isolation.mjs';
const options=parseOptions(process.argv.slice(2),['--out-dir','--bulk-pages']);if(!options['--out-dir']||!path.isAbsolute(options['--out-dir']))throw Error('absolute --out-dir required');
const bulkPages=Number(options['--bulk-pages']??1000);assert.ok(Number.isSafeInteger(bulkPages)&&bulkPages>=1&&bulkPages<=1000);
const root=options['--out-dir'];await fs.mkdir(root,{recursive:true});
// Retain every failed/successful attempt under its own root. Never reopen a
// previous evidence database as if it were a fresh acceptance run.
const file=path.join(root,'goals.sqlite');await fs.writeFile(path.join(root,'acceptance-start.json'),JSON.stringify({startedAt:new Date().toISOString(),sourceKind:'synthetic',platformCalls:0,modelCalls:0,node:process.version}),{flag:'wx'});
const session={profileDir:'probe-profile',cwd:'probe-workspace',sessionId:'probe-chat'},checks=[];let store,children=[];
function approve(s,requestId,desiredCount){const g=s.create(session,'probe-connector',{keywords:['synthetic'],topics:[['synthetic']],desiredCount,minSamples:5},requestId),c=s.challenge(session,g.id);return s.confirm(session,c.id,'receipt-'+requestId);}
function spawn(mode){const child=fork(new URL('./lib/durable-goal-process-probe.mjs',import.meta.url),[file,mode],{stdio:['ignore','pipe','pipe','ipc'],windowsHide:true});children.push(child);const events=[];let errors='';child.on('message',m=>events.push(m));child.stderr.on('data',b=>errors+=b);return {child,events,errors:()=>errors};}
async function until(predicate,timeout=10000){const deadline=Date.now()+timeout;while(!predicate()){if(Date.now()>deadline)throw Error('probe_timeout');await delay(20);}}
try{
 store=new DurableGoalStore({file,sourceKind:'synthetic'});const goal=approve(store,'crash-recovery',3);
 const seed=store.claim({profileDir:session.profileDir,connector:'probe-connector',workerId:'checkpoint-seed'});store.commit(seed,{observations:[{creatorId:'before-crash',ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}}],sourceKind:'synthetic',disposition:'continue',reason:'checkpoint_seed',checkpoint:{page:1},nextCursor:{page:2}});
 const first=spawn('crash');await until(()=>first.events.some(e=>e.event==='claimed'));
 const claimed=first.events.find(e=>e.event==='claimed');assert.equal(claimed.pid,first.child.pid);const exited=once(first.child,'exit');first.child.kill('SIGKILL');await exited;
 const before=store.inspect(session,goal.id);assert.equal(before.counts.matched,1);await delay(700);const restart=spawn('resume');await once(restart.child,'exit');assert.equal(restart.child.exitCode,0,restart.errors());
 const resumed=restart.events.find(e=>e.event==='claimed');assert.equal(resumed.stepId,claimed.stepId);assert.equal(resumed.generation,claimed.generation+1);assert.equal(resumed.goalId,goal.id);assert.deepEqual(resumed.checkpoint,{page:1});assert.deepEqual(resumed.cursor,{page:2});assert.equal(store.inspect(session,goal.id).counts.matched,2);
 checks.push({name:'actual_process_kill_and_restart',passed:true,firstPid:claimed.pid,restartPid:resumed.pid,stepId:claimed.stepId,generations:[claimed.generation,resumed.generation],checkpoint:resumed.checkpoint,cursor:resumed.cursor,automaticResumeByNewWorker:true});
 const r=store.inspect(session,goal.id);store.control(session,goal.id,{action:'cancel',commandId:'cleanup-own-goal',expectedRevision:r.revision});
 const bulk=approve(store,'bulk-'+bulkPages*10,bulkPages*10),start=performance.now(),worker={profileDir:session.profileDir,connector:'probe-connector',workerId:'bulk-probe'};
 for(let page=0;page<bulkPages;page++){
  const lease=store.claim(worker);assert.equal(lease.goalId,bulk.id);
  const rows=Array.from({length:10},(_,i)=>({creatorId:'creator-'+String(page*10+i).padStart(5,'0'),ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}}));
  const value={observations:rows,sourceKind:'synthetic',disposition:'continue',reason:'synthetic_page',checkpoint:{page:page+1},nextCursor:{page:page+1}};
  const committed=store.commit(lease,value);assert.equal(committed.accepted,true);assert.equal(store.commit(lease,value).replayed,true);
 }
 const finish=store.inspect(session,bulk.id);assert.equal(finish.counts.matched,bulkPages*10);assert.equal(finish.counts.scanned,bulkPages*10);assert.equal(finish.state,'completed');assert.equal(store.claim(worker),null);
 let count=0,after=null,pages=0;do{const p=store.results(session,bulk.id,{limit:50,after});assert.ok(p.rows.length<=50);count+=p.rows.length;after=p.nextAfter;pages++;}while(after);
 assert.equal(count,bulkPages*10);assert.equal(pages,Math.ceil(bulkPages*10/50));checks.push({name:`${bulkPages*10}_candidates_${bulkPages}_checkpoints_and_idempotent_replays`,passed:true,elapsedMs:performance.now()-start,counts:finish.counts,pages,maxResultPage:50});
 store.close();store=new DurableGoalStore({file,sourceKind:'synthetic'});assert.equal(store.inspect(session,bulk.id).counts.matched,bulkPages*10);assert.equal(store.claim(worker),null);checks.push({name:'reopen_completed_goal_never_dispatches',passed:true});
 await fs.writeFile(path.join(root,'acceptance.json'),JSON.stringify({passed:true,sourceKind:'synthetic',platformCalls:0,modelCalls:0,checks,scope:'new isolated database; no existing browser/data/plugin used',finishedAt:new Date().toISOString()},null,2));console.log(JSON.stringify({passed:true,checks,outDir:root}));
}catch(e){await fs.writeFile(path.join(root,'failure.json'),JSON.stringify({message:e.message,stack:e.stack,checks},null,2));throw e;}finally{for(const child of children)if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGKILL');await exited;}store?.close();}
