// Passive observation does not delay response readers or initiate requests.
export async function observeNaturalWindow({startedAt,durationMs,read,guard=()=>{},signal,onSample=async()=>{},intervalMs=1000,sampleMs=15000,now=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms))}){
 if(!Number.isFinite(startedAt)||!Number.isSafeInteger(durationMs)||durationMs<0||durationMs>90000)throw Error('invalid natural observation budget');
 const until=startedAt+durationMs,samples=[];let last=-Infinity;
 while(true){guard();if(signal?.aborted)throw Error('cancelled');const time=now(),snapshot=await read();if(snapshot.access&&snapshot.access!=='no_explicit_access_prompt')throw Error(snapshot.access);
  if(time-last>=sampleMs||time>=until){const sample={at:new Date(time).toISOString(),elapsedMs:time-startedAt,...snapshot};samples.push(sample);last=time;await onSample(sample);}
  if(time>=until)break;await sleep(Math.min(intervalMs,until-time));
 }
 return{kind:'passive_natural_page_observation',startedAt:new Date(startedAt).toISOString(),finishedAt:new Date(now()).toISOString(),minimumWindowMs:durationMs,elapsedMs:now()-startedAt,samples,responseDelayInjected:false,additionalRequestsInitiated:0};
}
