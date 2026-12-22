import fs from 'node:fs/promises';import path from 'node:path';
import {hash} from '../../src/discovery/candidates.mjs';
import {buildOwnershipReview} from '../../src/discovery/ownership-review.mjs';
import {collectOwnershipReview} from './ownership-review-capture.mjs';
export function withOwnershipReview(workflow,{loadSource,onAccessGate,collect=collectOwnershipReview}){
 return {...workflow,async adapter(args){
  const plan=args.discoveryPlan;if(plan?.mode!=='ownership_review')return workflow.adapter(args);
  const original=await loadSource(plan.sourceTaskId);if(hash(original)!==plan.sourceDigest||original.ownershipReview)throw Error('ownership_source_changed');
  const timerControl=new AbortController(),signal=AbortSignal.any([args.signal,timerControl.signal]),timeDeadline=Date.now()+args.need.maxMinutes*60000,deadline=Math.min(timeDeadline,plan.authorizationExpiresAt?Date.parse(plan.authorizationExpiresAt):Infinity);
  if(!Number.isFinite(deadline)||deadline<=Date.now())throw Error('authorization_expired_or_revoked');
  const timer=setTimeout(()=>timerControl.abort(deadline<timeDeadline?'authorization_expired_or_revoked':'time_limit'),deadline-Date.now());
  try{const browserSession=await workflow.getOwnedSession(),capture=await collect({id:args.id,targets:original.rows.map(r=>({creatorId:r.creatorId,name:r.name})),out:path.join(args.dir,'ownership'),browserSession,signal,onProgress:e=>args.progress({phase:'ownership_review',message:'核查'+e.name+'的完整简介、认证与作品归属线索',progress:{reviewedAuthors:e.reviewedAuthors,targetAuthors:original.rows.length}}),onAccessGate:onAccessGate?async details=>{await args.progress({phase:'awaiting_manual',progress:{manualNeeded:true}});await onAccessGate({...details,taskId:args.id,context:{sessionId:browserSession.id,targetId:browserSession.targetId,contextId:browserSession.contextId},timeoutMs:Math.max(1,Math.min(300000,deadline-Date.now()))});signal.throwIfAborted();}:undefined});
   const report=buildOwnershipReview({original,capture,sourceTaskId:plan.sourceTaskId,sourceDigest:plan.sourceDigest});
   await args.progress({phase:'building_results',progress:{reviewedAuthors:capture.rows.length,targetAuthors:original.rows.length,personalIp:report.ownershipCounts.personal_ip??0,personalWithTeam:report.ownershipCounts.personal_with_team??0,institutionOfficial:report.ownershipCounts.institution_official??0,unresolved:report.ownershipCounts.needs_review??0}});
   return {report,sourceKind:capture.sourceKind,state:signal.aborted?'stopped':capture.state,stopReason:timerControl.signal.aborted?timerControl.signal.reason:capture.stopReason};
  }finally{clearTimeout(timer);}
 },async verifyWorkflowResult({id,dir,report}){
  if(!report.ownershipReview)return workflow.verifyWorkflowResult?.({id,dir,report});
  const ref=report.ownershipReview,original=await loadSource(ref.sourceTaskId),capture=JSON.parse(await fs.readFile(path.join(dir,'ownership/capture.json'),'utf8'));
  if(capture.scope?.runId!==id||hash(original)!==ref.sourceDigest||hash(capture)!==ref.captureDigest||hash(buildOwnershipReview({original,capture,sourceTaskId:ref.sourceTaskId,sourceDigest:ref.sourceDigest,asOf:report.asOf}))!==hash(report))throw Error('ownership_review_proof_mismatch');
 }};
}
