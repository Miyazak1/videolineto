// Soft deadline is an observation, not cancellation. Every read has a hard fence.
export async function readBoundedResponse({read,signal,softMs=6000,hardMs=45000,onSlow=()=>{},onFence=()=>{},now=Date.now}){
 if(typeof read!=='function'||!Number.isFinite(softMs)||!Number.isFinite(hardMs)||softMs<1||hardMs<=softMs||hardMs>60000)throw Error('invalid response read budget');
 const started=now();let soft,hard,abort,settled=false,slow=false;
 try{return await new Promise((resolve,reject)=>{
  const finish=(error,value)=>{if(settled)return;settled=true;error?reject(error):resolve({value,slow,elapsedMs:now()-started});};
  abort=()=>{onFence('cancelled');finish(Error('cancelled'));};
  if(signal?.aborted){abort();return;}signal?.addEventListener('abort',abort,{once:true});
  soft=setTimeout(()=>{if(!settled){slow=true;onSlow({elapsedMs:now()-started});}},softMs);
  hard=setTimeout(()=>{if(!settled){onFence('hard_deadline');finish(Error('response_body_hard_timeout'));}},hardMs);
  Promise.resolve().then(read).then(value=>finish(null,value),error=>finish(error));
 });}finally{clearTimeout(soft);clearTimeout(hard);signal?.removeEventListener('abort',abort);}
}
