import {captureStopReason} from '../../src/runtime/capture-stop-reason.mjs';
import {createOperationBudget} from '../../src/runtime/operation-budget.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {CreatorBrowserSession} from './creator-browser-session.mjs';
import {runDouyinSearchTrial} from './douyin-search-trial.mjs';
import {collectCreatorGoals} from './collect-creator-goals.mjs';
import {buildCreatorGoalResults} from '../../src/discovery/creator-goal-results.mjs';
import {goalPolicy} from '../../src/discovery/collection-goals.mjs';
import {samplingBudget} from '../../src/discovery/sampling-budget.mjs';
import {hash} from '../../src/discovery/candidates.mjs';
import {planNaturalPageRecovery,evaluatePageRecovery,summarizePaginationEvidence} from '../../src/discovery/session-recovery.mjs';
import {validateManualCheck,manualCheckLifetimeMs} from '../../src/discovery/manual-check.mjs';
import {waitForEvidence} from '../../src/discovery/evidence-readiness.mjs';
import {saveDiscoveryRunArtifacts} from './discovery-run-artifacts.mjs';
import {inspectDouyinAccess} from './read-douyin-access.mjs';
import {classifyDouyinAccess} from '../../src/discovery/douyin-browser-evidence.mjs';
import {frozenAuthorSeed} from '../../src/long-goals/frozen-author.mjs';

const runPattern=/^run_[a-f0-9]{32}$/,stepPattern=/^step_\d{3}$/;
const fail=message=>Object.assign(Error(message),{status:409});
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const write=async(file,value)=>{await fs.writeFile(file+'.tmp',JSON.stringify(value,null,2));await fs.rename(file+'.tmp',file);};
const complete=(capture,row)=>capture.state==='completed'&&row?.basic?.identityBound===true&&
 !/loading_timeout|cursor_stalled/.test(row.recent?.stopReason??'')&&
 (row.contentAccess?.state==='private_account'||!(row.responseReads??[]).some(r=>r.kind==='post'&&['hard_timeout','failed','platform_status_not_success'].includes(r.state)));

