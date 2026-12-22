import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {hash} from '../../src/discovery/candidates.mjs';import {requireValue} from '../../src/long-goals/contract.mjs';
import {assessActivePreflight} from '../../src/discovery/active-discovery.mjs';import {retainApprovedPreflightOwnership} from '../../src/discovery/preflight-ownership-retention.mjs';
import {goalPolicy} from '../../src/discovery/collection-goals.mjs';import {hasTerm} from '../../src/discovery/matching.mjs';
import {validateSearchNeed,evaluateSearchRun} from '../../src/discovery/search-run.mjs';import {buildCreatorGoalResults} from '../../src/discovery/creator-goal-results.mjs';
import {supplementSavedBoundTitles} from '../../src/discovery/pending-evidence.mjs';import {collectCreatorGoals} from './collect-creator-goals.mjs';
import {assessEvidenceCompleteSearchGoal} from '../../src/discovery/search-goal.mjs';

const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const atomic=async(p,v)=>{await fs.writeFile(p+'.tmp',JSON.stringify(v,null,2));await fs.rename(p+'.tmp',p);};
export class RecentFirstAuthorStages{
 constructor({root,getSession,config,visualOcr,onAccessGate,manualWaitMs=0,collect=collectCreatorGoals,now=()=>Date.now()}){requireValue(path.isAbsolute(root));Object.assign(this,{root,getSession,config,visualOcr,onAccessGate,manualWaitMs,collect,now});}
 scope(lease,author){requireValue(lease.criteria.discoveryStrategy==='recent_first'&&author.source.packet.authors.some(a=>a.creatorId===author.creatorId),'recent_author_source_invalid');requireValue(hash(author.source.packet)===author.source.digest,'recent_author_source_changed');
  const meta={goalId:lease.goalId,criteriaDigest:lease.criteriaDigest,creatorId:author.creatorId,operationKey:author.operationKey,sourceDigest:author.source.digest,preflightPolicy:lease.criteria.preflightPolicy};
  return {meta,dir:path.join(this.root,hash(meta))};
 }
 policy(phase,lease){return {...goalPolicy,recentTarget:phase==='preflight'?6:lease.criteria.recentSampleTarget,maxProfilePages:phase==='preflight'?2:4,maxContentDetails:phase==='preflight'?0:4,detailAuditCount:phase==='preflight'?0:3,contentKeyword:lease.criteria.topics[0][0],...(phase==='preflight'?{preflightOnly:true}:{})};}
 async load(phase,scope,lease){try{let receipt;try{receipt=await read(path.join(scope.dir,phase+'.json'));}catch(e){if(e.code!=='ENOENT')throw e;const names=await fs.readdir(scope.dir).catch(e=>{if(e.code==='ENOENT')return[];throw e;}),receipts=[];for(const n of names.filter(n=>n.startsWith(phase+'-'))){try{receipts.push(await read(path.join(scope.dir,n,'captured.json')));}catch(e){if(e.code!=='ENOENT')throw e;}}receipt=receipts.sort((a,b)=>b.finishedAt.localeCompare(a.finishedAt))[0];if(!receipt)return null;}
   requireValue(receipt.metaDigest===hash(scope.meta)&&receipt.policyDigest===hash(this.policy(phase,lease)),'recent_stage_binding_changed');const capture=await read(receipt.captureRef);requireValue(hash(capture)===receipt.captureDigest&&capture.state==='completed'&&capture.sourceKind===lease.criteria.sourceKind&&capture.rows.length===1&&capture.rows[0].creatorId===scope.meta.creatorId,'recent_stage_capture_changed');
   if(!Number.isFinite(Date.parse(capture.finishedAt))||this.now()-Date.parse(capture.finishedAt)>7*86400000||Date.parse(capture.finishedAt)>this.now())return null;return {receipt,capture,reused:true};
  }catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async stage(phase,args){const {lease,author,signal,assertActive}=args,scope=this.scope(lease,author);assertActive();const cached=await this.load(phase,scope,lease);if(cached)return cached;
  const policy=this.policy(phase,lease),attempt=path.join(scope.dir,phase+'-'+randomUUID());await fs.mkdir(attempt,{recursive:true});await fs.writeFile(path.join(attempt,'binding.json'),JSON.stringify({meta:scope.meta,policy,startedAt:new Date(this.now()).toISOString()}),{flag:'wx'});
  const owner=await this.getSession();assertActive();const session={lostSignal:owner.lostSignal,borrow:()=>{assertActive();return owner.borrow();},release:l=>owner.release(l),assertLive:()=>{assertActive();owner.assertLive();}};
  try{const capture=await this.collect({targets:[{creatorId:author.creatorId,name:author.seed?.name??author.source.packet.authors.find(a=>a.creatorId===author.creatorId).name}],out:attempt,pw:this.config.pwModule,profile:this.config.browserProfile,browserSession:session,signal,policy,visualOcr:this.visualOcr,onAccessGate:this.onAccessGate,manualWaitMs:this.manualWaitMs});assertActive();
   requireValue(capture.state==='completed',capture.stopReason??'recent_author_capture_requires_review');const receipt={metaDigest:hash(scope.meta),policyDigest:hash(policy),captureRef:path.join(attempt,'capture.json'),captureDigest:hash(capture),finishedAt:capture.finishedAt};
   await atomic(path.join(attempt,'captured.json'),receipt);assertActive();await atomic(path.join(scope.dir,phase+'.json'),receipt);return {receipt,capture,reused:false};
  }catch(e){await atomic(path.join(attempt,'failure.json'),{at:new Date(this.now()).toISOString(),reason:e.code??e.message,originalGoalId:lease.goalId,projectionCommitted:false});throw e;}
 }
 approved(capture,lease){const v=assessActivePreflight({raw:capture.rows[0],criteria:lease.criteria,asOf:capture.finishedAt,policyVersion:lease.criteria.preflightPolicy});if(!lease.criteria.acceptPersonalWithTeam&&v.ownership.state==='personal_with_team'){v.state='held';v.reasons.push('personal_with_team_not_allowed');}return v;}
 async preflight(args){const stage=await this.stage('preflight',args),{lease,author}=args,raw=stage.capture.rows[0],approved=this.approved(stage.capture,lease),groups=lease.criteria.topics;
  const complete=(raw.content.works??[]).filter(w=>w.titleComplete).map(w=>({...w,complete:true,recent:Date.parse(w.publishedAt)>=Date.parse(stage.capture.finishedAt)-lease.criteria.windowDays*86400000&&Date.parse(w.publishedAt)<=Date.parse(stage.capture.finishedAt),supporting:groups.every(g=>g.some(t=>hasTerm(w.title,t))),conflict:false,matches:groups.map((g,i)=>({groupId:'topic'+i,terms:g.filter(t=>hasTerm(w.title,t))}))})).sort((a,b)=>Number(b.recent&&b.supporting)-Number(a.recent&&a.supporting));
  const row={creatorId:author.creatorId,name:approved.profile?.name??raw.name,profileUrl:raw.sourceUrl,profile:approved.profile,ownership:approved.ownership,
   content:{state:approved.supportingRecentTitles>=2?'recommendable':'needs_evidence',works:complete.slice(0,30),eligibleSupportingWorkCount:approved.supportingRecentTitles,shortlistConfirmed:false},
   basicData:{identityBound:raw.basic.identityBound,followers:raw.basic.followers,sourceUrl:raw.sourceUrl,observedAt:raw.basic.response?.observedAt},statistics:null,
   activeFirst:{phase:'preflight',preflightState:approved.state,reasons:approved.reasons,observedAt:stage.capture.finishedAt,receiptDigest:hash(stage.receipt),captureReused:stage.reused,policyVersion:approved.version},shortlistConfirmed:false};
  return {row,evidence:stage.receipt};
 }
 async metrics(args){const {lease,author,assertActive}=args,scope=this.scope(lease,author),prior=await this.load('preflight',scope,lease);assertActive();if(!prior)return {refreshPreflight:true};const approved=this.approved(prior.capture,lease);requireValue(approved.state==='ready_for_metrics','recent_metrics_without_preflight');
  const stage=await this.stage('metrics',args),capture=stage.capture,raw=capture.rows[0],a=author.source.packet.authors.find(a=>a.creatorId===author.creatorId),scopeKey={projectId:'durable_recent_first',runId:'run_'+hash(author.operationKey).slice(0,32),queryId:'author'};
  const need=validateSearchNeed({keywords:[author.source.packet.keyword],rule:{groups:lease.criteria.topics.map((terms,i)=>({id:'topic'+i,terms})),minimumSupportingWorks:2},maxAuthors:1,maxWorks:10});
  requireValue(Array.isArray(a.leads)&&a.leads.length>0,'recent_author_work_leads_missing');
  const seed={scope:scopeKey,need,sourceKind:lease.criteria.sourceKind,updatedAt:author.source.packet.observedAt,hits:a.leads.map((w,i)=>({scope:scopeKey,hitId:'lead_'+i,platform:'douyin',creatorId:author.creatorId,creatorUrl:'https://www.douyin.com/user/'+author.creatorId,name:a.name,bio:null,observedAt:w.observedAt,source:{kind:'work_search',keyword:author.source.packet.keyword,pageToken:author.source.packet.requestCursor,rank:i+1,url:w.sourceUrl},work:{id:w.workId,url:w.sourceUrl,title:w.title,publishedAt:w.publishedAt}})),completeTitleHitIds:[],accountEvidence:[],observations:[],sampling:[]};seed.result=evaluateSearchRun(seed);
  const {report}=buildCreatorGoalResults({capture,plan:{targets:[{creatorId:author.creatorId,name:a.name}],sourceDigest:hash(seed)},seed}),row=report.rows[0];
  row.content=supplementSavedBoundTitles({row,raw,criteria:lease.criteria,asOf:capture.finishedAt}).content;const current=this.approved(capture,lease),retained=retainApprovedPreflightOwnership({approved,currentProfile:current.profile,currentOwnership:current.ownership,asOf:capture.finishedAt});row.ownership=retained.ownership;
  const assessment=assessEvidenceCompleteSearchGoal(row,lease.criteria);
  if(!lease.criteria.acceptPersonalWithTeam&&row.ownership?.state==='personal_with_team')assessment.reasons.push('personal_with_team_not_allowed');
  row.activeFirst={phase:'metrics',preflightState:'ready_for_metrics',reasons:assessment.reasons,preflightObservedAt:prior.capture.finishedAt,preflightDigest:hash(prior.receipt),metricDigest:hash(stage.receipt),observedAt:capture.finishedAt,captureReused:stage.reused,policyVersion:approved.version,retainedApprovedOwnership:retained.retained};
  row.shortlistConfirmed=false;assertActive();return {row,evidence:{preflight:prior.receipt,metrics:stage.receipt}};
 }
}
