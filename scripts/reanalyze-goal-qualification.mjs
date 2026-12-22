import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';import {hash} from '../src/discovery/candidates.mjs';
import {assessOwnershipReview,reviewPolicy} from '../src/discovery/ownership-review.mjs';import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--audit-ref','--out-dir']),m=loadIsolation(o['--isolation-manifest']);assert(within(o['--audit-ref'],'E:/CodexData/build/videoline')&&within(o['--out-dir'],'E:/CodexData/build/videoline'));
const baseline=JSON.parse(await fs.readFile(o['--audit-ref'],'utf8')),config=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8')),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});
try{
 const goal=db.prepare('SELECT state,revision,digest FROM goals WHERE id=?').get(baseline.goal.id);assert.equal(goal.state,'paused');assert.equal(goal.revision,baseline.goal.revision);assert.equal(goal.digest,baseline.goal.criteriaDigest);
 const at=new Date().toISOString(),rows=baseline.rows.map(b=>{
  const saved=db.prepare('SELECT o.row,o.digest FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? AND c.creator=?').get(baseline.goal.id,b.creatorId);assert.equal(saved.digest,b.evidenceDigest);const row=JSON.parse(saved.row);assert.equal(hash(row),saved.digest);
  const urls=new Map([...(row.statisticsByType?.video?.works??[]),...(row.statisticsByType?.image?.works??[])].map(w=>[w.workId,w.sourceUrl]));
  const works=(row.content?.works??[]).filter(w=>w.complete&&!w.conflict&&urls.has(w.workId)).slice(0,80).map(w=>({creatorId:row.creatorId,workId:w.workId,title:w.title,publishedAt:w.publishedAt,observedAt:w.observedAt,sourceUrl:urls.get(w.workId),titleComplete:true,sourceKind:'original_verified_work'}));
  // A pre-collection official exclusion can have bound discovery evidence but
  // no full profile. Absence of a new profile cannot erase that evidence.
  const boundProfile=row.profile?.creatorId===row.creatorId&&row.profile?.sourceUrl===row.profileUrl;
  const ownership=!boundProfile&&row.ownership?.state==='institution_official'?structuredClone(row.ownership):assessOwnershipReview({profile:boundProfile?row.profile:null,works,asOf:at}),assessment=assessEvidenceCompleteSearchGoal({...row,ownership},baseline.goal.criteria);
  return {creatorId:row.creatorId,name:row.name,sourceEvidenceDigest:saved.digest,before:{assessment:b.storedState,ownership:b.ownership?.state,policy:b.ownership?.policyVersion},after:{assessment,ownership},contentChanged:false,metricsChanged:false,priorBoundWorkCount:works.length,sourceKind:'saved_public_snapshot_reanalysis',newPlatformObservation:false};
 });
 const count=values=>values.reduce((m,k)=>(m[k]=(m[k]??0)+1,m),{}),reviewIds=new Set(baseline.rows.filter(r=>r.storedState==='needs_review').map(r=>r.creatorId));
 const report={version:'qualification-rule-reanalysis.1',at,goal:baseline.goal,baselineDigest:hash(baseline),ownershipPolicy:reviewPolicy,summary:{all:count(rows.map(r=>r.after.assessment.state)),ownership:count(rows.map(r=>r.after.ownership.state)),original123:count(rows.filter(r=>reviewIds.has(r.creatorId)).map(r=>r.after.assessment.state)),changes:count(rows.map(r=>r.before.assessment+' -> '+r.after.assessment.state))},rows,originalGoalModified:false,businessWrites:0,paidCalls:0,boundary:'existing bound public snapshots reanalyzed with the already-shipped ownership review policy and sample-sufficient exclusion; no new collection or private identity certification'};
 await fs.mkdir(o['--out-dir'],{recursive:true});await fs.writeFile(path.join(o['--out-dir'],'rule-reanalysis-final-01.json'),JSON.stringify(report,null,2),{flag:'wx'});
 console.log(JSON.stringify({summary:report.summary,changed:rows.filter(r=>r.before.assessment!==r.after.assessment.state).map(r=>({name:r.name,before:r.before.assessment,after:r.after.assessment.state,ownership:r.after.ownership.state,reason:r.after.ownership.reason,missing:r.after.assessment.reasons}))}));
}finally{db.close();}
