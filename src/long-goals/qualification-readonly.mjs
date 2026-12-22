import fs from 'node:fs/promises';import path from 'node:path';import {hash} from '../discovery/candidates.mjs';import {requireValue} from './contract.mjs';import {QualificationReviewRunner} from './qualification-review.mjs';
// Completed artifacts are readable without launching a worker or a browser.
// Do not call load/open/start: those methods can persist or schedule work.
export async function readCompletedQualificationReview({store,scope,session,goalId,command,input={}}){
 requireValue(['review-state','review-results'].includes(command),'qualification_readonly_command_denied');store.inspect(session,goalId);
 for(const k of ['root','planRef'])requireValue(path.isAbsolute(scope[k]??''),'qualification_config_invalid');const plan=JSON.parse(await fs.readFile(scope.planRef,'utf8'));requireValue(hash(plan)===scope.planDigest,'qualification_plan_changed');if(goalId!==plan.sourceGoalId)return {enabled:false};store.reviewBasis(plan,plan.targets[0],{includeRow:false});
 let state;try{state=JSON.parse(await fs.readFile(path.join(scope.root,'state.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}
 if(state.status!=='completed')return null;requireValue(state.planDigest===scope.planDigest&&state.goalId===goalId&&state.results.length===plan.targets.length&&state.results.every((r,i)=>r.creatorId===plan.targets[i].creatorId),'qualification_source_changed');
 const view=new QualificationReviewRunner({root:scope.root,plan,store,collect:()=>{throw Error('qualification_readonly_execution_denied');}});view.state=state;
 return command==='review-state'?{...view.snapshot(),readOnlySavedResult:true,workerRequired:false}: {...await view.results(input),readOnlySavedResult:true,workerRequired:false};
}
