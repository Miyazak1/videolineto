import fs from 'node:fs/promises';
import path from 'node:path';
import {requireValue} from './contract.mjs';
export class DurableManualClient{
 constructor({store,ref,fetcher=fetch,reviewReader=null}){requireValue(path.isAbsolute(ref??''));Object.assign(this,{store,ref,fetcher,reviewReader});}
 async execute(session,goalId,command,input={}){
  requireValue(['status','open','native-open','frame','input','continue','cancel','review-start','review-state','review-results','review-stop'].includes(command),'invalid_manual_request');if(this.reviewReader&&['review-state','review-results'].includes(command)){const saved=await this.reviewReader(session,goalId,command,input);if(saved)return saved;}const worker=this.store.manualWorker(session,goalId);
  let source;try{const raw=await fs.readFile(this.ref,'utf8');requireValue(raw.length<=4096);source=JSON.parse(raw);}catch{if(command==='status')return null;throw Object.assign(Error('goal_manual_bridge_unavailable'),{code:'goal_manual_bridge_unavailable'});}
  const url=new URL(source.origin);requireValue(source.version===1&&url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.pathname==='/'&&!url.username&&!url.password&&source.workerNonce===worker.nonce&&/^[a-f0-9]{64}$/.test(source.bearer),'goal_manual_bridge_stale');
  const response=await this.fetcher(url.origin+'/rpc',{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+source.bearer},body:JSON.stringify({goalId,command,...input}),signal:AbortSignal.timeout(command==='frame'?7000:10000)});
  // Recheck after network wait. A revoked goal or replaced worker may not
  // deliver an old screenshot or acknowledge stale manual input as current.
  requireValue(this.store.manualWorker(session,goalId).nonce===worker.nonce,'goal_manual_bridge_stale');
  if(command==='frame'&&response.ok){const bytes=Buffer.from(await response.arrayBuffer());requireValue(this.store.manualWorker(session,goalId).nonce===worker.nonce,'goal_manual_bridge_stale');return bytes;}const result=await response.json();requireValue(this.store.manualWorker(session,goalId).nonce===worker.nonce,'goal_manual_bridge_stale');if(!response.ok||!result.ok)throw Object.assign(Error(result.error?.code??'manual_operation_unavailable'),{code:result.error?.code??'manual_operation_unavailable'});return result.value;
 }
}
