import fs from 'node:fs/promises';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';import {assessActivePreflight} from '../src/discovery/active-discovery.mjs';import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';
const root='E:/CodexData/build/videoline/durable-chat-live-20261210-01',goalId='target_02ec18d27c904cefb7e81213d3227427',name=process.argv[2];
if(!/^[a-z0-9-]+\.json$/.test(name??''))throw Error('explicit_new_report_name_required');
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),db=new DatabaseSync(root+'/data/durable-goals.sqlite',{readOnly:true});let goal,rows,pages,queue,budgets,worker;
try{db.exec('BEGIN');goal=db.prepare('SELECT id,state,authorization,revision,epoch,digest,contract,checkpoint,reason FROM goals WHERE id=?').get(goalId);
 rows=db.prepare('SELECT c.assessment,o.row,o.digest FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? ORDER BY c.creator').all(goalId).map(r=>({...r,row:JSON.parse(r.row)}));
 pages=db.prepare('SELECT packet,digest FROM discovery_pages WHERE goal=? ORDER BY rowid').all(goalId).map(r=>({...r,packet:JSON.parse(r.packet)}));queue=db.prepare('SELECT creator,state FROM author_queue WHERE goal=? ORDER BY rowid').all(goalId);
 budgets=db.prepare("SELECT detail FROM events WHERE goal=? AND kind='step_budget_recorded' ORDER BY id").all(goalId).map(e=>JSON.parse(e.detail));worker=db.prepare('SELECT state,pid,active_goal FROM worker_slots').get();db.exec('COMMIT');}finally{db.close();}
