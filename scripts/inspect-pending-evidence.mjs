import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {hash} from '../src/discovery/candidates.mjs';
const base='E:/CodexData/build/videoline/durable-chat-live-20261208-21/qualification-review';
const read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
const state=await read(base+'/effective-state-profile-repairs-02.json'),projection=await read(base+'/source-checked-projection-final.json');
const result=[];
for(const entry of projection.rows.filter(r=>r.assessment==='needs_review')){
 const s=state.results.find(r=>r.creatorId===entry.creatorId),sealed=await read(s.resultFile),child=sealed.source.childRunId;
 const capture=await read('E:/CodexData/build/videoline/durable-chat-live-20261208-03/worker/data/runs/'+child+'/goals/capture.json');assert.equal(hash(capture),sealed.row.collectionDiagnostics.captureDigest);
 const raw=capture.rows.find(r=>r.creatorId===entry.creatorId);assert(raw);
 result.push({creatorId:entry.creatorId,name:entry.name,profileUrl:entry.profileUrl,missing:entry.missing,diagnostics:entry.diagnostics,contentCount:raw.content.works.length,searchCount:raw.content.searchWorks?.length??0,searchIssue:raw.content.searchIssue??null,searchReadiness:raw.content.searchReadiness?.state??null,detailAttempts:raw.content.detailAttempts,rawRecent:raw.recent.works.length,recentTitles:raw.content.works.filter(w=>Date.parse(w.publishedAt)>=Date.parse(capture.updatedAt)-180*86400000).length,profileBio:sealed.row.profile?.bio??null,sourceResultRef:s.resultFile,captureRef:'E:/CodexData/build/videoline/durable-chat-live-20261208-03/worker/data/runs/'+child+'/goals/capture.json'});
}
if(process.argv[2])await fs.writeFile(process.argv[2],JSON.stringify({at:new Date().toISOString(),rows:result},null,2),{flag:'wx'});
console.log(JSON.stringify(result.map(r=>({name:r.name,content:r.contentCount,recentTitles:r.recentTitles,search:r.searchCount,searchIssue:r.searchIssue,readiness:r.searchReadiness,n:r.rawRecent,page:r.diagnostics.pagination.state,owner:r.diagnostics.ownership})),null,2));
