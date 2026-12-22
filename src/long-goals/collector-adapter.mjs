import {hash} from '../discovery/candidates.mjs';
import {validateSearchNeed} from '../discovery/search-run.mjs';
import {requireValue} from './contract.mjs';

// Bridge to the existing verified collector, without changing its historical
// files, lock or recovery rules. The planner is constrained to the approved
// keywords here. Exhaustion PAUSES a goal; it does not claim 1000-person reach.
export function createCollectorGoalAdapter({collector}){
 requireValue(collector&&typeof collector.startSubmitted==='function'&&typeof collector.result==='function');
 return async function execute({lease,signal,assertActive}){
  const c=lease.criteria,index=lease.cursor.keywordGroup??0;requireValue(Number.isSafeInteger(index)&&index>=0,'goal_cursor_invalid');
  const groups=[];for(let i=0;i<c.keywords.length;i+=2)groups.push(c.keywords.slice(i,i+2));
  const empty=reason=>({observations:[],sourceKind:c.sourceKind,disposition:'exhausted',reason,checkpoint:lease.checkpoint,nextCursor:lease.cursor});
  if(index>=groups.length)return empty('search_exhausted');
  const need=validateSearchNeed({keywords:groups[index],rule:{groups:c.topics.map((terms,i)=>({id:'topic'+i,terms})),excludedTerms:[],minimumSupportingWorks:2},maxAuthors:8,maxWorks:2,maxMinutes:1,maxNavigations:80,personalIpOnly:true,recentSampleTarget:c.recentSampleTarget});
  // The step identifier survives worker generations. A retry first finds and
  // reconciles the original child; it never starts a second child for that step.
  assertActive();const child=await collector.startSubmitted(need,{scopeKey:hash({goalId:lease.goalId,digest:lease.criteriaDigest,profile:lease.profileDir,connector:lease.connector}),requestId:'durable-'+lease.stepId});
  const cancel=()=>{collector.stop(child.id).catch(()=>{});};signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
  try{if(collector.active?.id===child.id)await collector.active.promise;}finally{signal.removeEventListener('abort',cancel);}
  assertActive();const record=collector.record(child.id);
  if(!record.resultDigest)return {...empty('child_result_requires_reconciliation'),disposition:'wait',checkpoint:{...lease.checkpoint,childRunId:child.id},nextCursor:lease.cursor};
  const report=await collector.result(child.id);requireValue(record.sourceKind===c.sourceKind,'goal_source_kind_mismatch');
  const successful=['completed','empty'].includes(record.state),next={keywordGroup:index+1};
  return {observations:report.rows??[],sourceKind:record.sourceKind,disposition:successful?(index+1<groups.length?'continue':'exhausted'):'wait',reason:successful?(index+1<groups.length?'keyword_group_complete':'search_exhausted'):'child_result_requires_reconciliation',checkpoint:{childRunId:child.id,resultDigest:record.resultDigest,sourceCursor:lease.cursor},nextCursor:successful?next:lease.cursor};
 };
}
