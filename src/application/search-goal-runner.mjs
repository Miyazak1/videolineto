import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../discovery/candidates.mjs';
import {validateSearchNeed} from '../discovery/search-run.mjs';
import {validateSearchGoal,mergeGoalRows,goalCounts} from '../discovery/search-goal.mjs';
const pattern=/^goal_[a-f0-9]{32}$/;
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const fail=message=>Object.assign(Error(message),{status:409});
// One Chat request, one durable parent, serial collector runs and one overall deadline.
// Existing child source/checkpoint verification is reused without weakening it.
export class SearchGoalRunner{
 static async open({runner,authorizeRound=async()=>{}}){const s=new SearchGoalRunner(runner,authorizeRound);await fs.mkdir(s.root,{recursive:true});for(const name of await fs.readdir(s.root)){if(!pattern.test(name))continue;const r=await read(path.join(s.root,name,'status.json'));if(r.version!=='search-goal.1'||r.id!==name||hash({need:r.need,goal:r.goal})!==r.needDigest)throw Error('invalid stored goal');if(!r.finishedAt){r.state='interrupted';r.phase='interrupted';r.stopReason='process_interrupted_no_automatic_retry';r.finishedAt=r.updatedAt=new Date().toISOString();await s.persist(r);}s.records.set(name,r);}return s;}
 constructor(runner,authorizeRound){this.runner=runner;this.authorizeRound=authorizeRound;this.root=path.join(runner.root,'goals');this.records=new Map();this.queue=Promise.resolve();this.active=null;this.closed=false;}
 dir(id){if(pattern.test(id)){this.record(id);return path.join(this.root,id);}return this.runner.dir(id);}
 record(id){if(!pattern.test(id))return this.runner.record(id);const r=this.records.get(id);if(!r)throw fail('找不到此搜索目标');return r;}
 list(){return [...this.records.values(),...this.runner.list().filter(r=>!r.discoveryPlan?.goalId)].map(r=>structuredClone(r)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
 manualTaskId(id){const r=this.record(id),active=this.runner.active?.id;return r.version==='search-goal.1'?r.activeChildId??(active&&this.runner.record(active).discoveryPlan?.goalId===id?active:id):id;}
 async persist(r){const dir=path.join(this.root,r.id);await fs.mkdir(dir,{recursive:true});const tmp=path.join(dir,'status.'+randomUUID()+'.tmp');await fs.writeFile(tmp,JSON.stringify(r,null,2));await fs.rename(tmp,path.join(dir,'status.json'));}
 startOwnershipReview(sourceTaskId,sourceDigest,submission){const operation=async()=>{
  if(this.closed)throw fail('服务正在关闭');
  if(!submission||Object.keys(submission).sort().join(',')!=='requestId,scopeKey'||!/^[a-f0-9]{64}$/.test(submission.scopeKey)||!/^[A-Za-z0-9_-]{1,100}$/.test(submission.requestId))throw Error('invalid trusted review submission');
  const previous=this.list().find(r=>r.submission?.scopeKey===submission.scopeKey&&r.submission.requestId===submission.requestId);
  if(previous){const p=previous.discoveryPlan;if(p?.mode!=='ownership_review'||p.sourceTaskId!==sourceTaskId||p.sourceDigest!==sourceDigest)throw fail('同一请求编号的复核依据已改变');return previous;}
  const sourceRecord=this.record(sourceTaskId);if(sourceRecord.submission?.scopeKey!==submission.scopeKey||sourceRecord.resultDigest!==sourceDigest||!sourceRecord.finishedAt)throw fail('请先选择本聊天已结束且版本相符的搜索结果');
  const report=await this.result(sourceTaskId);if(report.ownershipReview||report.rows.length<1||report.rows.length>8)throw fail('仅支持原搜索结果的1—8位固定候选，请选择原搜索任务');
  if(this.active||this.runner.active)throw fail('已有采集正在进行，请先查询或停止原任务');
  const authorization=await this.authorizeRound(sourceRecord);
  const {searchGoal,...need}=sourceRecord.need;
  return this.runner.start({...need,maxAuthors:report.rows.length,maxMinutes:8},null,null,{...submission},{mode:'ownership_review',sourceTaskId,sourceDigest,authorizationExpiresAt:authorization?.expiresAt??null});
 };const p=this.queue.then(operation);this.queue=p.catch(()=>{});return p;}
 startSubmitted(input,submission){const operation=async()=>{
  if(this.closed)throw fail('服务正在关闭');
  // Validate before checking idempotency, including exact trusted submission fields.
  if(!submission||Object.keys(submission).sort().join(',')!=='requestId,scopeKey'||!/^[a-f0-9]{64}$/.test(submission.scopeKey)||!/^[A-Za-z0-9_-]{1,100}$/.test(submission.requestId))throw Error('invalid trusted submission');
  const {searchGoal,...base}=input,need=validateSearchNeed(base),goal=searchGoal?validateSearchGoal(searchGoal):null,digest=goal?hash({need,goal}):hash(need);
  const previous=this.list().find(r=>r.submission?.scopeKey===submission.scopeKey&&r.submission.requestId===submission.requestId);
  if(previous){if(previous.needDigest!==digest)throw fail('同一请求编号的搜索需求已改变');return previous;}
  if(this.active||this.runner.active)throw fail('已有搜索正在进行，请查询或停止原任务');
  if(!goal)return this.runner.startSubmitted(need,submission);
  if(need.maxAuthors>8)throw Error('每轮最多8位候选');
  const id='goal_'+randomUUID().replaceAll('-',''),now=new Date().toISOString();
  const r={version:'search-goal.1',policyVersion:'search-goal.2',id,need,goal,needDigest:digest,submission:{...submission},state:'running',phase:'starting',createdAt:now,updatedAt:now,finishedAt:null,deadlineAt:new Date(Date.now()+need.maxMinutes*60000).toISOString(),rounds:[],activeChildId:null,progress:{rounds:0,scanned:0,matched:0,needsReview:0,excluded:0},cancelRequested:false,resultDigest:null,businessWrites:0,shortlistConfirmed:false};
  await this.persist(r);this.records.set(id,r);const control=new AbortController(),active={id,controller:control,promise:null};this.active=active;
  active.promise=this.run(r,control.signal).catch(()=>{r.state=r.phase='failed';r.stopReason='goal_storage_failed';}).finally(()=>{if(this.active===active)this.active=null;});
  return structuredClone(r);
 };const p=this.queue.then(operation);this.queue=p.catch(()=>{});return p;}
 async saveReport(r,reports){const rows=mergeGoalRows(reports,r.goal);r.sourceKind=r.rounds.length&&r.rounds.every(ref=>ref.sourceKind==='live_browser')?'live_browser':r.rounds.length?'saved_or_controlled_goal_evaluation':'no_collection';const report={version:'search-goal-result.1',goalPolicyVersion:r.policyVersion??'search-goal.1',asOf:r.updatedAt,scope:{runId:r.id},rows,candidateCount:rows.length,goal:r.goal,counts:goalCounts(rows),rounds:structuredClone(r.rounds),sourceKind:r.sourceKind,shortlistConfirmed:false,businessWrites:0};
  const tmp=path.join(this.dir(r.id),'result.'+randomUUID()+'.tmp');await fs.writeFile(tmp,JSON.stringify(report,null,2));await fs.rename(tmp,path.join(this.dir(r.id),'result.json'));r.resultDigest=hash(report);r.progress={...r.progress,...report.counts};await this.persist(r);}
 async run(r,userSignal){const budget=new AbortController(),authority=new AbortController(),timer=setTimeout(()=>budget.abort('time_limit'),Math.max(1,Date.parse(r.deadlineAt)-Date.now())),signal=AbortSignal.any([userSignal,budget.signal,authority.signal]),reports=[],seen=new Set();let authorizationTimer,reason='queries_exhausted',problem=false;
  try{const groups=[];for(let i=0;i<r.need.keywords.length;i+=2)groups.push(r.need.keywords.slice(i,i+2));
   for(const keywords of groups.slice(0,r.goal.maxRounds)){
    if(signal.aborted)break;
    const authorization=await this.authorizeRound(r);clearTimeout(authorizationTimer);if(authorization?.expiresAt){const remaining=Date.parse(authorization.expiresAt)-Date.now();if(!Number.isFinite(remaining)||remaining<=0)throw Object.assign(Error('search_scope_denied'),{code:'search_scope_denied'});authorizationTimer=setTimeout(()=>authority.abort('search_scope_denied'),remaining);}if(signal.aborted)break;
    // Child accepts whole minutes; the independent parent abort enforces the exact deadline.
    const remaining=Math.ceil((Date.parse(r.deadlineAt)-Date.now())/60000);if(remaining<1){reason='time_limit';break;}
    const round=r.rounds.length+1,childNeed={...r.need,keywords,maxMinutes:Math.min(r.need.maxMinutes,remaining)},childRequest='goal-'+r.id.slice(5)+'-'+round;
    const child=await this.runner.start(childNeed,null,null,{scopeKey:r.submission.scopeKey,requestId:childRequest},{goalId:r.id,excludedCreatorIds:[...seen]});
    r.activeChildId=child.id;r.phase='collecting';r.progress.rounds=round;r.updatedAt=new Date().toISOString();await this.persist(r);
    const cancel=()=>{this.runner.stop(child.id).catch(()=>{});};signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();
    try{await this.runner.active?.promise;}finally{signal.removeEventListener('abort',cancel);}
    const record=this.runner.record(child.id);r.rounds.push({id:child.id,resultDigest:record.resultDigest??null,state:record.state,stopReason:record.stopReason,sourceKind:record.sourceKind});r.activeChildId=null;r.updatedAt=new Date().toISOString();
    if(record.resultDigest){const report=await this.runner.result(child.id);reports.push(report);for(const row of report.rows??[])seen.add(row.creatorId);}
    await this.saveReport(r,reports);
    if(signal.aborted)break;
    if(!['completed','empty'].includes(record.state)){reason='collection_needs_review';problem=true;break;}
    if(r.progress.matched>=r.goal.desiredCount){reason='goal_reached';break;}
    if(round>=r.goal.maxRounds){reason='round_limit';break;}
   }
  }catch(e){reason=e.code==='search_scope_denied'?'authorization_expired_or_revoked':'goal_execution_failed';problem=true;}
  finally{clearTimeout(timer);clearTimeout(authorizationTimer);r.state=userSignal.aborted?'stopped':problem||authority.signal.aborted?'needs_attention':budget.signal.aborted?'stopped':r.progress.matched>=r.goal.desiredCount?'completed':'needs_attention';r.phase=r.state;r.stopReason=userSignal.aborted?'cancelled':authority.signal.aborted?'authorization_expired_or_revoked':budget.signal.aborted?'time_limit':reason;r.activeChildId=null;r.finishedAt=r.updatedAt=new Date().toISOString();try{await this.saveReport(r,reports);}catch{r.state=r.phase='failed';r.stopReason='goal_storage_failed';await this.persist(r);}}
 }
 async result(id){const r=this.record(id);if(r.version!=='search-goal.1')return this.runner.result(id);const saved=await read(path.join(this.dir(id),'result.json'));if(hash(saved)!==r.resultDigest||saved.scope?.runId!==id||hash(saved.goal)!==hash(r.goal))throw fail('目标结果摘要不一致');const reports=[];for(const ref of saved.rounds){const child=this.runner.record(ref.id);if(child.discoveryPlan?.goalId!==id||child.submission?.scopeKey!==r.submission.scopeKey||child.resultDigest!==ref.resultDigest)throw fail('目标子任务来源不一致');if(ref.resultDigest)reports.push(await this.runner.result(ref.id));}const rows=mergeGoalRows(reports,r.goal,{legacyInstitutionState:saved.goalPolicyVersion!=='search-goal.2'});if(hash(rows)!==hash(saved.rows)||hash(goalCounts(rows))!==hash(saved.counts))throw fail('目标统计与来源不一致');return saved;}
 async stop(id){const r=this.record(id);if(r.version!=='search-goal.1')return this.runner.stop(id);if(r.finishedAt)return structuredClone(r);r.cancelRequested=true;r.phase='stopping';this.active?.id===id&&this.active.controller.abort('cancelled');if(r.activeChildId)await this.runner.stop(r.activeChildId);await this.persist(r);return structuredClone(r);}
 async close(){this.closed=true;this.active?.controller.abort('service_closing');await this.active?.promise;await this.runner.close();}
}
