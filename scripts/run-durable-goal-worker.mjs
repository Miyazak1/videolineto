import path from 'node:path';
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {DurableGoalStore} from '../src/long-goals/sqlite-store.mjs';
import {DurableGoalWorker} from '../src/long-goals/worker.mjs';
import {parseOptions} from './lib/isolation.mjs';

// Developer/operator entry, never assembled from model supplied module paths.
// Explicit adapter references are trusted local code. No scheduler installation.
const options=parseOptions(process.argv.slice(2),['--database','--profile-dir','--connector','--worker-id','--adapter-module','--adapter-config','--source-kind','--launch-nonce','--control-ref']);
for(const key of ['--database','--profile-dir','--connector','--worker-id','--adapter-module'])if(!options[key])throw Error(key+' required');
for(const key of ['--database','--profile-dir','--adapter-module'])if(!path.isAbsolute(options[key]))throw Error('absolute '+key+' required');
const module=await import(pathToFileURL(options['--adapter-module']).href);if(typeof module.createAdapter!=='function')throw Error('explicit createAdapter export required');
const store=new DurableGoalStore({file:options['--database'],sourceKind:options['--source-kind']??'live_browser'}),controller=new AbortController();
const stop=()=>controller.abort('operator_shutdown');process.once('SIGINT',stop);process.once('SIGTERM',stop);
if(options['--control-ref']&&!path.isAbsolute(options['--control-ref']))throw Error('absolute worker control reference required');
let adapter,worker,controlPending=false;const presence=options['--launch-nonce']?state=>store.workerPresence({profileDir:options['--profile-dir'],connector:options['--connector'],nonce:options['--launch-nonce'],state,activeGoalId:worker?.active?.lease.goalId??null}):()=>{};
const heartbeat=setInterval(()=>{try{presence('running');}catch{controller.abort('worker_presence_fenced');}},2000);
const controlTimer=options['--control-ref']?setInterval(async()=>{if(controlPending)return;controlPending=true;try{const raw=await fs.readFile(options['--control-ref'],'utf8');if(raw.length<=4096){const c=JSON.parse(raw);if(c.nonce===options['--launch-nonce']&&c.action==='stop'&&Object.keys(c).length===2){controller.abort('operator_control_stop');await fs.writeFile(options['--control-ref']+'.ack.json',JSON.stringify({nonce:c.nonce,stopping:true,at:new Date().toISOString()}));}}}catch{}finally{controlPending=false;}},1000):null;
try{presence('running');adapter=await module.createAdapter({database:options['--database'],signal:controller.signal,configRef:options['--adapter-config'],workerNonce:options['--launch-nonce']});
 worker=new DurableGoalWorker({store,profileDir:options['--profile-dir'],connector:options['--connector'],workerId:options['--worker-id'],adapter:adapter.execute,isExternallyBusy:()=>Boolean(adapter.reviewBusy),manualWaitMs:adapter.manualWaitMs??0,...(adapter.stepTimeoutMs?{stepTimeoutMs:adapter.stepTimeoutMs}:{}),...(adapter.leaseMs?{leaseMs:adapter.leaseMs}:{})});
 await worker.run({signal:controller.signal});
}finally{clearInterval(heartbeat);clearInterval(controlTimer);worker?.stop();await adapter?.close?.();try{presence('stopped');}catch{}store.close();}
