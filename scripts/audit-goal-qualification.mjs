import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
import {hash} from '../src/discovery/candidates.mjs';
import {assessSearchGoal} from '../src/discovery/search-goal.mjs';

const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--goal-id','--out-dir']);
const m=loadIsolation(o['--isolation-manifest']),out=o['--out-dir'];
assert(within(out,'E:/CodexData/build/videoline')&&!within(out,m.runRoot),'separate assessment output required');
assert(/^target_[a-f0-9]{32}$/.test(o['--goal-id']));
const config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
const counts=values=>values.reduce((r,k)=>(r[k]=(r[k]??0)+1,r),{});
try{
 const goal=db.prepare('SELECT * FROM goals WHERE id=?').get(o['--goal-id']);assert(goal&&goal.state==='paused'&&goal.revision===323,'original frozen goal required');
 const criteria=JSON.parse(goal.contract);assert.equal(hash({contract:criteria,connector:goal.connector}),goal.digest);
 const records=db.prepare('SELECT c.creator,c.assessment,c.ordinal,o.id,o.row,o.digest,o.source_kind,o.step,o.generation FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? ORDER BY c.ordinal').all(goal.id);
 assert.equal(records.length,267);
 const rows=records.map(record=>{
  const row=JSON.parse(record.row);assert.equal(hash(row),record.digest);assert.equal(row.creatorId,record.creator);
  const assessment=assessSearchGoal(row,criteria);if(!criteria.acceptPersonalWithTeam&&row.ownership?.state==='personal_with_team')assessment.state='excluded';assert.equal(assessment.state,record.assessment,'stored classification must be reproducible');
  const stats=row.statisticsByType?.video??row.statistics;
  // A low median from fewer than the required samples is a provisional reason,
  // even though the current classifier emits an exclusion. No state is changed.
  const provisional=assessment.reasons.includes('likes_below_threshold')&&assessment.validLikesSamples<criteria.minSamples;
  const otherExclusion=assessment.reasons.some(r=>['institutional_account','content_not_matched','followers_below_threshold'].includes(r));
  return {creatorId:row.creatorId,name:row.name,profileUrl:row.profileUrl,ordinal:record.ordinal,storedState:record.assessment,assessment,
   evidenceDigest:record.digest,observationId:record.id,sourceKind:record.source_kind,stepId:record.step,generation:record.generation,
   exclusionEvidenceStatus:record.assessment!=='excluded'?null:provisional&&!otherExclusion?'provisional_low_median_only':'has_other_recorded_rule_basis',provisionalLowMedian:provisional,
   ownership:row.ownership,content:row.content,basicData:row.basicData,profile:row.profile??null,
   sampleCount:stats?.sampleCount??0,statisticsWindow:stats?.window??null,asOf:stats?.asOf??null,
   contentKeys:Object.keys(row.content??{}),rowKeys:Object.keys(row),diagnostics:row.collectionDiagnostics??null};
 });
 const needs=rows.filter(r=>r.storedState==='needs_review');assert.equal(needs.length,123);
 const report={version:'goal-qualification-audit.1',at:new Date().toISOString(),goal:{id:goal.id,state:goal.state,revision:goal.revision,epoch:goal.epoch,criteria,criteriaDigest:goal.digest},
  summary:{counts:counts(rows.map(r=>r.storedState)),ownership:counts(rows.map(r=>r.ownership?.state??'missing')),content:counts(rows.map(r=>r.content?.state??'missing')),allReasons:counts(rows.flatMap(r=>r.assessment.reasons)),reviewReasons:counts(needs.flatMap(r=>r.assessment.reasons)),reviewCombinations:counts(needs.map(r=>[...r.assessment.reasons].sort().join('+'))),provisionalLowMedian:rows.filter(r=>r.provisionalLowMedian).length,exclusionsWithOnlyProvisionalLowMedian:rows.filter(r=>r.exclusionEvidenceStatus==='provisional_low_median_only').length},
  rows,businessWrites:0,originalGoalModified:false,paidCalls:0,boundary:'read-only rule and evidence audit; recorded rule basis is not independent identity verification; no sample or threshold changed'};
 await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'qualification-audit-01.json'),JSON.stringify(report,null,2),{flag:'wx'});
 const plan={version:'frozen-qualification-review-plan.1',sourceGoalId:goal.id,sourceRevision:goal.revision,criteriaDigest:goal.digest,auditDigest:hash(report),targets:needs.map(r=>({creatorId:r.creatorId,name:r.name,profileUrl:r.profileUrl,evidenceDigest:r.evidenceDigest,observationId:r.observationId,reasons:r.assessment.reasons})),businessWrites:false,paidSources:false,invisiblePlays:false};
 await fs.writeFile(path.join(out,'review-plan.json'),JSON.stringify(plan,null,2),{flag:'wx'});
 console.log(JSON.stringify({out,summary:report.summary,reviewTargets:plan.targets.length}));
}finally{db.close();}
