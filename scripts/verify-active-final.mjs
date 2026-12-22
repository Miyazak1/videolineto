import fs from 'node:fs/promises';import assert from 'node:assert/strict';import {hash} from '../src/discovery/candidates.mjs';
const root=process.argv[2];assert(/^E:\/CodexData\/build\/videoline\/active-discovery-20261209-\d{2}$/.test(root??''));
const read=async p=>JSON.parse(await fs.readFile(p,'utf8')),report=await read(root+'/final-projection-01.json'),plan=await read(root+'/plan.json'),original=await read('E:/CodexData/build/videoline/qualification-review-20261209-01/qualification-audit-01.json');
assert.equal(hash(plan.criteria),hash(original.goal.criteria));assert.equal(plan.criteriaDigest,original.goal.criteriaDigest);assert.equal(plan.originalGoalId,original.goal.id);assert.equal(hash(plan),report.planDigest);
const number=v=>v==null?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v),stats=[];
for(const r of report.rows){assert(!plan.excludeCreatorIds.includes(r.creatorId));if(!r.statistics){assert.equal(r.preflightState,'held');continue;}assert.equal(r.preflightState,'ready_for_metrics');
 const capture=await read(r.captureRef);assert.equal(hash(capture),r.captureDigest);const raw=capture.rows.find(x=>x.creatorId===r.creatorId);assert(raw);const rawWorks=new Map(raw.recent.works.filter(w=>w.creatorId===r.creatorId).map(w=>[w.workId,w]));
 for(const type of ['video','image']){const s=r.statistics[type];assert.equal(s.works.length,s.sampleCount);assert.equal(new Set(s.works.map(w=>w.workId)).size,s.sampleCount);
  for(const k of ['likes','comments','favorites','shares']){const values=s.works.filter(w=>w.metrics[k]?.status==='available').map(w=>number(w.metrics[k].value)).sort((a,b)=>a-b);assert(values.every(v=>Number.isSafeInteger(v)&&v>=0));
   const n=values.length,median=n?(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null,mean=n?values.reduce((sum,v)=>sum+v,0)/n:null,max=n?values.at(-1):null;
   assert.equal(number(s.metrics[k].median),median);assert.equal(number(s.metrics[k].mean),mean);assert.equal(number(s.metrics[k].max),max);assert.equal(s.metrics[k].validCount,n);assert.equal(s.metrics[k].missingCount,s.sampleCount-n);
  }
  assert.equal(s.scope.creatorId,r.creatorId);assert(s.works.every(w=>(!w.creatorId||w.creatorId===r.creatorId)&&rawWorks.has(w.workId)&&rawWorks.get(w.workId).sourceUrl===w.sourceUrl&&w.metrics.plays.value===null));
 }
 if(r.state==='matched'){assert(r.followers>=original.goal.criteria.minFollowers);assert(r.assessment.validLikesSamples>=original.goal.criteria.minSamples);assert(r.assessment.medianLikes>=original.goal.criteria.minMedianLikes);assert(['personal_ip','personal_with_team'].includes(r.ownership));}
 stats.push({creatorId:r.creatorId,videoSamples:r.statistics.video.sampleCount,imageSamples:r.statistics.image.sampleCount,independentMedianMeanMaxCheck:true});
}
assert.equal(report.rows.length,23);assert.equal(stats.length,9);assert.equal(stats.reduce((n,r)=>n+r.videoSamples,0),report.videoSamples);assert.equal(report.counts.matched,report.rows.filter(r=>r.state==='matched').length);
const tests=await fs.readFile(root+'/regression-final-02.txt','utf8');assert(/tests 546/.test(tests)&&/pass 546/.test(tests)&&/fail 0/.test(tests));
const value={at:new Date().toISOString(),passed:true,originalCriteriaExactlyUnchanged:true,completeFrozenAuthors:23,metricsAfterPreflight:9,independentStatisticRows:stats.length,videoSamples:report.videoSamples,imageSamples:report.imageSamples,counts:report.counts,
 fullRegression:{tests:546,passed:546,failed:0},finalProjectionDigest:hash(report),businessWrites:0,rows:stats};
await fs.writeFile(root+'/final-verification-01.json',JSON.stringify(value,null,2),{flag:'wx'});console.log(JSON.stringify({...value,rows:undefined},null,2));
