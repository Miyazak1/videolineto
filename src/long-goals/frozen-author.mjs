import {hash} from '../discovery/candidates.mjs';
import {evaluateSearchRun} from '../discovery/search-run.mjs';
import {requireValue} from './contract.mjs';

export function validateFrozenAuthorPlan(plan){
 requireValue(plan?.mode==='frozen_author'&&/^target_[a-f0-9]{32}$/.test(plan.goalId)&&typeof plan.criteriaDigest==='string'&&/^[a-f0-9]{64}$/.test(plan.criteriaDigest),'invalid_frozen_author_plan');
 const page=plan.source?.packet;requireValue(page&&hash(page)===plan.source.digest&&page.sourceKind==='live_browser'&&/^MS4[A-Za-z0-9_-]{7,197}$/.test(plan.creatorId)&&page.authors?.some(a=>a.creatorId===plan.creatorId),'invalid_frozen_author_source');
 requireValue(typeof page.keyword==='string'&&typeof page.observedAt==='string'&&Number.isFinite(Date.parse(page.observedAt))&&Buffer.byteLength(JSON.stringify(plan))<=500000,'invalid_frozen_author_source');
 return plan;
}
export function frozenAuthorSeed({plan,need,runId}){
 validateFrozenAuthorPlan(plan);requireValue(need.keywords.includes(plan.source.packet.keyword),'frozen_author_keyword_out_of_scope');
 const p=plan.source.packet,a=p.authors.find(a=>a.creatorId===plan.creatorId),scope={projectId:'durable_discovery',runId,queryId:'frozen_author'},at=p.observedAt;
 const seed={version:'douyin-search-trial.1',strategyVersion:'frozen-discovery-page-author.1',sourceKind:'live_browser',scope,need,needDigest:hash(need),startedAt:at,updatedAt:at,finishedAt:at,state:'completed',stopReason:'frozen_author_from_saved_discovery_page',hits:[{scope,hitId:'h_'+hash({goalId:plan.goalId,page:plan.source.digest,creator:a.creatorId}).slice(0,32),platform:'douyin',creatorId:a.creatorId,creatorUrl:'https://www.douyin.com/user/'+a.creatorId,name:a.name,bio:a.bio,observedAt:at,source:{kind:'user_search',keyword:p.keyword,pageToken:p.requestCursor,rank:1,url:'https://www.douyin.com/search/'+encodeURIComponent(p.keyword)},work:null}],completeTitleHitIds:[],accountEvidence:[{...a,sourceUrl:'https://www.douyin.com/search/'+encodeURIComponent(p.keyword),observedAt:at}],titleBindings:[],observations:[],sampling:[],searches:[],events:[],navigations:0,paidCalls:0,businessWrites:0,discoveryOrigin:{goalId:plan.goalId,criteriaDigest:plan.criteriaDigest,pageDigest:plan.source.digest,pageId:plan.source.pageId,originalObservedAt:at,notNewSearch:true}};
 seed.result=evaluateSearchRun(seed);return seed;
}
