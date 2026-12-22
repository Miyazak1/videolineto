import {hash,mergeSearchHits} from './candidates.mjs';
import {normalizeMatchRule} from './matching.mjs';
import {triageCandidates} from './triage.mjs';
import {summarizeWorks} from './analytics.mjs';
import {assessAccountType,personalIpDecision} from './account-type.mjs';
import {samplingBudget} from './sampling-budget.mjs';

// Isolated read-only trial contract. No project identifiers, paths or browser
// configuration are accepted from the demand form.
export function validateSearchNeed(input) {
  if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).some(k=>!['keywords','rule','maxAuthors','maxWorks','maxMinutes','maxNavigations','personalIpOnly','targetedSupplement','recentSampleTarget'].includes(k)))throw new TypeError('invalid demand fields');
  if(!Array.isArray(input.keywords)||input.keywords.length<1||input.keywords.length>6||input.keywords.some(k=>typeof k!=='string'||!k.trim()||k.length>80))throw new TypeError('需要1—6个搜索词，每项不超过80字');
  const need={keywords:[...new Set(input.keywords.map(k=>k.trim()))],rule:normalizeMatchRule(input.rule),maxAuthors:input.maxAuthors??4,maxWorks:input.maxWorks??6,maxMinutes:input.maxMinutes??8,maxNavigations:input.maxNavigations??40};
  for(const[k,min,max]of[['maxAuthors',1,30],['maxWorks',2,10],['maxMinutes',1,15],['maxNavigations',3,180]])if(!Number.isSafeInteger(need[k])||need[k]<min||need[k]>max)throw new TypeError(`invalid ${k}`);
  for(const k of ['personalIpOnly','targetedSupplement']){if(input[k]!==undefined&&typeof input[k]!=='boolean')throw new TypeError(`invalid ${k}`);need[k]=input[k]??true;}
  if(need.maxWorks<Math.max(2,need.rule.minimumSupportingWorks))throw new TypeError('作品上限不能少于内容支持门槛');
  if(Object.hasOwn(input,'recentSampleTarget')){samplingBudget(input);need.recentSampleTarget=input.recentSampleTarget;}
  return need;
}

export function evaluateSearchRun(run) {
  const need=validateSearchNeed(run.need),merged=mergeSearchHits({scope:run.scope,sourceKind:run.sourceKind,asOf:run.updatedAt,hits:run.hits});
  const marks=new Set(run.completeTitleHitIds),quality={scope:run.scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:e.work?e.hitIds.every(id=>marks.has(id)):null,profileComplete:null}))),coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'unknown',contiguous:false,workIds:[...new Set(c.evidence.filter(e=>e.work).map(e=>e.work.id))].slice(0,30)}))};
  const triage=triageCandidates(merged,need.rule,quality);
  const keys=['platform','creatorId','workId','sourceUrl','publishedAt','observedAt','providerDataAt','freshness','metrics','workType'];
  return {merged,quality,triage,authors:merged.candidates.map(c=>{const content=triage.results.find(r=>r.candidateKey===c.key),accountType=assessAccountType(c,run.accountEvidence??[],content.works);return({creatorId:c.creatorId,name:c.profile.name,profileUrl:`https://www.douyin.com/user/${c.creatorId}`,triage:content,accountType,decision:need.personalIpOnly?personalIpDecision(content,accountType):{state:content.state,recommendable:content.state==='recommendable',reason:'content_only'},
    statistics:summarizeWorks(run.observations.filter(w=>w.creatorId===c.creatorId).map(w=>Object.fromEntries(keys.map(k=>[k,w[k]]))),{platform:'douyin',creatorId:c.creatorId,asOf:run.updatedAt,windowDays:180,maxWorks:need.maxWorks}),
    sampling:run.sampling.find(s=>s.creatorId===c.creatorId)??{state:'not_sampled'},sources:c.evidence.map(e=>({url:e.source.url,keyword:e.source.keyword,kind:e.source.kind,observedAt:e.observedAt}))});}),
    businessWrites:0,paidCalls:0,shortlistConfirmed:false,precisionEvaluation:'pending_independent_human_labels',statisticsScope:'observed_response_sample_not_page_verified_or_full_account',executionAllowed:false};
}
