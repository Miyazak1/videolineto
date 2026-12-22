import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableWorkerSupervisor} from '../src/long-goals/supervisor.mjs';
import {loadIsolation,parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--out-dir']),m=loadIsolation(o['--isolation-manifest']);if(!path.isAbsolute(o['--out-dir']??''))throw Error('absolute out-dir required');const out=o['--out-dir'];await fs.mkdir(out,{recursive:false});
const wc=JSON.parse(await fs.readFile(path.join(m.runRoot,'worker-config.json'),'utf8')),file=path.join(out,'queue.sqlite'),adapter=path.join(out,'synthetic-adapter.mjs'),receipt=path.join(out,'adapter-receipt.json');
await fs.writeFile(adapter,`import fs from'node:fs/promises';export async function createAdapter(){await fs.writeFile(${JSON.stringify(receipt)},JSON.stringify({pid:process.pid,hasDeepSeekKey:Boolean(process.env.DEEPSEEK_API_KEY),modelDisabled:process.env.MEDIA_MODEL_DISABLED}));return{execute:async()=>({observations:[{creatorId:'synthetic-author',ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}}],sourceKind:'synthetic',disposition:'continue',reason:'synthetic_test',checkpoint:{saved:true},nextCursor:{}}),close:async()=>{}};}`);
let store=new DurableGoalStore({file,sourceKind:'synthetic'});const session={profileDir:path.join(out,'profile'),cwd:out,sessionId:'synthetic-chat'},connector='synthetic-supervised',g=store.create(session,connector,{keywords:['synthetic'],topics:[['synthetic']],desiredCount:1},'one'),c=store.challenge(session,g.id);store.confirm(session,c.id,'synthetic-not-human-consent');
const supervisor=new DurableWorkerSupervisor({store,database:file,profileDir:session.profileDir,connector,config:{...wc,adapterModule:adapter,logRoot:path.join(out,'logs')}}),checks=[];
async function until(fn,timeout=20000){const until=Date.now()+timeout;while(!fn()){assert.ok(Date.now()<until,'supervised worker timeout');await delay(100);}}
try{
 assert.equal((await supervisor.wake()).requested,true);assert.equal((await supervisor.wake()).requested,false);store.close();store=new DurableGoalStore({file,sourceKind:'synthetic'});
 await until(()=>store.inspect(session,g.id).state==='completed');const observed=JSON.parse(await fs.readFile(receipt,'utf8'));assert.equal(observed.hasDeepSeekKey,false);assert.equal(observed.modelDisabled,'1');assert.equal(store.inspect(session,g.id).counts.matched,1);checks.push('real detached child processes a goal after launching controller database connection closes');checks.push('duplicate wake does not spawn another active worker; model credential absent');
 const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(file,{readOnly:true}),slot=db.prepare('SELECT * FROM worker_slots WHERE profile=? AND connector=?').get(session.profileDir,connector);db.close();const control=path.join(out,'logs',slot.nonce+'.control.json');await fs.writeFile(control,JSON.stringify({nonce:slot.nonce,action:'stop'}));await until(()=>store.inspect(session,g.id).worker.state==='stopped');checks.push('nonce-bound operator control gracefully stops only the owned isolated worker');
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({passed:true,checks,sourceKind:'synthetic',platformCalls:0,modelCalls:0,receipt:observed},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,out}));
}catch(e){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({message:e.message,checks},null,2));throw e;}finally{store.close();}
