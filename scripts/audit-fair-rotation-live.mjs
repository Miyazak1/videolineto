import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {rankActiveDiscoveries,assessActivePreflight} from '../src/discovery/active-discovery.mjs';

const base='E:/CodexData/build/videoline/',root=base+'durable-chat-live-20261210-01',out=base+'fair-keyword-live-20261211-01';
const filename=process.argv[2];assert(/^audit-\d{2}\.json$/.test(filename??''));
const id='target_d330ff5d558c4c4d81811b9973945ebe',read=async p=>JSON.parse(await fs.readFile(p,'utf8'));
await fs.mkdir(out,{recursive:true});
const draft=await read(base+'durable-chat-live-20261211-14/reports/native-fair-rotation-draft-01.json'),before=await read(base+'durable-chat-live-20261211-14/reports/before-switch-01.json'),history=await read(root+'/checked-creators.json');
const db=new DatabaseSync(root+'/data/durable-goals.sqlite',{readOnly:true});db.exec('BEGIN');
const goal=db.prepare('SELECT * FROM goals WHERE id=?').get(id),criteria=JSON.parse(goal.contract),consent=db.prepare('SELECT consumed,receipt FROM consents WHERE goal=? ORDER BY rowid DESC LIMIT 1').get(id),worker=db.prepare('SELECT state,pid,heartbeat,active_goal FROM worker_slots').get(),pages=db.prepare('SELECT packet,digest FROM discovery_pages WHERE goal=? ORDER BY rowid').all(id),queue=db.prepare('SELECT creator,state FROM author_queue WHERE goal=?').all(id),savedRows=db.prepare('SELECT c.creator,c.assessment,o.row,o.digest FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? ORDER BY c.rowid').all(id),oldAuthors=new Set(db.prepare('SELECT creator FROM candidates WHERE goal=?').all('target_57c060d03612403ab9189f9c639d35b8').map(r=>r.creator));
const oldTableDigests={};
for(const t of Object.keys(before.digests)){
 const sql=t==='goals'?'SELECT * FROM goals WHERE id<>? ORDER BY rowid':t==='attempts'?'SELECT * FROM attempts WHERE step IN (SELECT id FROM steps WHERE goal<>?) ORDER BY rowid':'SELECT * FROM '+t+' WHERE goal<>? ORDER BY rowid';
 oldTableDigests[t]=hash(db.prepare(sql).all(id));
}
db.exec('COMMIT');db.close();assert.deepEqual(oldTableDigests,before.digests);
assert.equal(goal.authorization,goal.state==='completed'?'ended':'approved');assert.equal(consent.consumed,1);assert.equal(typeof consent.receipt,'string');assert.equal(goal.digest,draft.goal.digest);assert.deepEqual(criteria,JSON.parse(draft.goal.contract));assert.equal(criteria.preflightPolicy,'active-author-preflight.3');assert.equal(hash(history),criteria.historyExclusionDigest);
const known=new Set(),observed=new Set(),scans=[];
for(const stored of pages){const packet=JSON.parse(stored.packet),source=await read(packet.sourceRef);assert.equal(hash(packet),stored.digest);assert.equal(hash(source),packet.sourceDigest);assert.equal(source.state,'completed');assert(criteria.keywords.includes(packet.keyword));
 const ranked=rankActiveDiscoveries({works:source.works,excludeCreatorIds:history.creatorIds,criteria,asOf:source.finishedAt}),expected=ranked.rows.filter(r=>!known.has(r.creatorId)).slice(0,100).map(r=>r.creatorId);assert.deepEqual(packet.authors.map(a=>a.creatorId),expected);
 for(const creator of expected){assert(!known.has(creator));known.add(creator);}for(const creator of packet.observedCreatorIds)observed.add(creator);
 scans.push({keyword:packet.keyword,round:packet.requestCursor,addedAuthors:expected.length,coverage:packet.coverage,sourceRef:packet.sourceRef,startedAt:source.startedAt,finishedAt:source.finishedAt});
}
assert.equal(queue.length,known.size);assert(queue.every(r=>known.has(r.creator)));
const receipts=new Map();for(const dir of await fs.readdir(root+'/worker/data/recent-first/authors'))for(const phase of ['preflight','metrics']){try{const receipt=await read(path.join(root,'worker/data/recent-first/authors',dir,phase+'.json'));receipts.set(hash(receipt),receipt);}catch(e){if(e.code!=='ENOENT')throw e;}}
async function captureFor(digest,creator){const receipt=receipts.get(digest);assert(receipt);const capture=await read(receipt.captureRef),binding=await read(receipt.captureRef.replace(/capture\.json$/,'binding.json'));assert.equal(hash(capture),receipt.captureDigest);assert.equal(hash(binding.meta),receipt.metaDigest);assert.equal(hash(binding.policy),receipt.policyDigest);assert.equal(binding.meta.goalId,id);assert.equal(binding.meta.creatorId,creator);assert.equal(binding.meta.criteriaDigest,goal.digest);assert.equal(binding.meta.preflightPolicy,criteria.preflightPolicy);assert.equal(capture.rows[0].creatorId,creator);return {receipt,capture};}
const number=v=>v==null?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v),rows=[];
for(const saved of savedRows){const row=JSON.parse(saved.row);assert.equal(hash(row),saved.digest);assert(known.has(saved.creator));
 const metrics=row.activeFirst.phase==='metrics',prior=await captureFor(metrics?row.activeFirst.preflightDigest:row.activeFirst.receiptDigest,saved.creator),approved=assessActivePreflight({raw:prior.capture.rows[0],criteria,asOf:prior.capture.finishedAt,policyVersion:criteria.preflightPolicy}),legacy=assessActivePreflight({raw:prior.capture.rows[0],criteria,asOf:prior.capture.finishedAt,policyVersion:'active-author-preflight.2'});
 if(metrics)assert.equal(approved.state,'ready_for_metrics');else assert.deepEqual(approved.reasons,row.activeFirst.reasons);
 const entry={creatorId:saved.creator,name:row.name,assessment:saved.assessment,phase:row.activeFirst.phase,ownership:row.ownership.state,oldGoalCandidate:oldAuthors.has(saved.creator),preflightState:approved.state,legacySameCaptureState:legacy.state,newRulePreflightGain:legacy.state!=='ready_for_metrics'&&approved.state==='ready_for_metrics',reasons:row.activeFirst.reasons,followers:approved.followers,completeRecentTitles:approved.completeRecentTitles,supportingRecentTitles:approved.supportingRecentTitles,preflightCapture:prior.receipt.captureRef,preflightDigest:hash(prior.receipt),ownershipEvidence:approved.ownership.signals,statistics:null};
 if(metrics){const fresh=await captureFor(row.activeFirst.metricDigest,saved.creator);assert(Date.parse(prior.capture.finishedAt)<=Date.parse(fresh.capture.startedAt));const rawWorks=new Map(fresh.capture.rows[0].recent.works.map(w=>[w.workId,w])),statistics={};
  for(const type of ['video','image']){const summary=row.statisticsByType[type];assert.equal(summary.sampleCount,summary.works.length);assert.equal(new Set(summary.works.map(w=>w.workId)).size,summary.works.length);const values={};
   for(const key of ['likes','comments','favorites','shares']){const v=summary.works.filter(w=>w.metrics[key]?.status==='available').map(w=>number(w.metrics[key].value)).sort((a,b)=>a-b),n=v.length;assert(v.every(x=>Number.isSafeInteger(x)&&x>=0));const median=n?(v[Math.floor((n-1)/2)]+v[Math.floor(n/2)])/2:null,mean=n?v.reduce((a,b)=>a+b,0)/n:null,max=n?v.at(-1):null;assert.equal(number(summary.metrics[key].median),median);assert.equal(number(summary.metrics[key].mean),mean);assert.equal(number(summary.metrics[key].max),max);assert.equal(summary.metrics[key].validCount,n);assert.equal(summary.metrics[key].missingCount,summary.sampleCount-n);values[key]={valid:n,missing:summary.sampleCount-n,median,mean,max};}
   for(const work of summary.works){
    assert(rawWorks.has(work.workId));const original=rawWorks.get(work.workId);assert.equal(original.sourceUrl,work.sourceUrl);assert.equal(original.workType,type);
    assert.equal(work.publishedAt,original.publishedAt);assert.equal(work.observedAt,original.observedAt);
    const end=Date.parse(summary.asOf),published=Date.parse(work.publishedAt);assert(Number.isFinite(end)&&Number.isFinite(published));assert(published>=end-criteria.windowDays*86400000&&published<=end);
    for(const key of ['likes','comments','favorites','shares'])assert.deepEqual(work.metrics[key],original.metrics[key]);
    assert(work.metrics.plays?.value==null&&work.metrics.plays?.status!=='available');
   }
   statistics[type]={samples:summary.sampleCount,metrics:values};
  }
  entry.statistics=statistics;entry.metricsCapture=fresh.receipt.captureRef;
  if(saved.assessment==='matched'){assert(['personal_ip','personal_with_team'].includes(row.ownership.state));assert(number(row.basicData.followers.value)>=criteria.minFollowers);assert(statistics.video.metrics.likes.valid>=criteria.minSamples);assert(statistics.video.metrics.likes.median>=criteria.minMedianLikes);}
 }
 rows.push(entry);
}
const rotation=JSON.parse(goal.checkpoint).recentDiscovery;assert.equal(rotation.scheduler,'bounded-keyword-round-robin.1');assert(scans.length>=2);assert(scans[0].addedAuthors>0);assert.equal(scans[0].coverage.stopReason,'bounded_scan_slice');assert.equal(scans[0].keyword,criteria.keywords[0]);assert.equal(scans[1].keyword,criteria.keywords[1]);assert(scans.every((s,i)=>s.keyword===criteria.keywords[i]&&s.round==='0'));assert.equal(rotation.keywordIndex,scans.length);
const oldDb=new DatabaseSync(base+'durable-chat-live-20261208-03/data/durable-goals.sqlite',{readOnly:true}),oldBaseline=await read(base+'qualification-review-20261209-01/all-goals-before.json');
for(const t of Object.keys(oldBaseline.digests))assert.equal(hash(oldDb.prepare('SELECT * FROM '+t+' ORDER BY rowid').all()),oldBaseline.digests[t]);oldDb.close();
const dailyUnchanged=hash(await fs.readFile('C:/Users/pc/.dsh/profiles/desktop/package.json','utf8'))==='7bcf52ce0ddd2d751d2cf47bcde8931e77ace446927ba5a70492ca311dc37ff9';assert(dailyUnchanged);
const counts=rows.reduce((m,r)=>(m[r.assessment]=(m[r.assessment]??0)+1,m),{}),report={at:new Date().toISOString(),snapshot:true,goal:{id,state:goal.state,authorization:goal.authorization,revision:goal.revision,digest:goal.digest,reason:goal.reason,checkpoint:JSON.parse(goal.checkpoint)},criteria,worker,nativeApprovalConsumed:true,scans,observedUniqueAccounts:observed.size,queuedUniqueAuthors:known.size,pendingAuthors:queue.filter(r=>r.state!=='collected').length,counts,rows,oldAllElevenTablesUnchanged:true,oldLargeBusinessElevenTablesUnchanged:true,dailyUnchanged,liveFairRotationVerified:true,statisticsVerification:rows.some(r=>r.statistics)?'exercised':'not_exercised',newRulePreflightGains:rows.filter(r=>r.newRulePreflightGain).length,businessWrites:0,limits:['Saved committed snapshots only; in-flight work is not counted','Rechecked old-goal candidates are not called all-new discoveries','Local scan packets are not platform pages or whole-account coverage','No invisible play count or shortlist writes']};
await fs.writeFile(out+'/'+filename,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({file:out+'/'+filename,goal:report.goal,worker,scans:scans.length,observedUnique:observed.size,authors:known.size,pending:report.pendingAuthors,counts,newRulePreflightGains:report.newRulePreflightGains,rows:rows.map(r=>({name:r.name,assessment:r.assessment,ownership:r.ownership,oldCandidate:r.oldGoalCandidate,phase:r.phase,newRuleGain:r.newRulePreflightGain,likes:r.statistics?.video?.metrics.likes})),statisticsVerification:report.statisticsVerification,oldAllElevenTablesUnchanged:true,oldLargeBusinessElevenTablesUnchanged:true,dailyUnchanged}));
