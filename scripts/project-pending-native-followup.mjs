import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {hash} from '../src/discovery/candidates.mjs';
const root='E:/CodexData/build/videoline/',review=root+'durable-chat-live-20261209-26/qualification-review/';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const ref=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/pending-evidence-20261209-02\/native-followup-final-[\w-]+\.json$/.test(ref??''));
const report=await read(ref),state=await read(review+'state.json'),plan=await read(root+'pending-evidence-20261209-02/remaining-author-search-plan.json');
const prior=await read(root+'durable-chat-live-20261208-21/qualification-review/source-checked-projection-final.json');
assert.equal(report.completed,54);assert.equal(state.status,'completed');assert.equal(report.stateResultsDigest,hash(state.results));assert.equal(report.planDigest,hash(plan));
const rows=state.results.map(entry=>{
 const r=report.rows.find(r=>r.creatorId===entry.creatorId);assert(r?.revisitedIn54);assert.equal(r.resultDigest,entry.resultDigest);
 const checked=prior.rows.find(p=>p.creatorId===entry.creatorId);
 if(r.ownershipReused){assert(checked?.publicSourceChecked);assert.equal(checked.ownership,r.ownership);}
 const {resultFile,...summary}=entry;
 return {...summary,assessment:r.after.state,ownership:r.ownership,missing:r.after.reasons,diagnostics:r.diagnostics,
  publicSourceChecked:r.ownershipReused,publicPositioningBasis:r.ownershipReused?'prior_source_checked_exact_profile_fields':'fresh_rule_assessment',
  ownershipBasisRef:r.ownershipBasisRef,ownershipGaps:r.ownershipReused?[]:summary.ownershipGaps,independentHumanVerified:false,privateIdentityVerified:false,shortlistConfirmed:false,
  ...(r.ownershipReused?{ownershipEvidence:checked.ownershipEvidence,ownershipEvidenceRetainedFromPriorSnapshot:true}:{}),
  evidenceAuditRef:ref,contentEvidenceScope:'fresh_fixed_author_capture_not_exhaustive'};
});
const projection={version:'qualification-source-checked-projection.1',goalId:plan.sourceGoalId,criteriaDigest:plan.criteriaDigest,planDigest:hash(plan),stateResultsDigest:hash(state.results),
 publicSourceReviewedCount:rows.filter(r=>r.publicSourceChecked).length,rows,at:new Date().toISOString(),originalGoalModified:false,businessWrites:0,
 boundary:'Prior public positioning is retained only for identical bound profile fields and explicitly linked to its prior evidence. No new human or private identity verification.'};
const file=review+'source-checked-projection-final.json';
if(process.argv[3]==='--retain-prior-proof'){
 const before=await read(file);assert.equal(before.stateResultsDigest,projection.stateResultsDigest);assert.equal(before.planDigest,projection.planDigest);
 assert.deepEqual(before.rows.map(r=>[r.creatorId,r.resultDigest,r.assessment,r.ownership]),rows.map(r=>[r.creatorId,r.resultDigest,r.assessment,r.ownership]));
 const revision=process.argv[4]??'01';assert(/^\d{2}$/.test(revision));await fs.copyFile(file,review+'source-checked-projection-before-proof-'+revision+'.json',1);
 await fs.writeFile(file+'.tmp',JSON.stringify(projection,null,2),{flag:'wx'});await fs.rename(file+'.tmp',file);
}else await fs.writeFile(file,JSON.stringify(projection,null,2),{flag:'wx'});
console.log(JSON.stringify({rows:rows.length,publicSourceReviewedCount:projection.publicSourceReviewedCount,counts:rows.reduce((m,r)=>(m[r.assessment]=(m[r.assessment]??0)+1,m),{}),businessWrites:0}));
