import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
import {auditManualRecovery,auditWorkerManualRecovery,auditPostManualContinuity,assertNoOperatorInterruptions} from './lib/manual-recovery-audit.mjs';

const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--goal-id','--browser-session-id','--endurance-ref','--samples-ref','--out-file','--segment-start','--min-active-ms','--manual-diagnostics-root']);
const m=loadIsolation(o['--isolation-manifest']);
for(const key of ['--endurance-ref','--samples-ref','--out-file'])assert(within(o[key],m.reportsRoot),'explicit evidence scope');
assert(/^target_[a-f0-9]{32}$/.test(o['--goal-id']));
assert(/^[a-f0-9-]{36}$/.test(o['--browser-session-id']));
const read=async file=>JSON.parse(await fs.readFile(file,'utf8'));
const config=await read(path.join(m.runRoot,'chat-config.json'));
const adapter=await read(path.join(m.runRoot,'worker/runtime-config.json'));
const end=await read(o['--endurance-ref']),samples=await read(o['--samples-ref']);
const goalId=o['--goal-id'],browserId=o['--browser-session-id'];
const segmentStart=o['--segment-start']===undefined?0:Date.parse(o['--segment-start']);
const minActiveMs=Number(o['--min-active-ms']??900000);
assert(Number.isFinite(segmentStart)&&segmentStart>=0,'valid explicit segment start');
assert(Number.isSafeInteger(minActiveMs)&&minActiveMs>=900000&&minActiveMs<=7200000,'bounded actual collection threshold');
assert.equal(end.version,'budget-endurance-audit.2');
assert.equal(end.goals.length,1);assert.equal(end.goals[0].id,goalId);
assert.equal(samples.goals.length,1);assert.equal(samples.goals[0].id,goalId);
assert.equal(end.goals[0].state,'paused');
const pause=end.events.filter(e=>e.kind==='user_pause').at(-1);assert(pause);
assert(pause.at>=segmentStart,'pause must follow the selected segment');
const steps=end.timings.filter(t=>t.browserSessionId===browserId&&t.finishedAt&&Date.parse(t.startedAt)>=segmentStart&&Date.parse(t.finishedAt)<=pause.at).sort((a,b)=>Date.parse(a.startedAt)-Date.parse(b.startedAt));
assert(steps.length>0);
let activeMs=0,manualMs=0,largestGapMs=0;const authors=new Set(),observedSamples=new Set(),receipts=[];
for(const [i,t] of steps.entries()){
 assert(/^run_[a-f0-9]{32}$/.test(t.runId));
 const file=t.kind==='search'?path.join(adapter.dataRoot,'discovery-attempts',t.runId,'source.json'):path.join(adapter.dataRoot,'runs',t.runId,'attempts',t.key,'goals','capture.json');
 assert(within(file,adapter.dataRoot));const r=await read(file);
 assert.equal(r.sourceKind,'live_browser');assert.equal(r.browserSession.id,browserId);
 assert.equal(r.browserSession.contextId,end.browser.contextId);assert.equal(r.browserSession.targetId,end.browser.targetId);
 assert.equal(r.startedAt,t.startedAt);assert.equal(r.finishedAt,t.finishedAt);
 assert.equal(r.timeBudget.activeUsedMs,t.budget.activeUsedMs);assert.equal(r.timeBudget.manualUsedMs,t.budget.manualUsedMs);
 activeMs+=r.timeBudget.activeUsedMs;manualMs+=r.timeBudget.manualUsedMs;
 if(i){assert(Date.parse(t.startedAt)>=Date.parse(steps[i-1].finishedAt),'operations must be serial');largestGapMs=Math.max(largestGapMs,Date.parse(t.startedAt)-Date.parse(steps[i-1].finishedAt));}
 for(const row of r.rows??[]){authors.add(row.creatorId);if((row.recent?.works??[]).some(w=>w.workType==='video'))observedSamples.add(row.creatorId);}
 receipts.push({kind:t.kind,runId:t.runId,step:t.key??null,stopReason:r.stopReason??null});
}
const accepted=samples.samples.filter(s=>authors.has(s.creatorId)),sampled=accepted.filter(s=>s.sampleCount>0&&observedSamples.has(s.creatorId));
assert(activeMs>=minActiveMs,'selected segment must meet the actual collection threshold');
let manualRecovery=null,postManualContinuity=null;
const captureManualMs=manualMs,workerReceipts=(end.workerBudgetReceipts??[]).filter(r=>Date.parse(r.startedAt)>=segmentStart&&Date.parse(r.finishedAt)<=pause.at);
const workerManualMs=workerReceipts.reduce((n,r)=>n+r.budget.manualUsedMs,0),manualWindowStart=workerManualMs>0?Math.min(...workerReceipts.map(r=>Date.parse(r.startedAt))):Date.parse(steps[0].startedAt);
if(manualMs>0||workerManualMs>0){
 const root=o['--manual-diagnostics-root'];assert(root&&within(root,adapter.dataRoot),'explicit bound manual diagnostics required');const gateRecords=[];
 for(const name of await fs.readdir(root)){
  if(!/^[a-f0-9-]{36}\.jsonl$/.test(name))continue;
  const file=path.join(root,name),raw=await fs.readFile(file,'utf8'),events=raw.trim().split('\n').map(line=>JSON.parse(line)),start=events.find(e=>e.kind==='gate_started');
  if(start?.context?.sessionId!==browserId||Date.parse(start.at)<manualWindowStart||Date.parse(start.at)>Date.parse(steps.at(-1).finishedAt))continue;
  gateRecords.push({file,evidenceDigest:hash(raw),events});
 }
 const input={steps,gateRecords,browser:end.browser,goalTaskId:'run_'+hash(goalId).slice(0,32)};
 manualRecovery=workerManualMs>0?auditWorkerManualRecovery({...input,workerReceipts}):auditManualRecovery(input);
 assert.equal(manualRecovery.manualMs,workerManualMs>0?workerManualMs:manualMs);manualMs=manualRecovery.manualMs;
 postManualContinuity=auditPostManualContinuity({steps,manualRecovery,minActiveMs});
}
assert(accepted.length>=20,'expanded real author observations');assert(sampled.length>=12,'at least twelve sampled real authors');
assert.equal(end.browser.id,browserId);assert.equal(end.browser.headless,true);assert.equal(end.browser.launchCount,1);assert.equal(end.browser.automaticRestarts,0);assert.equal(end.browser.bad,false);assert.equal(end.browser.closed,false);assert.equal(end.browser.activeLeaseId,null);assert.equal(end.browser.borrowCount,end.browser.releaseCount);
assertNoOperatorInterruptions(end.events,manualWindowStart,Date.parse(steps.at(-1).finishedAt));
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const g=db.prepare('SELECT state,revision FROM goals WHERE id=?').get(goalId);assert.equal(g.state,'paused');
 const originalBudgets=new Set(db.prepare("SELECT detail FROM events WHERE goal=? AND kind='step_budget_recorded'").all(goalId).map(e=>hash(JSON.parse(e.detail))));
 for(const receipt of workerReceipts){const {recordedAt,...original}=receipt;assert(originalBudgets.has(hash(original)),'worker budget must match its original database event');const attempt=db.prepare('SELECT a.epoch,a.worker,s.goal FROM attempts a JOIN steps s ON s.id=a.step WHERE a.step=? AND a.generation=?').get(receipt.stepId,receipt.generation);assert.equal(attempt?.goal,goalId);assert.equal(attempt.epoch,receipt.epoch);assert.equal(attempt.worker,receipt.workerId);assert.equal(receipt.criteriaDigest,end.goals[0].digest);}
 for(const s of samples.samples){const row=db.prepare('SELECT o.row,o.digest FROM candidates c JOIN observations o ON c.observation=o.id WHERE c.goal=? AND c.creator=?').get(goalId,s.creatorId);assert(row);assert.equal(row.digest,s.evidenceDigest);assert.equal(hash(JSON.parse(row.row)),s.evidenceDigest);assert.equal(s.shortlistConfirmed,false);assert.equal(s.invisiblePlaysUsed,false);}
 const old=db.prepare('SELECT state,revision FROM goals WHERE id=?').get('target_3c6ce605ed434abc885bdae25ef0eed3');assert.equal(old.state,'paused');assert.equal(old.revision,72);
 const result={observedAt:new Date().toISOString(),status:'continuous_collection_passed_manual_return_still_unverified',goalId,goalState:g,browserId,contextId:end.browser.contextId,targetId:end.browser.targetId,segmentStart:o['--segment-start']??null,minActiveMs,activeMs,manualMs,wallStart:steps[0].startedAt,wallFinish:steps.at(-1).finishedAt,largestGapMs,operations:steps.length,acceptedNewAuthors:accepted.length,sampledNewAuthors:sampled.length,newVideoSamples:accepted.reduce((n,s)=>n+s.sampleCount,0),totalAccounts:end.accountCount,totalVideos:end.videoSamples,metricCoverage:end.metricCoverage,receipts,otherPausedGoal:old,notVerified:['same-page continuation after the user clears a fresh platform challenge','1000 qualified creators or 8/24-hour stability'],source:'actual saved raw browser captures; no platform or model requests from this audit'};
 if(manualRecovery){result.status='continuous_collection_and_same_page_manual_return_passed';result.manualRecovery=manualRecovery;result.postManualContinuity=postManualContinuity;result.captureManualMs=captureManualMs;result.workerManualMs=workerManualMs;result.manualClocksAreNestedNotSummed=true;result.notVerified=result.notVerified.filter(s=>s!=='same-page continuation after the user clears a fresh platform challenge');}
 await fs.writeFile(o['--out-file'],JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));
}finally{db.close();}
