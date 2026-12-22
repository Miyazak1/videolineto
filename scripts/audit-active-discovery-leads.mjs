import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';import {rankActiveDiscoveries} from '../src/discovery/active-discovery.mjs';
const root=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(root??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),plan=await read(root+'/plan.json');
const works=[],sources=[];
for(const entry of plan.savedDiscoveryRefs??[]){
 const source=await read(entry.sourceRef);assert.equal(hash(source),entry.sourceDigest);assert.equal(source.state,'completed');assert(plan.keywords.includes(source.keyword));
 for(const w of source.works){assert(!Object.hasOwn(w,'metrics'));assert(!Object.hasOwn(w,'statistics'));assert.equal(w.sourceUrl,`https://www.douyin.com/${w.workType==='image'?'note':'video'}/${w.workId}`);works.push(w);}
 sources.push({ref:entry.sourceRef,digest:hash(source),keyword:source.keyword,finishedAt:source.finishedAt,works:source.works.length});
}
const asOf=new Date().toISOString(),ranked=rankActiveDiscoveries({works,excludeCreatorIds:plan.excludeCreatorIds,criteria:plan.criteria,asOf});
assert.equal(new Set(ranked.rows.map(r=>r.creatorId)).size,ranked.rows.length);
assert(ranked.rows.every(r=>!plan.excludeCreatorIds.includes(r.creatorId)));
const config=await read('E:/CodexData/build/videoline/durable-chat-live-20261209-27/chat-config.json'),db=new DatabaseSync(config.durableGoalDatabase,{readOnly:true});let goal,worker;
try{goal=db.prepare('SELECT state,revision,digest FROM goals WHERE id=?').get(plan.originalGoalId);assert.equal(goal.state,'paused');assert.equal(goal.revision,323);assert.equal(goal.digest,plan.criteriaDigest);worker=db.prepare('SELECT state,active_goal FROM worker_slots').get();assert.equal(worker.state,'stopped');assert.equal(worker.active_goal,null);}finally{db.close();}
const report={version:'active-discovery-saved-leads-audit.1',at:asOf,planDigest:hash(plan),sourceKind:'saved_real_search_metadata_reanalysis',sources,
 observedWorkHits:works.length,distinctWorkIds:new Set(works.map(w=>w.workId)).size,leadAuthors:ranked.rows.length,historicalWorkHits:ranked.historical,olderOrFutureHits:ranked.oldOrFuture,offTopicHits:ranked.offTopic,
 rows:ranked.rows.map(r=>({...r,stage:'lead_only_pending_profile_preflight',contentVerified:false,ownershipVerified:false,statisticsCollected:false,shortlistConfirmed:false})),originalGoal:goal,workerStopped:true,
 newPlatformCalls:0,businessWrites:0,fullAccountCoverageVerified:false,boundary:'Existing ordinary browser response metadata is a discovery lead only; no profile preflight or qualifying creator is claimed.'};
await fs.writeFile(root+'/saved-leads-audit-01.json',JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({...report,rows:report.rows.map(r=>({name:r.name,latest:r.latestPublishedAt,leads:r.works.length,stage:r.stage}))},null,2));
