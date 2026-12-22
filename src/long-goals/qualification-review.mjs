import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';import {hash} from '../discovery/candidates.mjs';import {requireValue} from './contract.mjs';import {createOperationBudget} from '../runtime/operation-budget.mjs';
import {readFileSync} from 'node:fs';

export class QualificationReviewRunner{
 static async open(options){const r=new QualificationReviewRunner(options);await r.load();return r;}
 constructor({root,plan,store,collect,setCurrent=()=>{},signal}){requireValue(path.isAbsolute(root)&&plan.version==='frozen-qualification-review-plan.1'&&plan.targets.length>0&&plan.targets.length<=1000&&new Set(plan.targets.map(t=>t.creatorId)).size===plan.targets.length);Object.assign(this,{root,plan,store,collect,setCurrent,parentSignal:signal});this.active=null;}
 async write(name,value){const file=path.join(this.root,name);await fs.writeFile(file+'.tmp',JSON.stringify(value,null,2));await fs.rename(file+'.tmp',file);}
 async load(){
  await fs.mkdir(this.root,{recursive:true});for(const t of this.plan.targets)this.store.reviewBasis(this.plan,t,{includeRow:false});
  try{this.state=JSON.parse(await fs.readFile(path.join(this.root,'state.json'),'utf8'));requireValue(this.state.planDigest===hash(this.plan),'qualification_plan_changed');if(this.state.status==='running'){this.state.status='waiting';this.state.reason='process_interrupted_requires_explicit_resume';await this.save();}}
  catch(e){if(e.code!=='ENOENT')throw e;this.state={version:'qualification-review-state.1',planDigest:hash(this.plan),goalId:this.plan.sourceGoalId,status:'ready',cursor:0,attempts:[],results:[],requestIds:[],reason:null};await this.save();}
 }
 async save(){this.state.updatedAt=new Date().toISOString();await this.write('state.json',this.state);}
 projection(){if(this.state.status!=='completed')return null;let raw;for(const name of ['source-checked-projection-final.json','source-checked-projection.json']){try{raw=readFileSync(path.join(this.root,name),'utf8');break;}catch(e){if(e.code!=='ENOENT')throw e;}}if(raw===undefined)return null;requireValue(Buffer.byteLength(raw)<=2000000,'qualification_projection_invalid');const p=JSON.parse(raw);requireValue(p.version==='qualification-source-checked-projection.1'&&p.goalId===this.plan.sourceGoalId&&p.criteriaDigest===this.plan.criteriaDigest&&p.planDigest===hash(this.plan)&&p.stateResultsDigest===hash(this.state.results)&&p.rows.length===this.state.results.length&&p.rows.every((r,i)=>r.creatorId===this.state.results[i].creatorId&&r.resultDigest===this.state.results[i].resultDigest&&['matched','needs_review','excluded'].includes(r.assessment)),'qualification_projection_invalid');return p;}
 snapshot(){const projection=this.projection(),rows=projection?.rows??this.state.results;return {enabled:true,goalId:this.state.goalId,status:this.state.status,reason:this.state.reason,completed:this.state.results.length,total:this.plan.targets.length,current:this.active?.target?.name??null,counts:rows.reduce((m,r)=>(m[r.assessment]=(m[r.assessment]??0)+1,m),{}),assessmentLayer:projection?'source_checked_public_positioning':'initial_rules',publicSourceReviewedCount:projection?.publicSourceReviewedCount??0,originalGoalUnchanged:true,updatedAt:this.state.updatedAt,sourceKind:'live_browser',businessWrites:0};}
 start(requestId){
  requireValue(typeof requestId==='string'&&/^[A-Za-z0-9_-]{3,150}$/.test(requestId),'qualification_request_invalid');this.store.reviewBasis(this.plan,this.plan.targets[0],{includeRow:false});
  if(this.active||this.state.status==='completed')return this.snapshot();
  if(this.state.requestIds.includes(requestId)&&this.state.status!=='ready')return this.snapshot();
  this.state.requestIds.push(requestId);const controller=new AbortController();this.active={controller,target:null};this.state.status='running';this.state.reason=null;
  this.active.promise=this.run(controller).catch(async e=>{this.state.status='waiting';const reason=typeof e==='string'?e:e.code??e.message;this.state.reason=/^(qualification_|manual_|security_|login_|browser_|time_limit)[a-z0-9_]*$/.test(reason)?reason:'qualification_review_requires_attention';await this.save();}).finally(()=>{this.setCurrent(null);this.active=null;});
  return this.snapshot();
 }
 stop(){this.active?.controller.abort('qualification_stopped');return this.snapshot();}
 async run(controller){
  const signal=AbortSignal.any([controller.signal,this.parentSignal].filter(Boolean));await this.save();
  for(let i=this.state.cursor;i<this.plan.targets.length;i++){
   signal.throwIfAborted();const target=this.plan.targets[i];this.active.target=target;const original=this.store.reviewBasis(this.plan,target),ordinal=this.state.attempts.length+1,dir=path.join(this.root,'attempt-'+String(ordinal).padStart(4,'0')+'-'+randomUUID());await fs.mkdir(dir);
   const budget=createOperationBudget({activeMs:300000,manualMs:240000,onExpire:code=>controller.abort(code)}),startedAt=new Date().toISOString();
   const assertActive=()=>{signal.throwIfAborted();budget.check();this.store.reviewBasis(this.plan,target,{includeRow:false});};
   const fence=setInterval(()=>{try{assertActive();}catch(e){controller.abort(e.code??(typeof e==='string'?e:'qualification_source_changed'));}},500);
   const context={lease:{goalId:this.plan.sourceGoalId},signal,assertActive,withManualWait:fn=>budget.manual(fn)};this.setCurrent(context);
   const receipt={creatorId:target.creatorId,name:target.name,ordinal,startedAt,sourceEvidenceDigest:target.evidenceDigest,state:'collecting'};this.state.attempts.push(receipt);await this.save();
   try{
    const result=await this.collect({target,original,dir,signal,assertActive,ordinal});assertActive();
    requireValue(result.row?.creatorId===target.creatorId&&['live_browser','synthetic'].includes(result.sourceKind),'qualification_result_binding_invalid');
    const resultFile=path.join(dir,'result.json');await fs.writeFile(resultFile,JSON.stringify({...result,sourceEvidenceDigest:target.evidenceDigest,sourceGoalId:this.plan.sourceGoalId,criteriaDigest:this.plan.criteriaDigest,originalGoalModified:false,businessWrites:0},null,2),{flag:'wx'});
    receipt.state='completed';receipt.resultDigest=hash(result);receipt.resultFile=resultFile;this.state.results.push({creatorId:target.creatorId,name:target.name,assessment:result.assessment.state,ownership:result.row.ownership.state,content:result.row.content.state,missing:result.assessment.reasons,sourceKind:result.sourceKind,resultFile,resultDigest:hash(result),before:original.row.goalAssessment??null,followers:result.assessment.followers??null,medianLikes:result.assessment.medianLikes??null,validLikesSamples:result.assessment.validLikesSamples??0,profileUrl:result.row.profileUrl??null,observedAt:result.observedAt??null,ownershipEvidence:(result.row.ownership.signals??[]).slice(0,3).map(s=>({kind:s.kind,text:typeof s.text==='string'?s.text.slice(0,800):null,sourceUrl:s.sourceUrl,observedAt:s.observedAt})),contentEvidence:(result.row.content.works??[]).filter(w=>w.complete&&!w.conflict).slice(0,3).map(w=>({title:w.title?.slice(0,800),workId:w.workId,publishedAt:w.publishedAt})),ownershipGaps:result.row.ownership.gaps??[]});this.state.cursor=i+1;
   }catch(e){receipt.state='needs_attention';receipt.reason=typeof signal.reason==='string'?signal.reason:e.code??e.message;throw e;}
   finally{clearInterval(fence);receipt.finishedAt=new Date().toISOString();receipt.budget=budget.snapshot();budget.dispose();this.setCurrent(null);await this.save();}
  }
  this.state.status='completed';this.state.reason='fixed_candidate_evidence_review_completed';await this.save();
 }
 async results({offset=0,limit=8}={}){requireValue(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=8);const source=this.projection()?.rows??this.state.results,rows=[];for(const entry of source.slice(offset,offset+limit)){const {resultFile,...row}=entry;row.ownershipGaps=(row.ownershipGaps??[]).filter(g=>!(row.diagnostics?.fullProfileBound&&g==='profile_identity_or_source_not_bound')&&!(row.diagnostics?.completeBiographyBound&&g==='complete_biography_not_bound'));if(Buffer.byteLength(JSON.stringify([...rows,row]))>20000)break;rows.push(row);}requireValue(rows.length>0||offset>=source.length,'qualification_result_page_too_large');return {...this.snapshot(),rows,nextOffset:offset+rows.length<source.length?offset+rows.length:null};}
 async close(){this.active?.controller.abort('qualification_stopped');await this.active?.promise;}
}