const criteria=JSON.parse(goal.contract),checked=await read(root+'/checked-creators.json'),receipts=new Map(),authorsRoot=root+'/worker/data/recent-first/authors';
for(const d of await fs.readdir(authorsRoot)){for(const phase of ['preflight','metrics']){try{const receipt=await read(path.join(authorsRoot,d,phase+'.json'));receipts.set(hash(receipt),{receipt,phase});}catch(e){if(e.code!=='ENOENT')throw e;}}}
const num=v=>v==null?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v);
const same=(a,b)=>a==null||b==null?a==null&&b==null:Math.abs(a-b)<1e-8*Math.max(1,Math.abs(a));
const audits=[];
for(const r of rows){if(hash(r.row)!==r.digest)throw Error('observation_changed');const row=r.row,stage=row.activeFirst,ref=receipts.get(stage.phase==='metrics'?stage.metricDigest:stage.receiptDigest);if(!ref)throw Error('stage_receipt_missing');
 const capture=await read(ref.receipt.captureRef);if(hash(capture)!==ref.receipt.captureDigest||capture.state!=='completed'||capture.rows[0].creatorId!==row.creatorId)throw Error('capture_binding_changed');
 const preflightRef=stage.phase==='metrics'?receipts.get(stage.preflightDigest):ref;if(!preflightRef)throw Error('preflight_receipt_missing');const preflight=await read(preflightRef.receipt.captureRef);if(hash(preflight)!==preflightRef.receipt.captureDigest)throw Error('preflight_capture_changed');
 const raw=preflight.rows[0],pre=assessActivePreflight({raw,criteria,asOf:preflight.finishedAt,policyVersion:criteria.preflightPolicy});
 if(!criteria.acceptPersonalWithTeam&&pre.ownership.state==='personal_with_team'){pre.state='held';pre.reasons.push('personal_with_team_not_allowed');}
 const noMetrics=[...(raw.timeline??[]),...(raw.recent?.works??[]),...(raw.content?.works??[])].every(w=>!Object.hasOwn(w,'metrics')&&!Object.hasOwn(w,'playProbe'))&&(raw.metricAudits?.length??0)===0&&(raw.content?.detailAttempts??0)===0;
 if(!noMetrics||stage.preflightState!==pre.state)throw Error('preflight_boundary_mismatch');
 const assessment=assessEvidenceCompleteSearchGoal(row,criteria);if(!criteria.acceptPersonalWithTeam&&row.ownership?.state==='personal_with_team')assessment.state='excluded';if(assessment.state!==r.assessment)throw Error('assessment_mismatch');
 const stats=[];
 if(stage.phase==='metrics'){
  if(pre.state!=='ready_for_metrics'||Date.parse(capture.finishedAt)<Date.parse(preflight.finishedAt))throw Error('metrics_before_preflight');
  const end=Date.parse(capture.updatedAt),cutoff=end-criteria.windowDays*86400000,works=[...new Map(capture.rows[0].recent.works.map(w=>[w.workId,w])).values()].filter(w=>w.workType==='video'&&w.creatorId===row.creatorId&&Date.parse(w.publishedAt)>=cutoff&&Date.parse(w.publishedAt)<=end).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt)||a.workId.localeCompare(b.workId)).slice(0,criteria.recentSampleTarget);
  for(const key of ['likes','comments','favorites','shares']){const values=works.filter(w=>w.metrics[key]?.status==='available').map(w=>num(w.metrics[key].value)).sort((a,b)=>a-b);if(values.some(v=>v==null||!Number.isFinite(v)))throw Error('invalid_sample_value');const n=values.length,median=n?n%2?values[(n-1)/2]:(values[n/2-1]+values[n/2])/2:null,mean=n?values.reduce((s,x)=>s+x,0)/n:null,max=n?values.at(-1):null,s=row.statisticsByType.video.metrics[key];
   const passed=n===s.validCount&&works.length-n===s.missingCount&&same(median,num(s.median))&&same(mean,num(s.mean))&&same(max,num(s.max));if(!passed)throw Error('independent_statistics_mismatch');stats.push({metric:key,valid:n,missing:works.length-n,median,mean,max,passed});}
 }
 audits.push({creatorId:row.creatorId,name:row.name,phase:stage.phase,preflight:pre.state,preflightReasons:pre.reasons,preflightWithoutMetrics:noMetrics,assessment:r.assessment,assessmentReasons:assessment.reasons,statistics:stats,receiptDigest:hash(ref.receipt)});
}
for(const p of pages)if(hash(p.packet)!==p.digest||p.packet.authors.some(a=>checked.creatorIds.includes(a.creatorId)))throw Error('discovery_binding_or_history_changed');
const gateId='bfd172c0-563e-4146-95de-bcf738411b01',diagnostics=(await fs.readFile(root+'/worker/data/manual-diagnostics/'+gateId+'.jsonl','utf8')).trim().split('\n').map(JSON.parse),start=diagnostics.find(e=>e.kind==='gate_started'),end=diagnostics.find(e=>e.kind==='gate_ended'),browser=await read(root+'/worker/data/browser-session.json');
const sameContext=['sessionId','contextId','targetId'].every(k=>start.context[k]===browser[k==='sessionId'?'id':k]),returned=end?.outcome==='human_returned_control'&&end.pointerDown===false;
const relevantBudgets=budgets.filter(b=>Date.parse(b.startedAt)>=Date.parse(start.at)-2000),successfulPostGateDiscovery=pages.some(p=>Date.parse(p.packet.observedAt)>Date.parse(end?.at));
const report={at:new Date().toISOString(),goal:{...goal,contract:criteria,checkpoint:JSON.parse(goal.checkpoint)},worker,queue,discoveryPages:pages.length,uniqueDiscoveredAuthors:queue.length,rows:audits,
 manualRecovery:{gateId,returned,sameContext,launchCount:browser.launchCount,automaticRestarts:browser.automaticRestarts,gateStarted:start.at,gateEnded:end?.at,successfulPostGateDiscovery,businessCodes:diagnostics.filter(e=>e.kind==='captcha_business_status').map(e=>e.codes),budgets:relevantBudgets},statisticsRecomputedRows:audits.filter(r=>r.phase==='metrics').length,statisticsStatus:audits.some(r=>r.phase==='metrics')?'verified':'not_exercised',businessWrites:0,shortlistConfirmed:false};
await fs.writeFile(root+'/reports/'+name,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify({report:name,state:goal.state,revision:goal.revision,authors:queue.length,preflight:audits.length,metrics:report.statisticsRecomputedRows,matched:audits.filter(r=>r.assessment==='matched').length,manualRecovery:{returned,sameContext,successfulPostGateDiscovery},businessWrites:0}));
