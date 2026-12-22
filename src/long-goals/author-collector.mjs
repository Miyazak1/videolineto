import {hash} from '../discovery/candidates.mjs';
import {validateSearchNeed} from '../discovery/search-run.mjs';
import {requireValue} from './contract.mjs';
import {frozenAuthorSeed} from './frozen-author.mjs';

export function createPersistentAuthorCollector({collector,maxContinuationDepth=8}){
 return async({lease,author,signal,assertActive,bindChild})=>{
  const scopeKey=hash({goal:lease.goalId,digest:lease.criteriaDigest,connector:lease.connector}),need=validateSearchNeed({keywords:[author.source.packet.keyword],rule:{groups:lease.criteria.topics.map((terms,i)=>({id:'topic'+i,terms})),minimumSupportingWorks:2},maxAuthors:1,maxWorks:2,maxMinutes:4,maxNavigations:80,personalIpOnly:true,recentSampleTarget:lease.criteria.recentSampleTarget});
  const plan={mode:'frozen_author',goalId:lease.goalId,criteriaDigest:lease.criteriaDigest,creatorId:author.creatorId,source:author.source};
  const seed=frozenAuthorSeed({plan,need,runId:'run_'+hash(author.operationKey).slice(0,32)}),position=seed.result.authors[0];
  if(position.accountType.excluded)return {row:{creatorId:author.creatorId,name:position.name,profileUrl:position.profileUrl,profile:{bio:author.seed?.bio??null,observedAt:author.source.packet.observedAt},ownership:{state:'institution_official',reasons:position.accountType.reasons,evidence:position.accountType.evidence},content:{state:'needs_evidence'},basicData:{followers:null},statistics:null},source:{kind:'bound_discovery_page_official_exclusion',pageDigest:author.source.digest,metricsNotCollected:true}};
  assertActive();let child;
  if(author.childRunId){child=collector.record(author.childRunId);requireValue(child.submission?.scopeKey===scopeKey&&child.submission.requestId===author.operationKey,'goal_child_binding_conflict');}
  else{child=await collector.startFrozenAuthor(need,plan,{scopeKey,requestId:author.operationKey});try{bindChild(child.id);}catch(e){await collector.stop(child.id);throw e;}}
  // Follow the persisted one-successor chain before creating anything. A crash
  // between child creation and parent binding does not create another request.
  const permit=lease.cursor?.manualReopen,manualRequestId=permit?.rootRunId===author.childRunId&&typeof permit?.commandId==='string'?'manual_'+hash({operation:author.operationKey,command:permit.commandId}).slice(0,48):null;
  const visited=new Set();let depth=0,manualReopened=false;
  while(true){
   assertActive();requireValue(!visited.has(child.id),'goal_child_chain_cycle');visited.add(child.id);
   const successors=collector.list().filter(r=>r.continuation?.parentRunId===child.id);requireValue(successors.length<=1,'goal_child_chain_fork');
   if(successors.length){const next=successors[0];requireValue(next.submission?.scopeKey===scopeKey&&next.needDigest===child.needDigest,'goal_child_binding_conflict');if(next.submission.requestId===manualRequestId)manualReopened=true;child=next;depth++;continue;}
   if(collector.active?.id===child.id){const cancel=()=>collector.stop(child.id).catch(()=>{});signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();try{await collector.active.promise;}finally{signal.removeEventListener('abort',cancel);}assertActive();child=collector.record(child.id);}
   if(child.resultDigest){const report=await collector.result(child.id);requireValue(child.sourceKind===lease.criteria.sourceKind,'goal_source_kind_mismatch');const row=report.rows?.find(r=>r.creatorId===author.creatorId);
    if(row&&(['completed','empty'].includes(child.state)||report.sessionWorkflow?.pendingIds?.length===0))return {row,source:{childRunId:child.id,resultDigest:child.resultDigest,rootRunId:author.childRunId??[...visited][0]}};
   }
   if(child.stopReason==='manual_wait_time_limit'&&manualRequestId&&!manualReopened){
    if(depth>=maxContinuationDepth||!collector.resumeSubmitted)return {reason:'author_continuation_requires_review'};
    assertActive();try{child=await collector.resumeSubmitted(child.id,{scopeKey,requestId:manualRequestId});manualReopened=true;depth++;continue;}catch{return {reason:'author_checkpoint_requires_reconciliation'};}
   }
   if(['time_limit','manual_wait_time_limit','manual_takeover_expired','manual_takeover_cancelled'].includes(child.stopReason))return {reason:child.stopReason};
   if(/login|verification|session_lost|identity_changed/.test(child.stopReason??''))return {reason:'author_platform_gate_requires_manual'};
   if(depth>=maxContinuationDepth)return {reason:'author_continuation_requires_review'};
   if(!collector.resumeSubmitted)return {reason:'author_result_requires_reconciliation'};
   try{child=await collector.resumeSubmitted(child.id,{scopeKey,requestId:'resume_'+hash({operation:author.operationKey,parent:child.id}).slice(0,48)});depth++;}catch{return {reason:'author_checkpoint_requires_reconciliation'};}
  }
 };
}
