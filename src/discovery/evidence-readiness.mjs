// Read-only readiness polling: a response alone is not evidence that a field's
// page rendering has finished. Never turn a loading timeout into a zero/missing value.
export async function waitForEvidence({read,ready,key=JSON.stringify,timeoutMs=30000,intervalMs=400,stableSamples=3,signal,guard=()=>{},now=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}){
 const started=now();let previous=null,stable=0,attempts=0,snapshot=null;
 while(now()-started<=timeoutMs){guard();if(signal?.aborted)throw Error('cancelled');attempts++;
  try{snapshot=await read();}catch(error){if(error.name!=='TimeoutError'&&!/Timeout \d+ms exceeded|Execution context was destroyed|Cannot find context/.test(error.message))throw error;snapshot={readPending:true};}
  guard();if(signal?.aborted)throw Error('cancelled');
  if(now()-started>timeoutMs)break;
  if(snapshot?.access&&snapshot.access!=='no_explicit_access_prompt')throw Error(snapshot.access);
  if(ready(snapshot)){const current=key(snapshot);stable=current===previous?stable+1:1;previous=current;if(stable>=stableSamples)return{state:'ready',attempts,elapsedMs:now()-started,snapshot};}else{stable=0;previous=null;}
  if(now()-started>=timeoutMs)break;await sleep(Math.min(intervalMs,timeoutMs-(now()-started)));
 }
 return{state:'loading_timeout',attempts,elapsedMs:now()-started,snapshot};
}
