import fs from 'node:fs/promises';import path from 'node:path';import {hash} from '../../src/discovery/candidates.mjs';import {compareObservedCaptures} from '../../src/discovery/observed-changes.mjs';
export async function attachPriorBrowserObservations({report,capture,dir}){
 const runs=path.dirname(dir),prior=[],skipped=[];
 for(const id of await fs.readdir(runs)){if(!/^run_[a-f0-9]{32}$/.test(id)||id===path.basename(dir))continue;
  try{const read=async file=>JSON.parse(await fs.readFile(path.join(runs,id,file),'utf8')),status=await read('status.json');if(!status.resultDigest||!['completed','stopped','needs_attention','interrupted','failed'].includes(status.state))continue;
   const old=await read('result.json'),source=await read('source.json'),goals=await read('goals/capture.json');
   if(hash(old)!==status.resultDigest||old.scope.runId!==id||old.scope.projectId!==report.scope.projectId||source.scope?.runId!==id||source.scope?.projectId!==old.scope.projectId||hash(source)!==old.sourceRunDigest||hash(goals)!==old.goalCaptureDigest){skipped.push({runId:id,reason:'scope_or_receipt_invalid'});continue;}
   if(goals.sourceKind!=='live_browser')continue;
   // A valid receipt proves provenance, not the structural integrity of an older capture.
   // Reject malformed history before selection so it cannot discard a valid current result.
   try{compareObservedCaptures(goals,goals);}catch{skipped.push({runId:id,reason:'prior_snapshot_structure_invalid'});continue;}
   prior.push({runId:id,reportDigest:hash(old),captureDigest:hash(goals),capture:goals});
  }catch(e){skipped.push({runId:id,reason:e.code==='ENOENT'?'no_goal_capture':'prior_snapshot_unreadable'});}
 }
 const compared=[];
 for(const row of capture.rows){const lastTime=r=>Math.max(0,...(r.recent?.works??[]).map(w=>Date.parse(w.observedAt)||0)),currentAt=lastTime(row);
  const available=prior.flatMap(p=>p.capture.rows.filter(r=>r.creatorId===row.creatorId&&lastTime(r)>0&&lastTime(r)<currentAt).map(old=>({parent:p,old,time:lastTime(old)}))).sort((a,b)=>b.time-a.time);
  if(!available.length)continue;const chosen=available[0],result=compareObservedCaptures({sourceKind:'live_browser',rows:[chosen.old]},{sourceKind:'live_browser',rows:[row]}).rows[0];
  const enriched={...result,beforeRunId:chosen.parent.runId,beforeReportDigest:chosen.parent.reportDigest,beforeCaptureDigest:chosen.parent.captureDigest,afterRunId:report.scope.runId,mode:'read_only_observed_snapshot_comparison'};
  const target=report.rows.find(r=>r.creatorId===row.creatorId);if(target)target.observedChanges=enriched;compared.push(enriched);
 }
 report.observationComparison={version:'browser-observation-changes.1',comparedAuthors:compared.length,skippedPriorSnapshots:skipped,actualPlatformDataFreshnessVerified:false,dailyGrowthCalculated:false};
 return{version:'browser-observation-changes.1',rows:compared,skipped,businessWrites:0,paidCalls:0};
}
