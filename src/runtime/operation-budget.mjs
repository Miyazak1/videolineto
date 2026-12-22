// Monotonic, per-operation budgets. Manual waits share one finite allowance;
// returning from a gate never resets the remaining active collection time.
export function createOperationBudget({activeMs,manualMs=0,onExpire=()=>{},now=()=>performance.now(),schedule=setTimeout,unschedule=clearTimeout}){
 if(!Number.isFinite(activeMs)||activeMs<=0||!Number.isFinite(manualMs)||manualMs<0)throw Error('invalid_operation_budget');
 let activeLeft=activeMs,manualLeft=manualMs,mode='active',since=now(),timer,expired=null,disposed=false,rejectWait;
 const account=()=>{const at=now(),elapsed=Math.max(0,at-since);if(mode==='active')activeLeft=Math.max(0,activeLeft-elapsed);else manualLeft=Math.max(0,manualLeft-elapsed);since=at;};
 const error=()=>Object.assign(Error(expired),{code:expired});
 const expire=()=>{if(disposed||expired)return;account();expired=mode==='manual'?'manual_wait_time_limit':'time_limit';onExpire(expired);rejectWait?.(error());};
 const arm=()=>{unschedule(timer);if(!disposed&&!expired)timer=schedule(expire,Math.max(1,mode==='manual'?manualLeft:activeLeft));};
 const check=()=>{account();if(!expired&&(mode==='active'?activeLeft:manualLeft)<=0)expire();if(expired)throw error();if(disposed)throw Error('operation_budget_disposed');};
 arm();
 return {
  async manual(action){
   check();if(!manualMs)return action({timeoutMs:Math.max(1,Math.floor(activeLeft))});
   if(mode==='manual')throw Error('nested_manual_budget');
   if(manualLeft<=0){mode='manual';expire();throw error();}
   mode='manual';since=now();arm();
   const timeout=new Promise((_,reject)=>{rejectWait=reject;});
   try{return await Promise.race([Promise.resolve().then(()=>action({timeoutMs:Math.max(1,Math.floor(manualLeft))})),timeout]);}
   finally{account();rejectWait=null;if(!expired&&manualLeft<=0)expire();const failure=expired;mode='active';since=now();arm();if(failure)throw error();}
  },
  check,
  snapshot(){account();return{activeLimitMs:activeMs,manualLimitMs:manualMs,activeUsedMs:activeMs-activeLeft,manualUsedMs:manualMs-manualLeft,mode,expired};},
  dispose(){if(disposed)return;account();disposed=true;unschedule(timer);}
 };
}