// All injected functions are local implementation/test dependencies. None is an HTTP input.
export function createSessionBrowserWorkflow({root,pw,profile,visualOcr,headless=false,backgroundWindow=false,openSession=CreatorBrowserSession.open,
 search=runDouyinSearchTrial,collect=collectCreatorGoals,experimentForAttempt=null,experimentLabel=null,
 beforeOpen=async()=>{},observationWindowMs=0,onAccessGate,manualWaitMs=0,reopenExpiredGate=false}){
 if(!path.isAbsolute(root??''))throw Error('isolated absolute root required');
 if(typeof headless!=='boolean')throw Error('invalid_browser_headless_mode');
 if(typeof backgroundWindow!=='boolean'||headless&&backgroundWindow)throw Error('invalid_background_window_mode');
 if(typeof reopenExpiredGate!=='boolean')throw Error('invalid_gate_reopen_policy');
 let session=null,lastSession=null,opening=null,accessGate=null,gateEvents=[],gateEpoch=0,manualChecks=[];
 const checkState=()=>({receipt:manualChecks.at(-1)??null,...validateManualCheck(manualChecks.at(-1),{session:session?.record(),gateEpoch,accessGate})});
 const status=()=>({...((session??lastSession)?.record()??{id:null,closed:true,bad:false,activeLeaseId:null}),browserMode:headless?'silent':backgroundWindow?'background_window':'windowed',needsReset:Boolean(session&&(session.closed||session.bad)),accessGate:accessGate?structuredClone(accessGate):null,manualCheck:checkState(),experimentLabel});
 const initializeWorkflow=async()=>{try{const saved=await read(path.join(root,'access-gate.json'));if(saved.version!=='session-access-gate.1'||!Array.isArray(saved.events)||saved.gate&&!['login_prompt','security_verification_required'].includes(saved.gate.code))throw fail('登录门禁记录无效，需要核查');accessGate=saved.gate;gateEvents=saved.events;gateEpoch=Number.isInteger(saved.epoch)?saved.epoch:0;}catch(e){if(e.code!=='ENOENT')throw e;}try{const saved=await read(path.join(root,'manual-checks.json'));if(saved.version!=='manual-gate-checks.1'||!Array.isArray(saved.receipts))throw fail('现场核查回执需要核查');manualChecks=saved.receipts;}catch(e){if(e.code!=='ENOENT')throw e;}};
 const persistGate=()=>write(path.join(root,'access-gate.json'),{version:'session-access-gate.1',gate:accessGate,epoch:gateEpoch,events:gateEvents.slice(-100),authenticationVerified:false});
 const noteGate=async(code,{runId=null,targetUrl=null}={})=>{
  if(!['login_prompt','security_verification_required'].includes(code))return;
  const u=new URL(targetUrl??'https://www.douyin.com/');if(u.hostname!=='www.douyin.com')throw Error('invalid_gate_origin');
  gateEpoch++;accessGate={code,detectedAt:new Date().toISOString(),runId,sessionId:session?.id??null,targetUrl:u.origin+u.pathname,requiresManualCheck:true,authenticationVerified:false};
  gateEvents.push({kind:'gate_detected',...accessGate});await persistGate();
 };
 const beforeRun=async({purpose='run'}={})=>{
  if(session){try{await session.snapshot();}catch{throw fail('会话已失效，请先结束或重置会话，再显式接续');}if(purpose!=='login'&&!accessGate&&typeof session.page?.locator==='function'){const inspection=await inspectDouyinAccess(session.page);if(inspection.code!=='no_explicit_access_prompt')await noteGate(inspection.code,{targetUrl:inspection.location});}}
  if(purpose!=='login'&&accessGate){
   if(!onAccessGate||!reopenExpiredGate)throw fail('登录或验证门禁尚未完成核查，请先打开登录操作并处理，不会自动创建接续批次');
   // A newly authorized durable step may re-open an expired human handoff.
   // Retain the old gate until this same page has actually returned control;
   // never clear it merely because the user requested another attempt.
   const s=await getSession(),prior=structuredClone(accessGate);
   if(!s.page.url().startsWith('https://www.douyin.com/'))await s.page.goto(prior.targetUrl,{waitUntil:'commit',timeout:18000});
   await s.snapshot();const inspection=await inspectDouyinAccess(s.page);
   if(inspection.code!=='no_explicit_access_prompt')await onAccessGate({page:s.page,inspection,timeoutMs:manualWaitMs||300000,context:{sessionId:s.id,targetId:s.targetId,contextId:s.contextId}});
   await s.snapshot();const checked=await inspectDouyinAccess(s.page),u=new URL(s.page.url()),expected=new URL(prior.targetUrl);
   if(checked.code!=='no_explicit_access_prompt')throw fail(checked.code);
   if(u.origin+u.pathname!==expected.origin+expected.pathname||!(await s.page.locator('body').innerText({timeout:2500})).trim())throw fail('manual_gate_check_not_ready');
   gateEvents.push({kind:'explicit_gate_recheck_completed',at:new Date().toISOString(),previousCode:prior.code,sessionId:s.id,targetId:s.targetId,contextId:s.contextId,authenticationVerified:false});accessGate=null;gateEpoch++;await persistGate();
  }
 };
 const persistSession=async()=>{if(session)await write(path.join(root,'browser-session.json'),session.record());};
 const getSession=async()=>{
  if(session){await session.snapshot();return session;}
  if(opening)return opening;
  opening=(async()=>{await beforeOpen();session=await openSession({pw,profile,visualOcr:Boolean(visualOcr),headless,...(backgroundWindow?{backgroundWindow:true}:{})});await persistSession();return session;})();
  try{return await opening;}finally{opening=null;}
 };
 const closeSession=async()=>{if(session){await session.close();await persistSession();lastSession=session;session=null;gateEpoch++;await persistGate();}return status();};
 const loadStep=async ref=>{
  if(!runPattern.test(ref?.runId??'')||!stepPattern.test(ref?.key??''))throw fail('步骤引用无效');
  const dir=path.join(root,'runs',ref.runId,'attempts',ref.key),capture=await read(path.join(dir,'goals/capture.json')),
   source=await read(path.join(dir,'source.json')),report=await read(path.join(dir,'result.json'));
  if(hash(capture)!==ref.captureDigest||hash(source)!==ref.sourceDigest||hash(report)!==ref.reportDigest||
   report.goalCaptureDigest!==hash(capture)||report.sourceRunDigest!==hash(source)||report.scope.runId!==ref.runId||
   capture.rows.length>1||capture.rows.some(row=>row.creatorId!==ref.creatorId))throw fail('步骤原始证据摘要或账号不一致');
  return {capture,source,report};
 };
 const verifyCheckpoint=async(id,needDigest,depth=0)=>{
  if(depth>8)throw fail('接续依据链超过验证上限');
  if(!runPattern.test(id))throw fail('接续批次无效');
  const dir=path.join(root,'runs',id),cp=await read(path.join(dir,'checkpoint.json')),
   frozen=await read(path.join(dir,'session-policy.json')),seed=await read(path.join(dir,'discovery-source.json'));
  if(cp.version!=='session-workbench-checkpoint.1'||cp.runId!==id||cp.needDigest!==needDigest||
   hash(seed)!==cp.seedDigest||hash(frozen)!==cp.policyDigest||hash(frozen.need)!==needDigest||
   frozen.policyVersion!=='session-workbench.1'||!Array.isArray(cp.targets)||!cp.targets.length||cp.targets.length>8||
   new Set(cp.targets.map(t=>t.creatorId)).size!==cp.targets.length||
   cp.targets.some(t=>!seed.result.authors.some(a=>a.creatorId===t.creatorId&&!a.accountType.excluded))||
   !Number.isInteger(cp.recoveryUsed)||cp.recoveryUsed<0||cp.recoveryUsed>2||cp.generation>8)
   throw fail('接续依据不完整或版本不一致，请保留原批次并新建搜索');
  const refs=new Map();for(const ref of cp.attempts){if(!cp.targets.some(t=>t.creatorId===ref.creatorId))throw fail('步骤账号不属于冻结目标');const key=ref.runId+'/'+ref.key;if(refs.has(key))throw fail('重复步骤引用');refs.set(key,{ref,...await loadStep(ref)});}
  for(const [creatorId,key]of Object.entries(cp.selected)){if(!refs.has(key)||refs.get(key).ref.creatorId!==creatorId)throw fail('展示步骤不属于此账号');}
  if(new Set(cp.completedIds).size!==cp.completedIds.length||cp.completedIds.some(id=>!complete(refs.get(cp.selected[id])?.capture??{},refs.get(cp.selected[id])?.capture.rows[0])))throw fail('已完成作者的依据不可用');
  if(cp.parent){if(cp.generation<1||cp.parent.generation!==cp.generation||cp.parent.parentRunId===id)throw fail('接续链无效');const parent=await verifyCheckpoint(cp.parent.parentRunId,needDigest,depth+1);if(hash(parent.cp)!==cp.parent.checkpointDigest||parent.cp.generation+1!==cp.generation||parent.cp.policyDigest!==cp.policyDigest||parent.cp.seedDigest!==cp.seedDigest)throw fail('原接续依据已变化');}
  return {cp,frozen,seed};
 };
 const resumeAdapter=async({record})=>{
  let data;try{data=await verifyCheckpoint(record.id,record.needDigest);}catch(e){if(e.code==='ENOENT')throw fail('尚无可接续的账号检查点，请复制需求新建搜索');throw e;}
  if(data.cp.completedIds.length===data.cp.targets.length)throw fail('本批次没有待接续账号，可另建新批次复查');
  if(data.cp.generation>=8)throw fail('本条接续链已达到8次上限，请另建搜索');
  return {parentRunId:record.id,checkpointDigest:hash(data.cp),needDigest:record.needDigest,generation:data.cp.generation+1};
 };
 const adapter=async({id,dir,need,continuation,discoveryPlan=null,signal:userSignal,progress})=>{
  const budget=new AbortController(),signal=AbortSignal.any([userSignal,budget.signal]);
  const timer=createOperationBudget({activeMs:need.maxMinutes*60000,manualMs:manualWaitMs,onExpire:code=>budget.abort(code)});
  let cp,seed,frozen,browser,stoppedReason=null;
  const reason=()=>userSignal.aborted?captureStopReason({signal:userSignal}):budget.signal.aborted?String(budget.signal.reason):null;
  const guard=()=>{timer.check();if(signal.aborted)throw Error(reason());browser?.assertLive();};
  const handleGate=onAccessGate?async details=>{guard();await progress({phase:'awaiting_manual',message:'需要人工处理登录或验证；采集暂停，不自动弹窗',progress:{manualNeeded:true}});await timer.manual(({timeoutMs})=>onAccessGate({...details,taskId:id,context:{sessionId:browser.id,targetId:browser.targetId,contextId:browser.contextId},timeoutMs:Math.max(1,Math.min(details.timeoutMs??300000,300000,timeoutMs))}));guard();await progress({phase:'search_and_works',message:'人工已交还同一会话，继续核查原页面',progress:{manualNeeded:false}});}:undefined;
  const saveCheckpoint=async()=>{cp.updatedAt=new Date().toISOString();await write(path.join(dir,'checkpoint.json'),cp);};
  const attempt=async(target,kind,original=null)=>{
   guard();const key='step_'+String(cp.attempts.filter(r=>r.runId===id).length+1).padStart(3,'0'),attemptDir=path.join(dir,'attempts',key);
   await fs.mkdir(attemptDir,{recursive:true});
   await progress({phase:kind==='recovery'?'recovering':'collecting',message:`${target.name}：${kind==='recovery'?'独立有界复查，保留原失败':'独立采集'}开始`,progress:{currentCreatorId:target.creatorId,currentAttempt:key}});
   const experiment=kind==='original'?experimentForAttempt?.({id,target,key}):null;
   const capture=await collect({targets:[target],out:path.join(attemptDir,'goals'),pw,profile,browserSession:browser,signal,onAccessGate:handleGate,manualWaitMs,
    policy:frozen.policy,visualOcr,navigationLimit:Math.max(0,need.maxNavigations-cp.navigations),observationWindowMs:experiment?0:observationWindowMs,
    readExperiment:experiment??undefined,onProgress:async e=>{
     await persistSession();await progress({phase:kind==='recovery'?'recovering':'collecting',message:`${target.name}：${e.goal}`,progress:{currentCreatorId:target.creatorId,currentAttempt:key,collectionMessage:`${target.name}：${e.goal}；本步骤${e.selected??e.recent??0}条`}});
    }});
   cp.navigations+=capture.navigations;const built=buildCreatorGoalResults({capture,plan:{targets:[target],sourceDigest:hash(seed),runId:id},seed});
   await noteGate(capture.stopReason,{runId:id,targetUrl:'https://www.douyin.com/user/'+target.creatorId});
   built.report.workflowState=capture.state==='completed'?'completed':/login|verification|browser_session/.test(capture.stopReason??'')?'needs_attention':'stopped';built.report.sourceKind='live_browser';
   await write(path.join(attemptDir,'source.json'),built.source);await write(path.join(attemptDir,'result.json'),built.report);
   const evaluation=original?evaluatePageRecovery(original.capture.rows[0],capture.rows[0],{accessStopReason:capture.stopReason}):null;
   const ref={runId:id,key,creatorId:target.creatorId,name:target.name,kind,sourceKind:experimentLabel?'controlled_workbench_experiment':'live_browser',
    experimentApplied:Boolean(experiment),captureDigest:hash(capture),sourceDigest:hash(built.source),reportDigest:hash(built.report),
    state:capture.state,stopReason:capture.stopReason??capture.rows[0]?.recent.stopReason??null,samples:capture.rows[0]?.recent.works.length??0,
    original:original?{runId:original.ref.runId,key:original.ref.key,captureDigest:original.ref.captureDigest}:null,evaluation,
    browserSession:capture.browserSession,paginationEvidence:summarizePaginationEvidence(capture.rows[0]),finishedAt:capture.finishedAt};
   cp.attempts.push(ref);if(!original||evaluation.transportRecovered)cp.selected[target.creatorId]=id+'/'+key;
   if(complete(capture,capture.rows[0])&&(!original||evaluation.transportRecovered)&&!cp.completedIds.includes(target.creatorId))cp.completedIds.push(target.creatorId);
   await saveCheckpoint();await persistSession();
   await progress({phase:'checkpoint_saved',message:`${target.name}：步骤已封存，${ref.samples}条${evaluation?.transportRecovered?'；复查通路恢复，原失败保留':''}`,progress:{completedAuthors:cp.completedIds.length,accounts:cp.targets.length,workObservations:ref.samples,recoveryUsed:cp.recoveryUsed}});
   return {ref,capture};
  };
  try{
   if(need.maxAuthors>8)throw Error('session_author_limit');
   if(continuation){
    const parent=await verifyCheckpoint(continuation.parentRunId,hash(need));
    if(hash(parent.cp)!==continuation.checkpointDigest)throw fail('原检查点已变化，拒绝接续');
    frozen=parent.frozen;seed=parent.seed;
    cp={...structuredClone(parent.cp),runId:id,parent:continuation,generation:continuation.generation,createdAt:new Date().toISOString(),navigations:0,state:'running'};
    await write(path.join(dir,'session-policy.json'),frozen);await write(path.join(dir,'discovery-source.json'),seed);await saveCheckpoint();
   }else{
    frozen={policyVersion:'session-workbench.1',need,policy:{...goalPolicy,...samplingBudget(need),maxContentDetails:Math.min(need.maxWorks,4),contentKeyword:need.rule.groups.at(-1).terms[0]},maximumRecoveryRevisits:2,automaticApiRetries:0,experimentLabel};
    await write(path.join(dir,'session-policy.json'),frozen);
   }
   guard();browser=await getSession();await progress({phase:'session_ready',message:'已取得互斥单浏览器会话；停止采集不自动关闭此会话',progress:{sessionId:browser.id}});
   if(!seed){
    if(discoveryPlan?.mode==='frozen_author')seed=frozenAuthorSeed({plan:discoveryPlan,need,runId:id});
    else
    seed=await search({need,runId:id,profile,playwrightModule:pw,browserSession:browser,signal,discoveryOnly:true,excludeCreatorIds:discoveryPlan?.excludedCreatorIds??[],
     onAccessGate:handleGate,manualWaitMs,
     capture:async(page,name)=>{if(!/^(search_\d+|failed)$/.test(name))return;const folder=path.join(dir,'search-evidence');await fs.mkdir(folder,{recursive:true});await page.screenshot({path:path.join(folder,name+'.png'),timeout:4000});},
     save:async data=>{await write(path.join(dir,'discovery-source.json'),data);await progress({phase:'search_and_works',message:'搜索可见账号，尚未采样作品',progress:{accounts:data.result?.authors.length??0}});}});
    await write(path.join(dir,'discovery-source.json'),seed);
    await persistSession();await noteGate(seed.stopReason,{runId:id,targetUrl:'https://www.douyin.com/search/'+encodeURIComponent(need.keywords[0])});if(seed.state!=='completed'||!seed.result.authors.length)return {state:reason()?'stopped':seed.state,stopReason:reason()??seed.stopReason,sourceKind:experimentLabel?'controlled_workbench_experiment':'live_browser'};
    const targets=seed.result.authors.filter(a=>!a.accountType.excluded).map(a=>({creatorId:a.creatorId,name:a.name}));
    if(!targets.length)return {state:'empty',stopReason:'no_eligible_personal_candidates',sourceKind:'live_browser'};
    cp={version:'session-workbench-checkpoint.1',runId:id,needDigest:hash(need),policyDigest:hash(frozen),seedDigest:hash(seed),targets,
     parent:null,generation:0,createdAt:new Date().toISOString(),attempts:[],selected:{},completedIds:[],recoveryUsed:0,navigations:seed.navigations,state:'running'};
    await saveCheckpoint();
   }
   const previousSession=cp.finalSession??cp.currentSession;cp.currentSession=await browser.snapshot();
   cp.sessionBoundary={mode:continuation?previousSession?.id===browser.id?'same_session_continuation':'new_session_explicit_continuation':'new_search_session',fromSessionId:continuation?previousSession?.id??null:null,toSessionId:browser.id,previousSessionLost:Boolean(continuation&&previousSession?.bad),at:new Date().toISOString(),oldRequestsResumed:false};await saveCheckpoint();
   for(const target of cp.targets){
    if(cp.completedIds.includes(target.creatorId))continue;
    const original=await attempt(target,'original');guard();
    const decision=planNaturalPageRecovery(original.capture.rows[0],{used:cp.recoveryUsed,maximum:2,accessStopReason:original.capture.stopReason});
    if(decision.allowed&&cp.navigations<need.maxNavigations){cp.recoveryUsed++;await saveCheckpoint();await attempt(target,'recovery',original);guard();}
    const stop=original.capture.stopReason;
    if(/login|verification|session_lost|identity_changed/.test(stop??''))throw Error(stop);
   }
  }catch(e){stoppedReason=reason()??e.message;}
  finally{timer.dispose();}
  if(!cp)return {state:reason()?'stopped':'failed',stopReason:stoppedReason??'no_checkpoint',sourceKind:'live_browser'};
  cp.state=reason()?'stopped':stoppedReason?/login|verification|browser_session/.test(stoppedReason)?'needs_attention':'failed':cp.completedIds.length===cp.targets.length?'completed':'needs_attention';
  cp.stopReason=reason()??stoppedReason??(cp.state==='completed'?'session_collection_finished':'unresolved_collection_evidence');
  cp.finishedAt=new Date().toISOString();if(browser)cp.finalSession=browser.record();await saveCheckpoint();
  const selected=[];for(const target of cp.targets){const key=cp.selected[target.creatorId],ref=cp.attempts.find(r=>r.runId+'/'+r.key===key);if(ref)selected.push({ref,...await loadStep(ref)});}
  const capture={version:'creator-goal-capture.1',sourceKind:'live_browser',derivedCapture:true,derivation:'selected_immutable_steps_not_metric_summation',
   policy:frozen.policy,rows:selected.flatMap(s=>s.capture.rows),sourceCaptures:selected.map(s=>({runId:s.ref.runId,key:s.ref.key,digest:s.ref.captureDigest})),
   samplingOutcomes:selected.map(s=>({creatorId:s.ref.creatorId,stopReason:s.capture.stopReason??null,asOf:s.capture.updatedAt})),
   startedAt:cp.createdAt,updatedAt:cp.finishedAt,finishedAt:cp.finishedAt,state:cp.state==='completed'?'completed':'partial',stopReason:cp.stopReason,
   navigations:cp.navigations,browserSession:cp.finalSession??null,paidCalls:0,businessWrites:0};
  await fs.mkdir(path.join(dir,'goals'),{recursive:true});await write(path.join(dir,'goals/capture.json'),capture);
  const {source,report}=buildCreatorGoalResults({capture,plan:{targets:cp.targets,sourceDigest:hash(seed),runId:id},seed});
  report.workflowState=cp.state;report.discoverySeeds=continuation?'frozen_parent_search_continuation':seed.discoveryOrigin?'frozen_discovery_page_author':seed.sourceKind==='live_browser'?'fresh_user_search':'saved_public_identity_recheck';report.sourceKind='live_browser';
  report.sessionWorkflow={version:'session-workbench-ledger.1',checkpointDigest:hash(cp),runId:id,parent:cp.parent,generation:cp.generation,
   attempts:cp.attempts,selected:cp.selected,completedIds:cp.completedIds,pendingIds:cp.targets.filter(t=>!cp.completedIds.includes(t.creatorId)).map(t=>t.creatorId),
   recoveryUsed:cp.recoveryUsed,maximumRecoveryRevisits:2,currentSession:cp.finalSession,sessionBoundary:cp.sessionBoundary,accessGateAtFinish:accessGate?structuredClone(accessGate):null,experimentLabel,
   inheritsSavedAuthors:cp.attempts.some(r=>r.runId!==id),originalFailuresPreserved:true,automaticApiRetries:0};
  await write(path.join(dir,'source.json'),source);await saveDiscoveryRunArtifacts(dir,report);return {state:cp.state,stopReason:cp.stopReason,sourceKind:experimentLabel?'controlled_workbench_experiment':'live_browser',report};
 };
 const verifyWorkflowResult=async({id,dir,report})=>{
  if(!report.sessionWorkflow)return;
  const source=await read(path.join(dir,'source.json'));if(hash(source)!==report.sourceRunDigest||source.scope.runId!==id||report.scope.runId!==id)throw fail('会话结果来源与批次不一致');
  const {cp}=await verifyCheckpoint(id,hash((await read(path.join(dir,'session-policy.json'))).need));
  if(hash(cp)!==report.sessionWorkflow.checkpointDigest||hash(cp.attempts)!==hash(report.sessionWorkflow.attempts)||hash(cp.selected)!==hash(report.sessionWorkflow.selected))throw fail('会话结果与检查点不一致');
  const capture=await read(path.join(dir,'goals/capture.json')),rows=[],outcomes=[];
  for(const t of cp.targets){const ref=cp.attempts.find(r=>r.runId+'/'+r.key===cp.selected[t.creatorId]);if(ref){const raw=(await loadStep(ref)).capture;rows.push(...raw.rows);outcomes.push({creatorId:ref.creatorId,stopReason:raw.stopReason??null,asOf:raw.updatedAt});}}
  if(capture.samplingOutcomes&&hash(capture.samplingOutcomes)!==hash(outcomes))throw fail('采样范围的停止依据与原始步骤不一致');
  if(hash(rows)!==hash(capture.rows)||hash(capture)!==report.goalCaptureDigest)throw fail('聚合结果与原始步骤不一致');
 };
 const attemptResult=async({id,dir,key})=>{
  if(!stepPattern.test(key))throw fail('步骤编号无效');
  const cp=await read(path.join(dir,'checkpoint.json')),ref=cp.attempts.find(r=>r.runId===id&&r.key===key);
  if(!ref)throw Object.assign(Error('步骤不存在'),{status:404});const data=await loadStep(ref);return {...data,ref};
 };
 const reviewFailure=async({record,dir})=>{
  if(record.state!=='failed')return null;
  let source;try{source=await read(path.join(dir,'discovery-source.json'));}catch(e){if(e.code==='ENOENT')return null;throw e;}
  if(source.scope?.runId!==record.id||source.needDigest!==record.needDigest||!source.failurePage?.visibleText)return null;
  const code=classifyDouyinAccess(source.failurePage.visibleText);if(code==='no_explicit_access_prompt')return null;
  return {code,sourceKind:'saved_failure_page_posthoc_review',sourceDigest:hash(source),runId:record.id,observedAt:source.finishedAt??null,
   originalStateUnchanged:true,currentGateVerified:false,hasAuthorCheckpoint:false};
 };
 const searchRestartInfo=async({record,dir})=>{
  if(!['failed','needs_attention','stopped'].includes(record.state))return {eligible:false,reason:'not_failed_search'};
  try{await fs.access(path.join(dir,'checkpoint.json'));return {eligible:false,reason:'use_existing_author_continuation'};}catch(e){if(e.code!=='ENOENT')throw e;}
  let source;try{source=await read(path.join(dir,'discovery-source.json'));}catch(e){if(e.code==='ENOENT')return {eligible:false,reason:'no_search_source'};throw e;}
  if(source.scope?.runId!==record.id||source.needDigest!==record.needDigest)return {eligible:false,reason:'source_scope_mismatch'};
  const code=['login_prompt','security_verification_required'].includes(source.stopReason)?source.stopReason:classifyDouyinAccess(source.failurePage?.visibleText??'');
  return code==='no_explicit_access_prompt'?{eligible:false,reason:'not_gate_failure'}:{eligible:true,reason:'new_search_required_no_author_checkpoint',sourceDigest:hash(source),needDigest:record.needDigest,gateCode:code};
 };
 const prepareRestartSearch=async({record,dir,input})=>{
  const info=await searchRestartInfo({record,dir});if(!info.eligible)throw fail('此批次不适用关联重搜；有账号检查点时请使用接续');
  const check=checkState();if(!check.valid||check.receipt.id!==input.checkId)throw fail('现场核查回执不可用或已过期，请先处理登录窗口并重新核查');
  if(input.needDigest!==info.needDigest||input.sourceDigest!==info.sourceDigest)throw fail('原需求或来源版本不一致，请重新打开批次');
  return {parentRunId:record.id,needDigest:info.needDigest,sourceDigest:info.sourceDigest,checkId:check.receipt.id,sessionId:check.receipt.sessionId,checkExpiresAt:check.receipt.expiresAt,authenticationVerified:false,mode:'fresh_search_not_old_request_resume'};
 };
 const loginAdapter=async({signal,onReady})=>{
  if(headless)throw fail('silent_browser_requires_explicit_manual_takeover');
  const s=await getSession(),lease=await s.borrow();
  let cancelled,loss,readiness;
  try{if(signal.aborted)return;
   const current=lease.page.url();if(!accessGate||!current.startsWith('https://www.douyin.com/'))await lease.page.goto(accessGate?.targetUrl??'https://www.douyin.com/',{waitUntil:'commit',timeout:18000}).catch(()=>{});
   await s.snapshot();onReady();
   await new Promise((resolve,reject)=>{cancelled=resolve;loss=()=>reject(Error('browser_session_lost_no_automatic_restart'));if(s.lostSignal?.aborted)loss();else if(signal.aborted)resolve();else{signal.addEventListener('abort',cancelled,{once:true});s.lostSignal?.addEventListener('abort',loss,{once:true});}});
   if(signal.reason!=='manual_operation_end')throw Error('manual_gate_check_not_ready');
   readiness=await waitForEvidence({signal:s.lostSignal,guard:()=>s.assertLive(),timeoutMs:6000,intervalMs:400,stableSamples:3,read:async()=>{const inspection=await inspectDouyinAccess(lease.page),text=await lease.page.locator('body').innerText({timeout:2500});return {...inspection,bodyReady:text.trim().length>=20,documentReady:typeof lease.page.evaluate==='function'?await lease.page.evaluate(()=>document.readyState):'complete'};},ready:r=>r.code!=='no_explicit_access_prompt'||r.bodyReady&&['interactive','complete'].includes(r.documentReady)&&r.location?.startsWith('https://www.douyin.com/'),key:r=>r.location+'|'+r.code});
   await s.snapshot();const inspection=readiness.snapshot,code=inspection?.code??'no_explicit_access_prompt';
   if(code!=='no_explicit_access_prompt'){await noteGate(code,{targetUrl:lease.page.url()});throw Error(code);}
   if(readiness.state!=='ready')throw Error('manual_gate_check_not_ready');
   gateEvents.push({kind:'manual_operation_ended_gate_not_visible',at:new Date().toISOString(),previousCode:accessGate?.code??null,sessionId:s.id,authenticationVerified:false});accessGate=null;gateEpoch++;await persistGate();
   const checkedAt=new Date().toISOString();manualChecks.push({version:'manual-gate-check.1',id:randomUUID(),state:'gate_not_observed',sessionId:s.id,targetId:s.targetId,contextId:s.contextId,gateEpoch,checkedAt,expiresAt:new Date(Date.parse(checkedAt)+manualCheckLifetimeMs).toISOString(),readiness,authenticationVerified:false,operatorIdentityVerified:false});await write(path.join(root,'manual-checks.json'),{version:'manual-gate-checks.1',receipts:manualChecks});
  }catch(e){if(signal.reason==='manual_operation_end'||s.lostSignal?.aborted){const checkedAt=new Date().toISOString();manualChecks.push({version:'manual-gate-check.1',id:randomUUID(),state:s.lostSignal?.aborted?'session_lost':['login_prompt','security_verification_required'].includes(e.message)?'blocked':'not_ready',sessionId:s.id,targetId:s.targetId,contextId:s.contextId,gateEpoch,checkedAt,expiresAt:checkedAt,readiness:readiness??null,authenticationVerified:false,operatorIdentityVerified:false});await write(path.join(root,'manual-checks.json'),{version:'manual-gate-checks.1',receipts:manualChecks});}throw e;}finally{if(cancelled)signal.removeEventListener('abort',cancelled);if(loss)s.lostSignal?.removeEventListener('abort',loss);s.release(lease);await persistSession();}
 };
 return {adapter,resumeAdapter,loginAdapter,workflowStatus:status,closeWorkflow:closeSession,closeSession,verifyWorkflowResult,attemptResult,initializeWorkflow,beforeRun,reviewFailure,searchRestartInfo,prepareRestartSearch,getOwnedSession:getSession,supportedSampleTargets:[20,40,80]};
}
