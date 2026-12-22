import assert from 'node:assert/strict';

export function assertNoOperatorInterruptions(events,start,finish){
 assert(!events.some(e=>['user_pause','user_resume','user_cancel','user_revoke'].includes(e.kind)&&e.at>=start&&e.at<finish),'no operator interruption inside the verified segment');
}

// Diagnostic windows substantiate capture budgets, never replace them or add
// human waiting to actual collection. All inputs are already saved evidence.
export function auditManualRecovery({steps,gateRecords,browser,goalTaskId}){
 const windows=gateRecords.map(record=>{
  const events=record.events,start=events.find(e=>e.kind==='gate_started'),end=events.find(e=>e.kind==='gate_ended');
  assert(start&&end&&events.some(e=>e.kind==='diagnostic_end'),'complete original manual diagnostic required');
  assert.equal(start.taskId,goalTaskId);assert.equal(start.context?.sessionId,browser.id);assert.equal(start.context?.contextId,browser.contextId);assert.equal(start.context?.targetId,browser.targetId);
  assert.equal(end.outcome,'human_returned_control','expired or stopped human gates are not successful recovery');assert.equal(end.pointerDown,false);
  const begin=Date.parse(start.at),finish=Date.parse(end.at);assert(Number.isFinite(begin)&&Number.isFinite(finish)&&finish>begin);
  assert(events.some(e=>e.kind==='human_activated'&&Date.parse(e.at)>=begin&&Date.parse(e.at)<=finish));
  assert(events.some(e=>e.kind==='continue_requested'&&Date.parse(e.at)>=begin&&Date.parse(e.at)<=finish));
  return{gateId:start.gateId,begin,finish,wallMs:finish-begin,file:record.file,evidenceDigest:record.evidenceDigest};
 });
 const used=new Set();let manualMs=0;
 for(const step of steps){
  const budget=step.budget;assert(Number.isFinite(budget?.manualUsedMs)&&budget.manualUsedMs>=0);
  const matching=windows.filter(w=>w.begin>=Date.parse(step.startedAt)&&w.finish<=Date.parse(step.finishedAt));
  if(!budget.manualUsedMs){assert.equal(matching.length,0,'unaccounted preflight human wait cannot prove recovery');continue;}
  assert(budget.manualLimitMs>0&&budget.manualUsedMs<=budget.manualLimitMs);assert.equal(budget.expired,null);assert(matching.length>0,'capture human budget requires matching same-page diagnostics');
  const wall=matching.reduce((n,w)=>n+w.wallMs,0);assert(Math.abs(wall-budget.manualUsedMs)<=1000,'manual diagnostic duration and capture budget differ');
  for(const w of matching){assert(!used.has(w.gateId),'manual evidence cannot be counted twice');used.add(w.gateId);}
  manualMs+=budget.manualUsedMs;
 }
 assert.equal(used.size,windows.length,'every selected manual gate must bind to a capture');assert(windows.length>0,'at least one actual human return required');
 return{passed:true,manualMs,gates:windows.map(({begin,finish,...w})=>({...w,startedAt:new Date(begin).toISOString(),finishedAt:new Date(finish).toISOString()})),boundary:'same-page human return substantiated by raw diagnostics and separately measured capture budgets; no manual time added to collection'};
}

// Worker receipts cover beforeRun gates that precede the first capture. They
// are an outer clock, never an additional amount to add to capture budgets.
// The caller must verify these immutable receipts against the attempt database.
export function auditWorkerManualRecovery({workerReceipts,steps,...context}){
 assert(workerReceipts.length>0,'original worker receipts required');const keys=new Set();
 for(const r of workerReceipts){
  assert.equal(r.version,'worker-attempt-budget.1');assert.equal(r.attemptDisposition,'committed','interrupted or fenced worker attempts cannot prove successful recovery');
  assert.equal(r.budget.expired,null);const key=r.stepId+':'+r.generation;assert(!keys.has(key),'duplicate worker budget receipt');keys.add(key);
  assert(Number.isFinite(Date.parse(r.startedAt))&&Date.parse(r.finishedAt)>=Date.parse(r.startedAt));
  if(r.budget.manualUsedMs>0)assert(steps.some(s=>Date.parse(s.startedAt)>=Date.parse(r.startedAt)&&Date.parse(s.finishedAt)<=Date.parse(r.finishedAt)),'worker wait requires a completed raw capture from the same execution window');
 }
 const result=auditManualRecovery({steps:workerReceipts, ...context});
 for(const s of steps.filter(s=>s.budget?.manualUsedMs>0)){
  const owners=workerReceipts.filter(r=>Date.parse(s.startedAt)>=Date.parse(r.startedAt)&&Date.parse(s.finishedAt)<=Date.parse(r.finishedAt));assert.equal(owners.length,1,'capture must have one outer worker budget');
  assert(owners[0].budget.manualUsedMs+1000>=s.budget.manualUsedMs,'nested capture wait exceeds its worker wait');
 }
 for(const gate of result.gates){
  const owners=workerReceipts.filter(r=>Date.parse(gate.startedAt)>=Date.parse(r.startedAt)&&Date.parse(gate.finishedAt)<=Date.parse(r.finishedAt));assert.equal(owners.length,1,'human gate must bind one worker attempt');
  const owner=owners[0];assert(steps.some(s=>Date.parse(s.startedAt)>=Date.parse(owner.startedAt)&&Date.parse(s.finishedAt)<=Date.parse(owner.finishedAt)&&Date.parse(s.finishedAt)>=Date.parse(gate.finishedAt)),'human return must precede captured continuation in its own worker attempt');
 }
 return {...result,budgetBasis:'worker attempt budgets; capture budgets are nested and not added'};
}

export function auditPostManualContinuity({steps,manualRecovery,minActiveMs}){
 assert(Number.isFinite(minActiveMs)&&minActiveMs>0);assert(manualRecovery.gates.length>0);
 const returnedAt=Math.max(...manualRecovery.gates.map(g=>Date.parse(g.finishedAt)));assert(Number.isFinite(returnedAt));
 const post=steps.filter(s=>Date.parse(s.startedAt)>=returnedAt);assert(post.length>0,'raw collection must continue after human return');
 const activeMs=post.reduce((n,s)=>{assert(Number.isFinite(s.budget?.activeUsedMs)&&s.budget.activeUsedMs>=0);return n+s.budget.activeUsedMs;},0);
 assert(activeMs>=minActiveMs,'actual collection after human return must independently meet the threshold');
 return {activeMs,operations:post.length,startedAt:post[0].startedAt,finishedAt:post.at(-1).finishedAt,manualWaitIncluded:false};
}
