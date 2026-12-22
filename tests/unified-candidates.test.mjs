import test from'node:test';import assert from'node:assert/strict';import{hash}from'../src/discovery/candidates.mjs';import{evaluateSearchRun}from'../src/discovery/search-run.mjs';
import{buildUnifiedCandidates,decideUnifiedAction}from'../src/discovery/unified-candidates.mjs';
const at='2026-12-04T06:00:00.000Z',scope={projectId:'p',runId:'r',queryId:'q'},id='MS4testunified00000001';
function fixture(){const source={version:'douyin-search-trial.1',sourceKind:'synthetic',scope,need:{keywords:['留学'],rule:{groups:[{id:'topic',terms:['留学']}],excludedTerms:[]}},updatedAt:at,hits:[],observations:[],sampling:[],completeTitleHitIds:[],accountEvidence:[]};
 for(let i=1;i<=2;i++){const w='770000000000000000'+i,hitId='h'+i;source.hits.push({scope,hitId,platform:'douyin',creatorId:id,creatorUrl:'https://www.douyin.com/user/'+id,name:'张老师',bio:null,observedAt:'2026-12-04T05:59:00.000Z',source:{kind:'browser_profile_work',keyword:'留学',pageToken:null,rank:i,url:'https://www.douyin.com/video/'+w},work:{id:w,url:'https://www.douyin.com/video/'+w,title:'留学申请经验',publishedAt:'2026-12-01T00:00:00.000Z'}});source.completeTitleHitIds.push(hitId);}
 source.result=evaluateSearchRun(source);const bio='我是张老师，英国大学毕业',row={creatorId:id,status:'profile_bound',sourceUrl:'https://www.douyin.com/user/'+id,finalUrlMatches:true,headerText:'张老师 '+bio,headerNodes:[{text:bio}],response:{creatorId:id,name:'张老师',bio,enterpriseVerifyReason:'',customVerify:'',observedAt:at},profileResponseWorks:[],profileCards:[],issues:[]};
 return{source,captures:[{version:'account-ownership-capture.1',scope:{projectId:'p',runId:'capture'},sourceRunDigest:hash(source),targets:[{creatorId:id}],rows:[row],updatedAt:at,state:'completed'}]};}
test('action gates keep institutions excluded and teams separate regardless of interaction popularity',()=>{
 const content={state:'recommendable',blockingGaps:[]};assert.equal(decideUnifiedAction({state:'institution_official'},content).kind,'exclude_institution');
 assert.equal(decideUnifiedAction({state:'personal_with_team'},content).kind,'verify_relationship');assert.equal(decideUnifiedAction({state:'personal_ip'},content).kind,'priority_review');
 assert.equal(decideUnifiedAction({state:'personal_ip'},{state:'needs_evidence',blockingGaps:['missing']}).kind,'supplement_content');
});
test('composes one frozen identity with explicit source times, unknown plays and no business action',()=>{
 const f=fixture(),r=buildUnifiedCandidates({...f,asOf:at});assert.equal(r.candidateCount,1);assert.equal(r.rows[0].action.kind,'priority_review');assert.equal(r.rows[0].statistics.metrics.plays.mean,null);
 assert.equal(r.rows[0].statisticsEvidence.newProfileCardMetricsUsed,false);assert.equal(r.rows[0].shortlistConfirmed,false);assert.equal(r.businessWrites,0);
});
test('duplicate captures, foreign projects, missing coverage and future receipts cannot be mixed',()=>{
 const f=fixture();assert.throws(()=>buildUnifiedCandidates({...f,captures:[...f.captures,...f.captures],asOf:at}),/duplicate/);
 assert.throws(()=>buildUnifiedCandidates({...f,captures:[],asOf:at}),/incomplete/);
 assert.throws(()=>buildUnifiedCandidates({...f,captures:[{...f.captures[0],scope:{projectId:'foreign'}}],asOf:at}),/snapshot mismatch/);
 assert.throws(()=>buildUnifiedCandidates({...f,asOf:'2026-12-03T00:00:00Z'}),/evaluation time/);
});
test('later reanalysis does not refresh stale profile or old content observations',()=>{
 const f=fixture(),r=buildUnifiedCandidates({...f,asOf:'2026-12-20T06:00:00.000Z'});assert.equal(r.rows[0].ownership.state,'needs_review');assert.notEqual(r.rows[0].action.kind,'priority_review');assert.equal(r.rows[0].statisticsEvidence.observedAtTo,null);
});
