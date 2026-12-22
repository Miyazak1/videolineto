import test from 'node:test';import assert from 'node:assert/strict';
import{classifyDouyinCohortSample,summarizeDouyinCohort}from'../src/discovery/douyin-coverage-cohort.mjs';
const uid='MS4synthetic_author',at='2026-12-03T00:00:00Z';
const detail=id=>({access:'no_explicit_access_prompt',routeMatches:true,workUiVisible:true,workId:id,response:{workId:id,creatorId:uid,publishedAt:'2026-11-20T00:00:00Z'}});
function fixture(){return{sampleId:'n01',cohort:'new',group:'synthetic',seedWorkId:'seed',creatorId:uid,issues:[],seedBefore:detail('seed'),seedAfter:detail('seed'),control:detail('control'),
 profile:{access:'no_explicit_access_prompt',domWorkIds:['control'],pages:[{requestCursor:'0',nextCursor:'100',hasMore:false,statusCode:0,rawCount:1,
  works:[{workId:'control',creatorId:uid,publishedAt:'2026-11-10T00:00:00Z',isTop:0}]}]}};}
test('absence requires live stable seed, visible positive control and covered profile',()=>{
 assert.equal(classifyDouyinCohortSample(fixture()).state,'confirmed_absent_from_observed_profile');
 for(const mutate of [r=>r.seedAfter=null,r=>r.control.access='login_prompt',r=>r.profile.domWorkIds=[],r=>r.profile.pages[0].requestCursor='100',r=>r.profile.pages[0].hasMore=null]){
  const r=fixture();mutate(r);assert.equal(classifyDouyinCohortSample(r).state,'inconclusive');
 }
});
test('a pin older than seed cannot alone prove chronological coverage',()=>{
 const r=fixture();r.profile.pages[0].hasMore=true;r.profile.pages[0].works[0].isTop=1;
 assert.equal(classifyDouyinCohortSample(r).state,'inconclusive');
});
test('presence is an observed seed; duplicate author is not a second independent sample',()=>{
 const r=fixture();r.profile.pages[0].works.push({workId:'seed',creatorId:uid,publishedAt:'2026-11-20T00:00:00Z',isTop:0});r.profile.pages[0].rawCount=2;
 assert.equal(classifyDouyinCohortSample(r).state,'listed');
 r.status='duplicate_author';r.duplicateOf='earlier';assert.equal(classifyDouyinCohortSample(r).state,'duplicate_author');
});
test('old cases, controls and failed observations cannot inflate new sample rate',()=>{
 const one=fixture(),old={...fixture(),sampleId:'h01',cohort:'historical_recheck'},failed={...fixture(),sampleId:'n02',seedBefore:null,creatorId:null};
 const report=summarizeDouyinCohort({version:'douyin-coverage-cohort.1',sourceKind:'synthetic',finishedAt:at,samples:[one,old,failed],plan:{samples:[one,old,failed]}});
 assert.deepEqual(report.newSamples.absenceFraction,{numerator:1,denominator:1});assert.equal(report.newSamples.inconclusive,1);
 assert.equal(report.historicalRechecks.confirmedAbsent,1);assert.equal(report.controls.verified,2);
});
test('summary independently prevents repeated stable author IDs from inflating the denominator',()=>{
 const a=fixture(),b={...fixture(),sampleId:'n02'};
 const report=summarizeDouyinCohort({version:'douyin-coverage-cohort.1',sourceKind:'synthetic',finishedAt:at,samples:[a,b],plan:{samples:[a,b]}});
 assert.equal(report.newSamples.comparable,1);assert.equal(report.newSamples.duplicateAuthors,1);
});
