import fs from 'node:fs/promises';
import path from 'node:path';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {createContinuousDiscoveryAdapter} from '../src/long-goals/discovery-adapter.mjs';
import {hash} from '../src/discovery/candidates.mjs';
import {parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--out-dir']);if(!o['--out-dir']||!path.isAbsolute(o['--out-dir']))throw Error('absolute out-dir required');const out=o['--out-dir'];await fs.mkdir(out,{recursive:false});
const file=path.join(out,'queue.sqlite'),store=new DurableGoalStore({file,sourceKind:'synthetic'}),session={profileDir:'process-profile',cwd:'test-only',sessionId:'process-chat'},worker={profileDir:session.profileDir,connector:'process-connector',workerId:'seed-worker'},children=[],checks=[];
const spawn=mode=>{const child=fork(new URL('./lib/continuous-process-probe.mjs',import.meta.url),[file,mode],{stdio:['ignore','ignore','pipe','ipc'],windowsHide:true}),messages=[];let stderr='';children.push(child);child.on('message',m=>messages.push(m));child.stderr.on('data',b=>stderr+=b);return {child,messages,error:()=>stderr};};
try{
 const goal=store.create(session,worker.connector,{keywords:['synthetic'],topics:[['synthetic']],desiredCount:2},'process-goal'),c=store.challenge(session,goal.id);store.confirm(session,c.id,'synthetic-native-consent');
 const discovery=createContinuousDiscoveryAdapter({store,discoverPage:async()=>({keyword:'synthetic',requestCursor:'0',nextCursor:null,hasMore:false,authors:[{creatorId:'MS4synthetic_a'},{creatorId:'MS4synthetic_b'}],sourceKind:'synthetic',observedAt:new Date().toISOString(),identityDigest:hash(['MS4synthetic_a','MS4synthetic_b'])}),collectAuthor:async()=>{throw Error('not_in_seed_phase');}});
 const lease=store.claim(worker);store.commit(lease,await discovery({lease,signal:new AbortController().signal,assertActive:()=>store.heartbeat(lease)}));
 const first=spawn('crash'),deadline=Date.now()+10000;while(!first.messages.some(m=>m.event==='author')){assert.ok(Date.now()<deadline,'child should reach author operation');await delay(20);}const before=first.messages.find(m=>m.event==='author');assert.equal(before.pid,first.child.pid);const killed=once(first.child,'exit');first.child.kill('SIGKILL');await killed;
 await delay(700);const second=spawn('resume');await once(second.child,'exit');assert.equal(second.child.exitCode,0,second.error());const after=second.messages.find(m=>m.event==='author');for(const k of ['creatorId','operationKey','childRunId','sourceDigest'])assert.equal(after[k],before[k]);assert.equal(store.inspect(session,goal.id).counts.matched,1);assert.equal(store.inspect(session,goal.id).discovery.pending,1);checks.push('actual process kill preserves queued author, operation identity, bound synthetic child and discovery source');
 const third=spawn('resume');await once(third.child,'exit');assert.equal(third.child.exitCode,0,third.error());const g=store.inspect(session,goal.id);assert.equal(g.state,'completed');assert.equal(g.counts.matched,2);assert.equal(g.discovery.pending,0);assert.equal(store.claim(worker),null);checks.push('remaining author drains once and goal completes without re-running discovery');
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({passed:true,sourceKind:'synthetic',platformCalls:0,modelCalls:0,checks,before,after,final:g,boundary:'real process crash and transactional queue; child identifier is a controlled receipt, not a platform task. Real collector successor contract separately unit-tested.'},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,out}));
}catch(e){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({message:e.message,checks},null,2));throw e;}finally{for(const p of children)if(p.exitCode===null&&p.signalCode===null){const exited=once(p,'exit');p.kill('SIGKILL');await exited;}store.close();}
