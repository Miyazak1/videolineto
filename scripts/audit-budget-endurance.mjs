import {hash} from '../src/discovery/candidates.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--out-file','--goal-id']),m=loadIsolation(o['--isolation-manifest']);
if(m.runId!=='durable-chat-live-20261208-03'||!within(o['--out-file'],m.reportsRoot))throw Error('explicit endurance scope required');
const cfg=JSON.parse(await fs.readFile(path.join(m.runRoot,'worker/runtime-config.json'),'utf8')),config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),captures=[],sources=[],statuses=[];
for(const name of await fs.readdir(path.join(cfg.dataRoot,'runs')).catch(()=>[])){
 if(!/^run_[a-f0-9]{32}$/.test(name))continue;const dir=path.join(cfg.dataRoot,'runs',name);statuses.push(await read(path.join(dir,'status.json')));
 for(const key of await fs.readdir(path.join(dir,'attempts')).catch(()=>[])){
  if(!/^step_\d{3}$/.test(key))continue;try{const r=await read(path.join(dir,'attempts',key,'goals/capture.json'));captures.push({runId:name,key,capture:r});}catch(e){if(e.code!=='ENOENT')throw e;}
 }
}
for(const name of await fs.readdir(path.join(cfg.dataRoot,'discovery-attempts')).catch(()=>[])){
 if(!/^run_[a-f0-9]{32}$/.test(name))continue;try{sources.push({runId:name,source:await read(path.join(cfg.dataRoot,'discovery-attempts',name,'source.json'))});}catch(e){if(e.code!=='ENOENT')throw e;}
}
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const goalId=o['--goal-id']??'target_3c6ce605ed434abc885bdae25ef0eed3';if(!/^target_[a-f0-9]{32}$/.test(goalId))throw Error('explicit goal required');
 const childIds=new Set(statuses.filter(s=>s.discoveryPlan?.goalId===goalId).map(s=>s.id));
 // Continuations retain their parent binding rather than discoveryPlan. Include
 // only verified descendants, so their actual time is neither lost nor mixed
 // with another goal; selected observations still remain one row per creator.
 const byId=new Map(statuses.map(s=>[s.id,s]));let expanded=true;
 while(expanded){expanded=false;for(const s of statuses){if(childIds.has(s.id)||!childIds.has(s.continuation?.parentRunId))continue;const parent=byId.get(s.continuation.parentRunId);if(s.needDigest!==parent.needDigest||!s.submission?.scopeKey||s.submission.scopeKey!==parent.submission?.scopeKey)throw Error('continued author audit binding differs');childIds.add(s.id);expanded=true;}}
 const sourceIds=new Set(db.prepare('SELECT s.id,a.generation FROM steps s JOIN attempts a ON a.step=s.id WHERE s.goal=?').all(goalId).map(a=>'run_'+hash({step:a.id,generation:a.generation}).slice(0,32)));
 const selectedSources=sources.filter(x=>sourceIds.has(x.runId)),selectedCaptures=captures.filter(x=>childIds.has(x.runId));
 const goals=db.prepare('SELECT id,state,authorization,revision,reason,connector,digest,contract,checkpoint FROM goals WHERE id=?').all(goalId),events=db.prepare('SELECT kind,at,detail FROM events WHERE goal=? ORDER BY id').all(goalId).map(e=>({...e,detail:JSON.parse(e.detail)}));
 const workerBudgets=events.filter(e=>e.kind==='step_budget_recorded').map(e=>{
  const d=e.detail,a=db.prepare('SELECT a.epoch,a.worker,s.goal FROM attempts a JOIN steps s ON s.id=a.step WHERE a.step=? AND a.generation=?').get(d.stepId,d.generation);
  if(!a||a.goal!==goalId||a.epoch!==d.epoch||a.worker!==d.workerId||d.criteriaDigest!==goals[0]?.digest||d.version!=='worker-attempt-budget.1')throw Error('worker budget attempt binding differs');
  if(!['activeLimitMs','manualLimitMs','activeUsedMs','manualUsedMs'].every(k=>Number.isFinite(d.budget?.[k])&&d.budget[k]>=0)||d.budget.activeUsedMs>d.budget.activeLimitMs||d.budget.manualUsedMs>d.budget.manualLimitMs)throw Error('worker budget measurement invalid');
  return {...d,recordedAt:new Date(e.at).toISOString()};
 });
 const accepted=db.prepare('SELECT c.creator,c.assessment,o.row FROM candidates c JOIN observations o ON c.observation=o.id WHERE c.goal=?').all(goalId);
 for(const g of goals){g.criteria=JSON.parse(g.contract);g.checkpoint=JSON.parse(g.checkpoint);delete g.contract;if(g.digest!==hash({contract:g.criteria,connector:g.connector}))throw Error('goal criteria changed');}
 const rows=accepted.map(x=>{const r=JSON.parse(x.row),s=r.statisticsByType?.video;return {creatorId:x.creator,name:r.name,assessment:x.assessment,ownership:r.ownership?.state,content:r.content?.state,samples:s?.sampleCount??0,coverage:s?Object.fromEntries(['likes','comments','favorites','shares'].map(k=>[k,{valid:s.metrics[k].validCount,missing:s.metrics[k].missingCount}])):null,diagnostics:r.collectionDiagnostics??null};});
 const completed=selectedCaptures.filter(x=>x.capture.finishedAt),timings=[...selectedSources.map(x=>({kind:'search',runId:x.runId,r:x.source})),...completed.map(x=>({kind:'author',runId:x.runId,key:x.key,r:x.capture}))].map(({r,...x})=>({...x,browserSessionId:r.browserSession?.id??null,state:r.state,stopReason:r.stopReason??null,startedAt:r.startedAt,finishedAt:r.finishedAt,wallMs:r.finishedAt?Date.parse(r.finishedAt)-Date.parse(r.startedAt):null,budget:r.timeBudget??null}));
 const browser=await read(path.join(cfg.dataRoot,'browser-session.json')),sessions=[...new Set(selectedCaptures.map(x=>x.capture.browserSession?.id).filter(Boolean))];
 const intervals=timings.filter(t=>t.wallMs!==null).map(t=>[Date.parse(t.startedAt),Date.parse(t.finishedAt)]).sort((a,b)=>a[0]-b[0]);let activeUnionMs=0,end=null;for(const [a,b]of intervals){activeUnionMs+=Math.max(0,b-Math.max(a,end??a));end=Math.max(end??b,b);}
 const segments=[...new Set(timings.map(t=>t.browserSessionId).filter(Boolean))].map(id=>{const ts=timings.filter(t=>t.browserSessionId===id&&t.wallMs!==null);return {browserSessionId:id,operations:ts.length,startedAt:ts.map(t=>t.startedAt).sort()[0],finishedAt:ts.map(t=>t.finishedAt).sort().at(-1),measuredActiveMs:ts.reduce((n,t)=>n+(t.budget?.activeUsedMs??0),0),measuredManualMs:ts.reduce((n,t)=>n+(t.budget?.manualUsedMs??0),0)};});
 const report={version:'budget-endurance-audit.2',observedAt:new Date().toISOString(),goals,rows,accountCount:rows.length,sampledAccounts:rows.filter(r=>r.samples>0).length,videoSamples:rows.reduce((n,r)=>n+r.samples,0),metricCoverage:Object.fromEntries(['likes','comments','favorites','shares'].map(k=>[k,{valid:rows.reduce((n,r)=>n+(r.coverage?.[k].valid??0),0),missing:rows.reduce((n,r)=>n+(r.coverage?.[k].missing??0),0)}])),timings,segments,wallOperationIntervalUnionMs:activeUnionMs,measuredActiveMs:timings.reduce((n,t)=>n+(t.budget?.activeUsedMs??0),0),manualWaitMs:timings.reduce((n,t)=>n+(t.budget?.manualUsedMs??0),0),browser:{...browser,events:undefined},observedCaptureSessionIds:sessions,searchAttempts:selectedSources.map(x=>({runId:x.runId,state:x.source.state,stopReason:x.source.stopReason,position:x.source.discoveryPageNavigation})),events,childStates:statuses.filter(s=>childIds.has(s.id)).map(s=>({id:s.id,state:s.state,stopReason:s.stopReason,continuation:s.continuation??null})),boundary:'read_only_real_platform; wall operation intervals include human wait; only measuredActiveMs is collection time; contexts must not be combined into continuous acceptance; sampled account counts do not imply qualified people'};
 // beforeRun can wait on a persisted gate before a search source.json exists.
 // Missing worker-level receipts must never be reported as zero human waiting.
 report.workerBudgetReceipts=workerBudgets;
 report.budgetCoverage={scope:'saved capture budgets plus separately listed worker attempt budgets when present; nested clocks must never be summed',workerPreflightBudgetPersisted:workerBudgets.length>0,workerAttemptsWithReceipts:workerBudgets.length,zeroCaptureManualTimeProvesNoHumanWait:false,continuousAcceptanceRequiresRawReceiptsAndOperatorEventAudit:true};
 await fs.writeFile(o['--out-file'],JSON.stringify(report,null,2));console.log(JSON.stringify({goals,accounts:report.accountCount,sampledAccounts:report.sampledAccounts,videos:report.videoSamples,metrics:report.metricCoverage,wallOperationMinutes:activeUnionMs/60000,actualCollectionMinutes:report.measuredActiveMs/60000,segments,manualWaitMs:report.manualWaitMs,budgetCoverage:report.budgetCoverage,browserSessions:segments.length,authorCaptureBrowserSessions:sessions.length,searchAttempts:report.searchAttempts}));
}finally{db.close();}
