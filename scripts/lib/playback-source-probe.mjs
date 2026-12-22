import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {exactCounter} from '../../src/discovery/collection-goals.mjs';import {hash} from '../../src/discovery/candidates.mjs';
const endpoint='https://api.tikhub.io/api/v1/douyin/app/v3/fetch_multi_video_statistics';
export function parseProviderJson(text){return JSON.parse(text,(key,value,context)=>typeof value==='number'&&!Number.isSafeInteger(value)&&/^(aweme_id|item_id|play_count|digg_count|share_count|download_count)$/.test(key)&&/^\d+$/.test(context?.source??'')?context.source:value);}
export function parsePlaybackProbe(payload,workIds,knownWorks=[]){
 if(payload?.code!==200)throw Error('provider_response_not_success');
 const data=payload.data,list=Array.isArray(data)?data:Array.isArray(data?.statistics_list)?data.statistics_list:Array.isArray(data?.aweme_list)?data.aweme_list:null;
 if(!list)throw Error('provider_statistics_shape_not_verified');
 const seen=new Set(),rows=[];
 for(const item of list){const id=item.aweme_id??item.item_id;if(typeof id!=='string'||!workIds.includes(id)||seen.has(id))throw Error('foreign_or_duplicate_work');seen.add(id);
  const s=item.statistics??item,plays=exactCounter(s.play_count),likes=exactCounter(s.digg_count),knownLikes=exactCounter(knownWorks.find(w=>w.workId===id)?.metrics?.likes?.value);
  const conflicting=plays!==null&&[likes,knownLikes].some(v=>v!==null&&BigInt(plays)<BigInt(v));
  const state=plays===null?'missing':BigInt(plays)===0n?'zero_not_verified':conflicting?'counter_conflict':'provider_reported_positive';
  rows.push({workId:id,plays,likes,knownLikes,state,source:'tikhub_douyin_app_v3_multi_statistics',independentPlatformVerification:false,providerDataAt:null});
 }
 return{rows,missingIds:workIds.filter(id=>!seen.has(id)),positiveCount:rows.filter(r=>r.state==='provider_reported_positive').length,providerRequestId:typeof payload.request_id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(payload.request_id)?payload.request_id:null,sourceFreshness:'not_independently_verified'};
}
// This entry point must only be called after the user supplies a specific
// credential reference and approves a call/cost ceiling. Preparing a plan does
// not authorize execution. A reserved request is never automatically retried.
export async function executePlaybackProbe({plan,root,batchIndex,apiKey,limits,fetchImpl=fetch}){
 if(plan.endpoint!==endpoint||plan.method!=='GET'||!Number.isSafeInteger(batchIndex)||batchIndex<0||batchIndex>=plan.batches.length)throw Error('invalid_frozen_probe_plan');
 if(!apiKey||typeof apiKey!=='string'||/[\r\n]/.test(apiKey))throw Error('explicit_credential_required');
 if(!Number.isSafeInteger(limits?.maxCalls)||limits.maxCalls<1||!Number.isSafeInteger(limits.maxCostMicrousd)||limits.maxCostMicrousd<25000)throw Error('explicit_user_call_and_cost_limits_required');
 const batch=plan.batches[batchIndex];if(!batch.workIds.length||batch.workIds.length>50||new Set(batch.workIds).size!==batch.workIds.length||batch.workIds.some(id=>!/^\d{10,30}$/.test(id)))throw Error('invalid_work_batch');
 await fs.mkdir(root,{recursive:true});const lock=await fs.open(path.join(root,'probe.lock'),'wx');
 let ledger,entry;const file=path.join(root,'ledger.json'),write=async()=>{await fs.writeFile(file+'.tmp',JSON.stringify(ledger,null,2));await fs.rename(file+'.tmp',file);};
 try{try{ledger=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;ledger={planDigest:hash(plan),requests:[]};}
  if(ledger.planDigest!==hash(plan)||ledger.requests.some(r=>r.batchIndex===batchIndex))throw Error('plan_changed_or_batch_already_reserved_do_not_retry');
  if(ledger.requests.some(r=>r.state!=='accepted_source'))throw Error('prior_request_outcome_needs_review');
  if(batchIndex>0&&!ledger.requests.some(r=>r.batchIndex===0&&r.state==='accepted_source'))throw Error('capability_probe_must_pass_first');
  if(batchIndex>1&&!ledger.requests.some(r=>r.batchIndex===1&&r.state==='accepted_source'))throw Error('second_snapshot_probe_must_pass_first');
  if(ledger.requests.length>=limits.maxCalls||(ledger.requests.length+1)*25000>limits.maxCostMicrousd)throw Error('user_call_or_cost_limit_reached');
  entry={localRequestId:randomUUID(),batchIndex,phase:batch.phase,workIds:batch.workIds,estimatedCostMicrousd:25000,billingConfirmed:false,state:'reserved_outcome_unknown',startedAt:new Date().toISOString()};ledger.requests.push(entry);await write();
  try{const u=new URL(endpoint);u.searchParams.set('aweme_ids',batch.workIds.join(','));const res=await fetchImpl(u,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+apiKey},signal:AbortSignal.timeout(45000)});
   entry.httpStatus=res.status;entry.state='response_received';if(!res.ok){entry.state='provider_error_requires_review';await write();throw Error('provider_error_requires_review');}
   let text=await res.text();if(text.length>2000000)throw Error('bounded_response_exceeded');const parsed=parsePlaybackProbe(parseProviderJson(text),batch.workIds,plan.works??[]);text='';entry.result=parsed;entry.finishedAt=new Date().toISOString();entry.state=parsed.providerRequestId&&parsed.positiveCount===batch.workIds.length&&parsed.missingIds.length===0?'accepted_source':'source_not_qualified';await write();return structuredClone(entry);
  }catch(error){if(['source_not_qualified','accepted_source'].includes(entry.state))throw Error('result_persistence_failed_requires_review');if(entry.state!=='provider_error_requires_review'){entry.state='unknown_or_unparsed_outcome_requires_review';entry.finishedAt=new Date().toISOString();await write();}throw Error(entry.state);}
 }finally{await lock.close();await fs.unlink(path.join(root,'probe.lock'));}
}
