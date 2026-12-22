import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {supplementSavedBoundTitles,planPendingEvidence} from '../src/discovery/pending-evidence.mjs';
import {assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';
import {diagnoseQualificationEvidence} from '../src/discovery/qualification-diagnostics.mjs';
import {summarizeGoalPerformance} from '../src/discovery/collection-goals.mjs';

// Independent, immutable audit only. Never changes review state or business tables.
const out=process.argv[2];
assert(/^E:\/CodexData\/build\/videoline\/pending-evidence-20261209-02\/native-followup-[\w-]+\.json$/.test(out??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const root='E:/CodexData/build/videoline/',pending=root+'pending-evidence-20261209-02/';
const initial=await read(pending+'saved-evidence-report.json'),previous=await read(pending+'followup-report-01.json');
const plan=await read(pending+'remaining-author-search-plan.json');
const state=await read(root+'durable-chat-live-20261209-26/qualification-review/state.json');
const expanded=await read(root+'pending-evidence-20261209-01/real-followup-01/summary.json');
assert.equal(state.planDigest,hash(plan));assert.equal(plan.targets.length,54);
assert.equal(new Set(state.results.map(r=>r.creatorId)).size,state.results.length);
const byId=new Map(state.results.map(r=>[r.creatorId,r])),rows=[];
const fields=p=>p?{creatorId:p.creatorId,sourceUrl:p.sourceUrl,name:p.name,bio:p.bio,bioBound:p.bioBound,certificate:p.certificate,customCertificate:p.customCertificate}:null;
const number=v=>v==null?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v);
let samples=0,reusedOwnership=0,newContentSupports=0;
for(const prior of previous.rows){
 const original=initial.rows.find(r=>r.creatorId===prior.creatorId);assert(original);
 const old=await read(original.resultFile);assert.equal(hash(old),original.resultDigest);
 const index=byId.get(prior.creatorId);
 if(!index){rows.push({...prior,revisitedIn54:false});continue;}
 const target=plan.targets.find(r=>r.creatorId===prior.creatorId);assert(target);
 const sealed=await read(index.resultFile);
 const {sourceEvidenceDigest,sourceGoalId,criteriaDigest,originalGoalModified,businessWrites,...payload}=sealed;
 assert.equal(hash(payload),index.resultDigest);assert.equal(sourceEvidenceDigest,target.evidenceDigest);
 assert.equal(sourceGoalId,initial.goal.id);assert.equal(criteriaDigest,initial.goal.criteriaDigest);
 assert.equal(originalGoalModified,false);assert.equal(businessWrites,0);assert.equal(sealed.sourceKind,'live_browser');
 assert.equal(sealed.row.creatorId,target.creatorId);assert.equal(sealed.row.profileUrl,target.profileUrl);
 const captureRef=root+'durable-chat-live-20261208-03/worker/data/runs/'+sealed.source.childRunId+'/goals/capture.json';
 const capture=await read(captureRef);assert.equal(hash(capture),sealed.row.collectionDiagnostics.captureDigest);
 const raw=capture.rows.find(r=>r.creatorId===target.creatorId);assert(raw);raw._asOf=capture.updatedAt??capture.finishedAt;
 const row=structuredClone(sealed.row);
 if(sealed.metricsRefreshed===true){
  for(const type of ['video','image'])assert.equal(hash(summarizeGoalPerformance(raw,row.statisticsByType[type].asOf,capture.policy).byType[type]),hash(row.statisticsByType[type]));
 }else assert.equal(hash(row.statisticsByType),hash(old.row.statisticsByType));
 const metricAudit={};const video=row.statisticsByType.video;
 assert.equal(new Set(video.works.map(w=>w.workId)).size,video.works.length);
 for(const key of ['likes','comments','favorites','shares']){
  const values=video.works.filter(w=>w.metrics[key]?.status==='available').map(w=>number(w.metrics[key].value)).sort((a,b)=>a-b);
  assert(values.every(v=>Number.isFinite(v)&&v>=0));const n=values.length;
  const median=n?(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null;
  assert.equal(number(video.metrics[key].median),median);assert.equal(video.metrics[key].validCount,n);
  assert.equal(video.metrics[key].missingCount,video.works.length-n);
  metricAudit[key]={valid:n,missing:video.works.length-n,median};
 }
 assert(video.works.every(w=>w.metrics.plays?.value===null));samples+=video.works.length;
 const profileUnchanged=hash(fields(row.profile))===hash(fields(old.row.profile));
 const ownershipReused=profileUnchanged&&old.row.ownership.state!=='needs_review';
 if(ownershipReused){row.ownership={...row.ownership,state:old.row.ownership.state};reusedOwnership++;}
 const supplement=supplementSavedBoundTitles({row,raw,criteria:initial.goal.criteria,asOf:raw._asOf});
 row.content=supplement.content;if(supplement.changed)newContentSupports++;
 const after=assessEvidenceCompleteSearchGoal(row,initial.goal.criteria),diagnostics=diagnoseQualificationEvidence(row,initial.goal.criteria);
 let gaps=after.state==='matched'?[]:planPendingEvidence({row,raw,diagnostics,contentSupplement:supplement}).filter(g=>g.state!=='completed');
 const expandedEntry=expanded.results.find(r=>r.creatorId===prior.creatorId);
 let expandedPaginationBasis=null;
 if(expandedEntry&&gaps.some(g=>g.action==='continue_visible_profile_pages')){
  const value=await read(expandedEntry.resultFile);assert.equal(hash(value),expandedEntry.resultDigest);
  const oldIds=new Set(value.row.statisticsByType.video.works.map(w=>w.workId));
  if(video.works.every(w=>oldIds.has(w.workId))&&oldIds.size<initial.goal.criteria.minSamples){
   expandedPaginationBasis=expandedEntry.resultFile;
   gaps=gaps.map(g=>g.action==='continue_visible_profile_pages'?{...g,category:'unavailable',state:'attempted_gap_remains',
    reason:'本轮此前已做最多8页独立扩采，仍不足所需视频数；这次未出现新的近期视频ID，不自动重复已完成扩采，不代表全账号无更多作品',evidenceRef:expandedPaginationBasis}:g);
  }
 }
 rows.push({creatorId:prior.creatorId,name:prior.name,profileUrl:prior.profileUrl,before:prior.after,after,ownership:row.ownership.state,diagnostics,gaps,
  revisitedIn54:true,resultFile:index.resultFile,resultDigest:index.resultDigest,captureRef,captureDigest:hash(capture),profileUnchanged,ownershipReused,
  ownershipBasisRef:ownershipReused?original.resultFile:null,metricAudit,numericSnapshotRef:sealed.metricsRefreshed?index.resultFile:original.resultFile,
  contentSnapshotRefs:[index.resultFile],statisticsCombined:false,contentSupplementChanged:supplement.changed,
  authorSearch:{state:raw.content?.searchReadiness?.state??null,issue:raw.content?.searchIssue??null,observedWorks:raw.content?.searchWorks?.length??0,
   recentObservedWorks:(raw.content?.searchWorks??[]).filter(w=>Date.parse(w.publishedAt)>=Date.parse(raw._asOf)-initial.goal.criteria.windowDays*86400000&&Date.parse(w.publishedAt)<=Date.parse(raw._asOf)).length},
  expandedPaginationBasis,freshCaptureState:capture.state,observedAt:sealed.observedAt});
}
assert.equal(rows.length,101);
const config=await read(root+'durable-chat-live-20261209-27/chat-config.json'),baseline=await read(root+'qualification-review-20261209-01/all-goals-before.json');
const db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});let originalGoal;
try{
 const digests=Object.fromEntries(Object.keys(baseline.digests).map(t=>{assert(/^(goals|bindings|consents|steps|attempts|observations|candidates|commands|events|discovery_pages|author_queue)$/.test(t));return[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())];}));
 assert.equal(hash(digests),hash(baseline.digests));originalGoal=db.prepare('SELECT id,state,revision FROM goals WHERE id=?').get(initial.goal.id);
 assert.equal(originalGoal.state,'paused');assert.equal(originalGoal.revision,323);
}finally{db.close();}
assert.equal(hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8')),'7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9');
const counts=rows.reduce((m,r)=>(m[r.after.state]=(m[r.after.state]??0)+1,m),{});
const categories=Object.fromEntries(['system','manual','unavailable'].map(k=>[k,rows.filter(r=>r.gaps.some(g=>g.category===k)).length]));
const report={version:'pending-native-followup-audit.1',at:new Date().toISOString(),reviewStatus:state.status,reviewReason:state.reason,planDigest:hash(plan),stateResultsDigest:hash(state.results),
 planned:54,completed:state.results.length,remaining:54-state.results.length,counts,combined267Projection:{matched:17+(counts.matched??0),needs_review:9+(counts.needs_review??0),excluded:140+(counts.excluded??0)},
 categories,categoryCountsOverlap:true,reusedOwnership,newContentSupports,auditedVideoSamples:samples,originalGoal,original11BusinessTablesUnchanged:true,dailyPackageUnchanged:true,
 boundary:'Independent projection; completed attempts do not prove exhaustive account coverage. Public positioning reuse requires exact bound profile fields; no private identity verification or shortlist confirmation. Numeric snapshots never added together.',businessWrites:0,rows};
await fs.writeFile(out,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({...report,rows:undefined},null,2));
