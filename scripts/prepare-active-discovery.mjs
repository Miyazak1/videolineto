import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {hash} from '../src/discovery/candidates.mjs';
const out=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(out??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),base='E:/CodexData/build/videoline/';
const chat=await read(base+'durable-chat-live-20261209-27/chat-config.json'),worker=await read(chat.durableWorkerConfig),audit=await read(base+'qualification-review-20261209-01/qualification-audit-01.json');
const q=await read(base+'durable-chat-live-20261209-26/qualification-review/state.json');assert.equal(q.status,'completed');assert.equal(q.results.length,54);
const db=new DatabaseSync(chat.durableGoalDatabase,{readOnly:true});let slot;
try{const g=db.prepare('SELECT state,revision,authorization,digest FROM goals WHERE id=?').get(audit.goal.id);assert.equal(g.state,'paused');assert.equal(g.revision,323);assert.equal(g.authorization,'approved');assert.equal(g.digest,audit.goal.criteriaDigest);slot=db.prepare('SELECT * FROM worker_slots').get();assert.equal(slot.active_goal,null);assert(['running','stopped'].includes(slot.state));if(slot.state==='running')assert(Date.now()-slot.heartbeat<15000);}finally{db.close();}
await fs.mkdir(out,{recursive:false});
const plan={version:'active-first-discovery-plan.1',createdAt:new Date().toISOString(),originalGoalId:audit.goal.id,originalRevision:323,criteria:audit.goal.criteria,criteriaDigest:audit.goal.criteriaDigest,
 keywords:['英国本科留学','加拿大本科留学','美国本科留学','澳洲本科留学','新加坡本科留学'],excludeCreatorIds:audit.rows.map(r=>r.creatorId),excludeEvidenceRef:base+'qualification-review-20261209-01/qualification-audit-01.json',
 maxDiscoveryScrolls:2,maxPreflightAuthors:40,maxMetricAuthors:8,phaseBoundary:'bounded real pilot, not a permanent discovery cap or target reached claim',stages:['ordinary_video_search','recent_new_author_priority','bound_profile_and_recent_content_preflight','interaction_sampling_only_after_preflight'],businessWrites:0};
assert.equal(new Set(plan.excludeCreatorIds).size,267);
if(process.argv[3]){
 const previous=process.argv[3];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(previous)&&previous!==out);
 const summary=await read(previous+'/summary.json');assert.equal(summary.original11BusinessTablesUnchanged,true);
 plan.savedDiscoveryRefs=[];
 for(const s of summary.searches.filter(s=>s.state==='completed')){
  const source=await read(s.sourceRef);assert.equal(hash(source),s.sourceDigest);assert(plan.keywords.includes(source.keyword));
  plan.savedDiscoveryRefs.push({keyword:source.keyword,sourceRef:s.sourceRef,sourceDigest:s.sourceDigest,observedAt:source.finishedAt});
 }
}
await fs.writeFile(out+'/plan.json',JSON.stringify(plan,null,2),{flag:'wx'});
await fs.writeFile(out+'/preparation.json',JSON.stringify({at:new Date().toISOString(),planDigest:hash(plan),originalGoalUnchanged:true,reviewCompleted:true,workerWasIdle:true,normalWorkerStopRequested:slot.state==='running',dailyPackageUnchanged:true},null,2),{flag:'wx'});
if(slot.state==='running')await fs.writeFile(path.join(worker.logRoot,slot.nonce+'.control.json'),JSON.stringify({nonce:slot.nonce,action:'stop'}),{flag:'wx'});
console.log(JSON.stringify({prepared:out,excluded:267,normalStopRequested:slot.state==='running',platformStarted:false}));
