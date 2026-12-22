import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {assessActivePreflight} from '../src/discovery/active-discovery.mjs';
import {retainApprovedPreflightOwnership} from '../src/discovery/preflight-ownership-retention.mjs';

const root='E:/CodexData/build/videoline/durable-chat-live-20261210-01',out='E:/CodexData/build/videoline/study-claim-preview-20261210-05/retention-01.json',id='target_57c060d03612403ab9189f9c639d35b8';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const db=new DatabaseSync(root+'/data/durable-goals.sqlite',{readOnly:true});
const tables=['goals','bindings','consents','steps','attempts','observations','candidates','commands','events','discovery_pages','author_queue'];
const digests=()=>Object.fromEntries(tables.map(t=>[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]));
const before=digests(),g=db.prepare('SELECT state,revision,digest,contract FROM goals WHERE id=?').get(id),criteria=JSON.parse(g.contract);assert.equal(g.state,'waiting');assert.equal(g.revision,53);
const candidates=db.prepare('SELECT c.creator,o.row,o.digest FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=?').all(id),receipts=new Map();
for(const dir of await fs.readdir(root+'/worker/data/recent-first/authors'))for(const phase of ['preflight','metrics']){try{const receipt=await read(path.join(root,'worker/data/recent-first/authors',dir,phase+'.json'));receipts.set(hash(receipt),receipt);}catch(e){if(e.code!=='ENOENT')throw e;}}
const rows=[];
for(const saved of candidates){const row=JSON.parse(saved.row);assert.equal(hash(row),saved.digest);if(row.activeFirst.phase!=='metrics')continue;
 const captures=[];
 for(const digest of [row.activeFirst.preflightDigest,row.activeFirst.metricDigest]){
  const receipt=receipts.get(digest);assert(receipt);const capture=await read(receipt.captureRef),binding=await read(receipt.captureRef.replace(/capture\.json$/,'binding.json'));
  assert.equal(hash(capture),receipt.captureDigest);assert.equal(hash(binding.meta),receipt.metaDigest);assert.equal(binding.meta.goalId,id);assert.equal(binding.meta.creatorId,saved.creator);assert.equal(binding.meta.criteriaDigest,g.digest);assert.equal(capture.rows[0].creatorId,saved.creator);captures.push(capture);
 }
 const [preflight,metric]=captures,approved=assessActivePreflight({raw:preflight.rows[0],criteria,asOf:preflight.finishedAt,policyVersion:criteria.preflightPolicy}),current=assessActivePreflight({raw:metric.rows[0],criteria,asOf:metric.finishedAt,policyVersion:criteria.preflightPolicy});
 const value=retainApprovedPreflightOwnership({approved,currentProfile:current.profile,currentOwnership:current.ownership,asOf:metric.finishedAt});
 assert.equal(value.retained,row.activeFirst.retainedApprovedOwnership);assert.equal(value.ownership.state,row.ownership.state);
 rows.push({creatorId:saved.creator,name:row.name,originalProfileObservedAt:approved.profile.observedAt,currentProfileObservedAt:current.profile.observedAt,asOf:metric.finishedAt,retained:value.retained,ownership:value.ownership.state,savedConclusionUnchanged:true,preflightDigest:row.activeFirst.preflightDigest,metricDigest:row.activeFirst.metricDigest});
}
assert.equal(rows.length,2);assert.deepEqual(digests(),before);db.close();
const report={at:new Date().toISOString(),sourceGoal:id,sourceRevision:g.revision,policy:criteria.preflightPolicy,rows,allElevenTablesUnchanged:true,platformRequests:0,modelRequests:0,businessWrites:0,limits:['Only two authors have saved actual metric captures in this goal','No live policy.3 metric/retention case has been exercised; separate native approval and collection remain required']};
await fs.writeFile(out,JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
