import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {hash} from '../src/discovery/candidates.mjs';
import {loadIsolation,parseOptions,within} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--isolation-manifest','--out-file','--goal-id']);
const m=loadIsolation(o['--isolation-manifest']);
assert(within(o['--out-file'],m.reportsRoot));
const c=JSON.parse(await fs.readFile(path.join(m.runRoot,'chat-config.json'),'utf8'));
const db=new DatabaseSync(c.durableGoalDatabase,{readOnly:true});
const number=v=>v===null||v===undefined?null:typeof v==='object'?Number(v.numerator)/Number(v.denominator):Number(v);
try{
 const goalId=o['--goal-id']??'target_3c6ce605ed434abc885bdae25ef0eed3';assert(/^target_[a-f0-9]{32}$/.test(goalId));
 const goals=db.prepare('SELECT id,state,authorization,checkpoint,reason FROM goals WHERE id=?').all(goalId);assert.equal(goals.length,1);
 const rows=db.prepare('SELECT c.goal,c.creator,c.assessment,o.row,o.digest,o.source_kind FROM candidates c JOIN observations o ON o.id=c.observation WHERE c.goal=? ORDER BY c.ordinal').all(goalId);
 const samples=rows.map(record=>{
  const r=JSON.parse(record.row),s=r.statisticsByType?.video;
  assert.equal(hash(r),record.digest);assert.equal(record.source_kind,'live_browser');
  if(!s){assert.equal(record.assessment,'excluded');assert.equal(r.ownership.state,'institution_official');return {goalId:record.goal,creatorId:record.creator,name:r.name,assessment:record.assessment,ownership:r.ownership.state,followers:null,sampleCount:0,metrics:{},evidenceDigest:record.digest,invisiblePlaysUsed:false,shortlistConfirmed:false,notSampledReason:'institution_excluded_before_collection'};}
  assert.equal(new Set(s.works.map(w=>w.workId)).size,s.works.length);
  assert.equal(s.sampleCount,s.works.length);
  const metrics={};
  for(const k of ['likes','comments','favorites','shares']){
   const values=s.works.filter(w=>w.metrics[k]?.status==='available').map(w=>number(w.metrics[k].value)).sort((a,b)=>a-b);
   assert(values.every(v=>v!==null&&Number.isFinite(v)&&v>=0));
   const n=values.length,median=n?(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null;
   const mean=n?values.reduce((a,b)=>a+b,0)/n:null,max=n?values.at(-1):null;
   assert.equal(number(s.metrics[k].median),median);assert.equal(number(s.metrics[k].mean),mean);assert.equal(number(s.metrics[k].max),max);
   assert.equal(s.metrics[k].validCount,n);assert.equal(s.metrics[k].missingCount,s.works.length-n);
   metrics[k]={valid:n,missing:s.works.length-n,median,mean,max};
  }
  assert(s.works.every(w=>w.metrics.plays?.value===null&&w.metrics.plays?.status!=='available'));
  assert.equal(r.shortlistConfirmed,false);
  return {goalId:record.goal,creatorId:record.creator,name:r.name,assessment:record.assessment,ownership:r.ownership.state,followers:r.basicData?.followers?.value??null,sampleCount:s.sampleCount,metrics,evidenceDigest:record.digest,observedAt:s.asOf,invisiblePlaysUsed:false,shortlistConfirmed:false};
 });
 const events=db.prepare('SELECT kind,at,detail FROM events WHERE goal=? ORDER BY id').all(goalId).map(e=>({...e,detail:JSON.parse(e.detail)}));
 const report={observedAt:new Date().toISOString(),goals:goals.map(g=>({...g,checkpoint:JSON.parse(g.checkpoint)})),samples,events,scope:'read_only_real_platform_samples_not_accuracy_or_endurance_acceptance'};
 await fs.writeFile(o['--out-file'],JSON.stringify(report,null,2));
 console.log(JSON.stringify({goals:goals.map(g=>({id:g.id,state:g.state,reason:g.reason})),samples:samples.map(({name,assessment,followers,sampleCount,metrics})=>({name,assessment,followers,sampleCount,metrics})),audit:'passed'}));
}finally{db.close();}
