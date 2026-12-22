import {test} from 'node:test';import assert from 'node:assert/strict';
// Frozen v1 regression/comparison contract. Default v2 is tested separately in
// content-evidence-policy.test.mjs; these coverage gates are no longer default.
import {hash,mergeSearchHits} from '../src/discovery/candidates.mjs';import {triageCandidatesLegacy as triageCandidates} from '../src/discovery/triage.mjs';
const scope={projectId:'p',runId:'r',queryId:'q'},asOf='2026-12-03T00:00:00Z',rule={groups:[{id:'place',terms:['居家','在家']},{id:'topic',terms:['健身','训练']}],minimumSupportingWorks:2};
function hit(i,title='居家健身训练',creatorId='1'){return {scope,hitId:`h${creatorId}_${i}`,platform:'bilibili',creatorId,creatorUrl:`https://space.bilibili.com/${creatorId}`,name:'测试',bio:null,observedAt:asOf,source:{kind:'work_search',keyword:'测试',pageToken:null,rank:i+1,url:`https://www.bilibili.com/video/BV${i}/`},work:{id:`BV${i}`,url:`https://www.bilibili.com/video/BV${i}/`,title,publishedAt:`2026-11-${String(i+1).padStart(2,'0')}T00:00:00Z`}};}
function fixture(hits,selection='curated'){const merged=mergeSearchHits({scope,sourceKind:'synthetic',asOf,hits});return {merged,quality:{scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:true,profileComplete:true}))),coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection,contiguous:selection==='recent_chronological',workIds:[...new Set([...c.evidence].sort((a,b)=>(b.work.publishedAt??'').localeCompare(a.work.publishedAt??'')||a.work.id.localeCompare(b.work.id)).map(e=>e.work.id))]}))}};}
const evaluate=(f,r=rule)=>triageCandidates(f.merged,r,f.quality);
test('partial, topic-supported, and absent signals remain distinct without negative or human confirmation',()=>{
 const f=fixture([hit(0,'居家记录'),hit(1,'居家健身','2'),hit(2,'料理教程','3')]);const rows=new Map(evaluate(f).results.map(r=>[r.candidateKey,r]));
 assert.equal(rows.get('bilibili:1').state,'potentially_relevant');assert.equal(rows.get('bilibili:2').state,'needs_evidence');assert.equal(rows.get('bilibili:3').state,'unclassified');
 for(const r of rows.values()){assert.equal(r.shortlistConfirmed,false);assert.equal(r.plan.executionAllowed,false);assert.equal(r.commercialFit,'not_assessed');}
});
test('ten complete recent contiguous works permit only content-rule recommendation; same curated set does not',()=>{
 const hits=Array.from({length:10},(_,i)=>hit(i));const ready=evaluate(fixture(hits,'recent_chronological')).results[0];assert.equal(ready.state,'recommendable');assert.equal(ready.usableRecentWorkCount,10);assert.equal(ready.shortlistConfirmed,false);
 const curated=evaluate(fixture(hits)).results[0];assert.equal(curated.state,'needs_evidence');assert.ok(curated.gaps.includes('recent_chronological_coverage_unverified'));
});
test('missing or truncated completeness, stale observations and old publications cannot pass recommendation',()=>{
 for(const change of ['missing','truncated','stale','old']){const hits=Array.from({length:10},(_,i)=>hit(i));if(change==='stale')for(const h of hits)h.observedAt='2026-11-10T00:00:00Z';if(change==='old')for(const h of hits)h.work.publishedAt='2025-01-01T00:00:00Z';const f=fixture(hits,'recent_chronological');if(change==='missing')f.quality.evidence=[];if(change==='truncated')f.quality.evidence[0].titleComplete=false;assert.notEqual(evaluate(f).results[0].state,'recommendable',change);}
});
test('duplicate observations never increase distinct work support or sample count',()=>{
 const h=hit(0),same={...structuredClone(h),hitId:'duplicate',source:{...h.source,pageToken:'other'}};const r=evaluate(fixture([h,same],'recent_chronological')).results[0];assert.equal(r.works.length,1);assert.equal(r.independentSupportingWorkCount,1);assert.notEqual(r.state,'recommendable');
});
test('attribution conflict is reviewed even if another title supports the topic',()=>{
 const f=fixture([hit(0),hit(0,'居家健身','2')]);for(const r of evaluate(f).results){assert.equal(r.state,'needs_review');assert.equal(r.independentSupportingWorkCount,0);}
});
test('snapshot, project and foreign-work quality records fail rather than borrowing coverage',()=>{
 for(const change of ['scope','digest','work','evidence']){const f=fixture([hit(0)]);if(change==='scope')f.quality.scope={...scope,projectId:'other'};if(change==='digest')f.quality.coverage[0].evidenceDigest='wrong';if(change==='work')f.quality.coverage[0].workIds=['foreign'];if(change==='evidence')f.quality.evidence[0].evidenceId='foreign';assert.throws(()=>evaluate(f));}
});
test('dimensions split over different works are not glued into one topic-supporting work',()=>{
 const r=evaluate(fixture([hit(0,'居家生活'),hit(1,'健身心得')])).results[0];assert.equal(r.state,'potentially_relevant');assert.equal(r.independentSupportingWorkCount,0);
});
test('profile keyword shortcut and caller single-work threshold do not bypass sample fences',()=>{
 const h=hit(0,'闲聊');h.bio='居家健身';const r=evaluate(fixture([h]),{...rule,minimumSupportingWorks:1}).results[0];assert.equal(r.state,'needs_evidence');assert.equal(r.independentSupportingWorkCount,0);assert.notEqual(r.state,'recommendable');
});

test('explicit exclusion remains a review condition despite otherwise complete sample',()=>{
 const hits=Array.from({length:10},(_,i)=>hit(i));hits[0].work.title='不做居家健身';const r=evaluate(fixture(hits,'recent_chronological'),{...rule,excludedTerms:['不做']}).results[0];assert.equal(r.state,'needs_review');assert.ok(r.gaps.includes('excluded_terms_need_review'));assert.equal(r.plan.executionAllowed,false);
});

test('support outside the declared selected sample cannot count as eligible support and has an explicit gap',()=>{
 const f=fixture(Array.from({length:12},(_,i)=>hit(i,i<2?'居家健身':'日常闲聊')),'recent_chronological');f.quality.coverage[0].workIds=f.quality.coverage[0].workIds.slice(0,10);const r=evaluate(f).results[0];assert.equal(r.independentSupportingWorkCount,2);assert.equal(r.eligibleSupportingWorkCount,0);assert.equal(r.state,'needs_evidence');assert.ok(r.gaps.includes('independent_topic_support_below_minimum'));
});

test('a claimed contiguous sample cannot omit a known newer work and still recommend',()=>{
 const f=fixture(Array.from({length:12},(_,i)=>hit(i)),'recent_chronological');f.quality.coverage[0].workIds=f.quality.coverage[0].workIds.slice(2);const r=evaluate(f).results[0];assert.equal(r.state,'needs_evidence');assert.ok(r.gaps.includes('recent_chronological_coverage_unverified'));
});
