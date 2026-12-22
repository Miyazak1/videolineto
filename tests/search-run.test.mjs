import test from 'node:test';import assert from 'node:assert/strict';
import {validateSearchNeed,evaluateSearchRun} from '../src/discovery/search-run.mjs';
const need={keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],excludedTerms:[]}};
test('demand rejects path/scope injection and impossible sampling budget',()=>{
 assert.throws(()=>validateSearchNeed({...need,projectId:'other'}));assert.throws(()=>validateSearchNeed({...need,maxWorks:1}));assert.throws(()=>validateSearchNeed({...need,keywords:[]}));
 assert.equal(validateSearchNeed({...need,keywords:[' 留学 ','留学']}).keywords.length,1);
});
test('run isolates stable identities, deduplicates evidence and cannot promote incomplete titles',()=>{
 const scope={projectId:'trial',runId:'r1',queryId:'q1'},creatorId='MS4test00000001',at='2026-12-04T00:00:00.000Z';
 const hits=[1,2].map(i=>({scope,hitId:`h${i}`,platform:'douyin',creatorId,creatorUrl:`https://www.douyin.com/user/${creatorId}`,name:'留学',bio:null,observedAt:at,source:{kind:'browser_profile_work',keyword:'留学',pageToken:null,rank:i,url:`https://www.douyin.com/video/770000000000000000${i}`},work:{id:`770000000000000000${i}`,url:`https://www.douyin.com/video/770000000000000000${i}`,title:'留学申请',publishedAt:at}}));
 const run={need,scope,sourceKind:'synthetic',updatedAt:at,hits:[...hits,hits[0]],completeTitleHitIds:[],observations:[],sampling:[]};
 let r=evaluateSearchRun(run);assert.equal(r.merged.candidateCount,1);assert.notEqual(r.authors[0].triage.state,'recommendable');assert.equal(r.authors[0].statistics.metrics.plays.mean,null);
 run.completeTitleHitIds=['h1','h2'];r=evaluateSearchRun(run);assert.equal(r.authors[0].triage.state,'recommendable');assert.equal(r.shortlistConfirmed,false);assert.match(r.precisionEvaluation,/pending/);
 run.hits[0]={...hits[0],scope:{...scope,projectId:'foreign'}};assert.throws(()=>evaluateSearchRun(run),/cross-project/);
});
test('personal-only final decision never promotes official or unverified profile positioning',()=>{
 const scope={projectId:'trial',runId:'r1',queryId:'q1'},creatorId='MS4test00000001',at='2026-12-04T00:00:00.000Z';
 const hits=[1,2].map(i=>({scope,hitId:`h${i}`,platform:'douyin',creatorId,creatorUrl:`https://www.douyin.com/user/${creatorId}`,name:'武汉新东方留学',bio:'留学申请',observedAt:at,source:{kind:'browser_profile_work',keyword:'留学',pageToken:null,rank:i,url:`https://www.douyin.com/video/770000000000000000${i}`},work:{id:`770000000000000000${i}`,url:`https://www.douyin.com/video/770000000000000000${i}`,title:'留学申请',publishedAt:at}}));
 const run={need,scope,sourceKind:'synthetic',updatedAt:at,hits,completeTitleHitIds:['h1','h2'],observations:[],sampling:[],accountEvidence:[{creatorId,name:'武汉新东方留学',bio:'留学申请',visibleText:'武汉新东方留学 留学申请',sourceUrl:'https://www.douyin.com/search/test',observedAt:at}]};
 let a=evaluateSearchRun(run).authors[0];assert.equal(a.triage.state,'recommendable');assert.equal(a.decision.state,'excluded_official');assert.equal(a.decision.recommendable,false);
 run.accountEvidence=[];a=evaluateSearchRun(run).authors[0];assert.equal(a.decision.state,'account_type_review');assert.equal(a.decision.recommendable,false);
 assert.throws(()=>validateSearchNeed({...need,personalIpOnly:'yes'}));
});
