import {setTimeout as delay} from 'node:timers/promises';
import {requireValue} from './contract.mjs';
import {createOperationBudget} from '../runtime/operation-budget.mjs';

// The adapter must implement read-only bounded slices. It receives a fresh
// authorization/lease assertion for each new browser operation. No Chat agent.
export class DurableGoalWorker{
 constructor({store,profileDir,connector,workerId,adapter,leaseMs=30000,stepTimeoutMs=90000,manualWaitMs=0,createBudget=createOperationBudget,isExternallyBusy=()=>false}){
  requireValue(typeof adapter==='function'&&Number.isSafeInteger(stepTimeoutMs)&&stepTimeoutMs>=100&&stepTimeoutMs<=600000);
  requireValue(Number.isSafeInteger(manualWaitMs)&&manualWaitMs>=0&&manualWaitMs<=300000&&typeof createBudget==='function');
  Object.assign(this,{store,profileDir,connector,workerId,adapter,leaseMs,stepTimeoutMs,manualWaitMs,createBudget,isExternallyBusy});this.active=null;
 }
 async tick({signal}={}){
  requireValue(!this.active,'worker_already_active');if(signal?.aborted||this.isExternallyBusy())return null;
  const lease=this.store.claim(this);if(!lease)return null;
  const controller=new AbortController(),combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;this.active={lease,controller};
  const assertActive=()=>{combined.throwIfAborted();return this.store.heartbeat(lease,this.leaseMs);};
  const heartbeat=setInterval(()=>{try{assertActive();}catch(e){controller.abort(e);}},Math.max(25,Math.floor(this.leaseMs/3)));
  const timeout=this.createBudget({activeMs:this.stepTimeoutMs,manualMs:this.manualWaitMs,onExpire:code=>controller.abort(code==='manual_wait_time_limit'?'manual_wait_time_limit':'step_timeout')});
  const startedAt=new Date().toISOString();let abortListener;
  const aborted=new Promise(resolve=>{abortListener=()=>resolve({aborted:true});combined.addEventListener('abort',abortListener,{once:true});if(combined.aborted)abortListener();});
  const execution=Promise.resolve().then(()=>{assertActive();return this.adapter({lease,signal:combined,assertActive,withManualWait:action=>timeout.manual(action)});}).then(outcome=>({outcome}),error=>({error}));
  try{
   const result=await Promise.race([execution,aborted]);
   if(!result.aborted){try{timeout.check();}catch{result.aborted=true;}}
   if(result.aborted){
    const timed=['step_timeout','manual_wait_time_limit'].includes(controller.signal.reason);
    this.store.release(lease,{reason:controller.signal.reason==='manual_wait_time_limit'?'manual_wait_time_limit':timed?'step_timeout_requires_review':'worker_stopping',requeue:!timed});
    // A late adapter return is preserved through the same fenced commit path.
    execution.then(r=>{if(r.outcome){try{this.store.commit(lease,r.outcome);}catch{}}});
    return {goalId:lease.goalId,accepted:false,reason:'worker_interrupted'};
   }
   if(result.error){
    if(combined.aborted)return {goalId:lease.goalId,accepted:false,reason:'worker_interrupted'};
    const code=result.error.code??result.error.message,reason=/^(?:search_|video_search_|active_search_|author_|recent_|goal_discovery_|manual_takeover_|manual_wait_time_limit$|time_limit$|security_verification_required$|login_prompt$)[a-z0-9_]*$/.test(code??'')?code:'adapter_failed_requires_review';
    const outcome={observations:[],sourceKind:lease.criteria.sourceKind,disposition:'wait',reason,checkpoint:lease.checkpoint,nextCursor:lease.cursor};
    return this.store.commit(lease,outcome);
   }
   return this.store.commit(lease,result.outcome);
  }finally{
   clearInterval(heartbeat);const budget=timeout.snapshot();timeout.dispose();combined.removeEventListener('abort',abortListener);this.active=null;
   this.store.recordAttemptBudget(lease,{startedAt,finishedAt:new Date().toISOString(),budget});
  }
 }
 async run({signal,pollMs=1000}={}){requireValue(signal&&Number.isSafeInteger(pollMs)&&pollMs>=25);while(!signal.aborted){await this.tick({signal});await delay(pollMs,null,{signal}).catch(()=>{});}}
 stop(){this.active?.controller.abort('worker_stopping');}
}
