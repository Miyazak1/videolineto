// A second UI gesture is permitted only when no bound response is still pending.
export async function waitForPaginationProgress({read,before,signal,guard=()=>{},onSlow=async()=>{},onIdleGesture=async()=>{},softMs=15000,hardMs=45000,intervalMs=400,now=Date.now,elapsedNow=now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 const wallStarted=now(),started=elapsedNow();let snapshot,attempts=0,softObserved=false,idleGesture=false;
 while(elapsedNow()-started<=hardMs){guard();if(signal?.aborted)throw Error('cancelled');snapshot=await read();attempts++;guard();if(signal?.aborted)throw Error('cancelled');
  if(elapsedNow()-started>hardMs)break;
  if(snapshot.access&&snapshot.access!=='no_explicit_access_prompt')throw Error(snapshot.access);
  if(snapshot.pages>before)return{state:'ready',startedAt:new Date(wallStarted).toISOString(),finishedAt:new Date(now()).toISOString(),elapsedMs:elapsedNow()-started,attempts,softObserved,idleGesture,snapshot};
  if(!softObserved&&elapsedNow()-started>=softMs){softObserved=true;await onSlow(snapshot);}
  if(softObserved&&!idleGesture&&snapshot.pending===0){idleGesture=true;await onIdleGesture(snapshot);}
  if(elapsedNow()-started>=hardMs)break;await sleep(Math.min(intervalMs,hardMs-(elapsedNow()-started)));
 }
 return{state:'loading_timeout',startedAt:new Date(wallStarted).toISOString(),finishedAt:new Date(now()).toISOString(),elapsedMs:elapsedNow()-started,attempts,softObserved,idleGesture,snapshot};
}
