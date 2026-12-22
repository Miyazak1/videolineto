import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {assessActivePreflight} from '../src/discovery/active-discovery.mjs';

const root='E:/CodexData/build/videoline/durable-chat-live-20261210-01';
const out='E:/CodexData/build/videoline/study-claim-preview-20261210-05';
const id='target_57c060d03612403ab9189f9c639d35b8';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const db=new DatabaseSync(root+'/data/durable-goals.sqlite',{readOnly:true});
const tables=['goals','bindings','consents','steps','attempts','observations','candidates','commands','events','discovery_pages','author_queue'];
const digests=()=>Object.fromEntries(tables.map(t=>[t,hash(db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all())]));
const before=digests();
const goal=db.prepare('SELECT state,revision,authorization,digest,contract FROM goals WHERE id=?').get(id);
assert.equal(goal.state,'waiting');assert.equal(goal.revision,53);assert.equal(goal.authorization,'approved');
const criteria=JSON.parse(goal.contract);assert.equal(criteria.preflightPolicy,'active-author-preflight.2');
const stored=db.prepare('SELECT c.creator,c.assessment,o.row,o.digest FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? ORDER BY c.rowid').all(id);
assert.equal(stored.length,39);
const receipts=new Map();
for(const dir of await fs.readdir(root+'/worker/data/recent-first/authors')){
 try{const r=await read(path.join(root,'worker/data/recent-first/authors',dir,'preflight.json'));receipts.set(hash(r),r);}catch(e){if(e.code!=='ENOENT')throw e;}
}
const rows=[];
for(const item of stored){
 const row=JSON.parse(item.row);assert.equal(hash(row),item.digest);
 const receipt=receipts.get(row.activeFirst.phase==='metrics'?row.activeFirst.preflightDigest:row.activeFirst.receiptDigest);assert(receipt);
 const capture=await read(receipt.captureRef);assert.equal(hash(capture),receipt.captureDigest);
 const binding=await read(receipt.captureRef.replace(/capture\.json$/,'binding.json'));
 assert.equal(hash(binding.meta),receipt.metaDigest);assert.equal(binding.meta.goalId,id);assert.equal(binding.meta.criteriaDigest,goal.digest);assert.equal(binding.meta.creatorId,item.creator);assert.equal(binding.meta.preflightPolicy,criteria.preflightPolicy);
 const raw=capture.rows[0];assert.equal(raw.creatorId,item.creator);
 const legacy=assessActivePreflight({raw,criteria,asOf:capture.finishedAt,policyVersion:criteria.preflightPolicy});
 if(row.activeFirst.phase==='metrics')assert.equal(legacy.state,'ready_for_metrics');else assert.deepEqual(legacy.reasons,row.activeFirst.reasons);
 const next=assessActivePreflight({raw,criteria,asOf:capture.finishedAt,policyVersion:'active-author-preflight.3'});
 const end=Date.parse(capture.finishedAt),works=[...new Map(raw.content.works.filter(w=>w.creatorId===item.creator&&Date.parse(w.publishedAt)>=end-180*86400000&&Date.parse(w.publishedAt)<=end).map(w=>[w.workId,w])).values()];
 const videos=works.filter(w=>w.workType==='video'&&w.sourceUrl==='https://www.douyin.com/video/'+w.workId).length;
 rows.push({creatorId:item.creator,name:row.name,storedAssessment:item.assessment,captureRef:receipt.captureRef,captureDigest:receipt.captureDigest,oldState:legacy.state,newState:next.state,oldOwnership:legacy.ownership.state,newOwnership:next.ownership.state,oldReasons:legacy.reasons,newReasons:next.reasons,oldRecentSupport:legacy.supportingRecentTitles,newRecentSupport:next.supportingRecentTitles,followers:next.followers,videoMetadataCount:videos,imageMetadataCount:works.filter(w=>w.workType==='image').length,newMetricSamples:0,newMatchedConclusion:false,proof:legacy.ownership.state===next.ownership.state?[]:next.ownership.signals});
}
const after=digests();db.close();assert.deepEqual(after,before);
const promoted=rows.filter(r=>r.oldState!=='ready_for_metrics'&&r.newState==='ready_for_metrics'),downgraded=rows.filter(r=>r.oldState==='ready_for_metrics'&&r.newState!=='ready_for_metrics');
assert.equal(downgraded.length,0);
assert.deepEqual(promoted.map(r=>r.name).sort(),['Larcombe Advisory','Princesssu'].sort());
assert(rows.every(r=>r.oldRecentSupport===r.newRecentSupport));
const dailyUnchanged=hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8'))==='7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9';assert(dailyUnchanged);
const report={at:new Date().toISOString(),sourceGoal:id,sourceRevision:goal.revision,criteriaDigest:goal.digest,oldPolicy:criteria.preflightPolicy,newPolicy:'active-author-preflight.3',sample:'All 39 saved goal preflight captures; no fresh collection',rows,promotedToPreflightOnly:promoted.length,downgraded:0,oldMetricReady:rows.filter(r=>r.oldState==='ready_for_metrics').length,newMetricReady:rows.filter(r=>r.newState==='ready_for_metrics').length,allElevenTablesUnchanged:true,dailyUnchanged,before,after,platformRequests:0,modelRequests:0,businessWrites:0,newQualifiedAccounts:0,limits:['New policy cannot be substituted into the old approved contract','Metadata count is not valid interaction samples; median likes still requires collection','Princesssu has three saved recent video records and incomplete coverage; do not count images toward five videos','Annie and Winnie remain preflight-ready; Winnie remains excluded by original median-like evidence']};
await fs.writeFile(out+'/full-policy-comparison-01.json',JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({out:out+'/full-policy-comparison-01.json',compared:rows.length,promotedToPreflightOnly:promoted.map(r=>({name:r.name,videos:r.videoMetadataCount,images:r.imageMetadataCount})),downgraded:0,oldMetricReady:report.oldMetricReady,newMetricReady:report.newMetricReady,allElevenTablesUnchanged:true,dailyUnchanged,newQualifiedAccounts:0}));
