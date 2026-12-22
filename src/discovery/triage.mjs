import {hash,canonical} from './candidates.mjs';
import {hasTerm,normalizeMatchRule} from './matching.mjs';

const demand=(condition,message)=>{if(!condition)throw new TypeError(message);};
const DAY=86400000;
// A content triage, not authorization, a scheduler, or a commercial-fit decision.
export function triageCandidatesLegacy(merged,ruleInput,quality){
 demand(merged?.version==='candidate-evidence.1','merged evidence required');
 demand(quality&&canonical(quality.scope)===canonical(merged.scope),'quality scope mismatch');
 demand(quality.mergedDigest===hash(merged),'quality does not bind this snapshot');
 demand(Array.isArray(quality.evidence)&&Array.isArray(quality.coverage),'quality records required');
 const rule=normalizeMatchRule(ruleInput),policy={minimumRecentWorks:10,maximumWorks:30,recentDays:180,observationAgeDays:7,minimumSupportingWorks:Math.max(2,rule.minimumSupportingWorks)};
 const allEvidence=new Set(merged.candidates.flatMap(c=>c.evidence.map(e=>e.evidenceId)));
 const marks=new Map();
 for(const m of quality.evidence){demand(m&&allEvidence.has(m.evidenceId)&&!marks.has(m.evidenceId),'unknown or duplicate evidence quality');demand([true,false,null].includes(m.titleComplete)&&[true,false,null].includes(m.profileComplete),'explicit field completeness required');marks.set(m.evidenceId,m);}
 const candidates=new Map(merged.candidates.map(c=>[c.key,c])),coverage=new Map();
 for(const receipt of quality.coverage){const c=candidates.get(receipt.candidateKey);demand(c&&!coverage.has(c.key),'unknown or duplicate candidate coverage');demand(receipt.evidenceDigest===hash(c.evidence),'coverage snapshot mismatch');demand(['curated','recent_chronological','unknown'].includes(receipt.selection),'explicit selection required');demand(typeof receipt.contiguous==='boolean'&&Array.isArray(receipt.workIds)&&new Set(receipt.workIds).size===receipt.workIds.length&&receipt.workIds.length<=30,'bounded unique coverage required');const ids=new Set(c.evidence.filter(e=>e.work).map(e=>e.work.id));demand(receipt.workIds.every(id=>ids.has(id)),'coverage contains foreign work');coverage.set(c.key,receipt);}
 const groups=text=>rule.groups.filter(g=>g.terms.some(term=>hasTerm(text,term))).map(g=>({groupId:g.id,terms:g.terms.filter(term=>hasTerm(text,term))}));
 const asOf=Date.parse(merged.asOf),cutoff=asOf-policy.recentDays*DAY;
 const results=merged.candidates.map(c=>{
  const reasons=[],gaps=[],actions=[];
  const profile=c.profile.state==='consistent'?groups([c.profile.name,c.profile.bio].filter(Boolean).join('\n')):[];
  const profileComplete=c.profileEvidenceIds.length>0&&c.profileEvidenceIds.every(id=>marks.get(id)?.profileComplete===true);
  const excludedProfile=c.profile.state==='consistent'?rule.excludedTerms.filter(t=>hasTerm([c.profile.name,c.profile.bio].filter(Boolean).join('\n'),t)):[];
  const byWork=new Map();for(const e of c.evidence)if(e.work){if(!byWork.has(e.work.id))byWork.set(e.work.id,[]);byWork.get(e.work.id).push(e);}
  const works=[...byWork].map(([workId,versions])=>{
   const latest=versions.reduce((a,b)=>a.observedAt>b.observedAt?a:b).observedAt,current=versions.filter(e=>e.observedAt===latest);
   const titles=new Set(current.map(e=>e.work.title)),dates=new Set(versions.map(e=>e.work.publishedAt).filter(Boolean));
   const conflict=versions.some(e=>e.workAttribution!=='consistent')||titles.size!==1||dates.size>1;
   const title=titles.size===1?current[0].work.title:null,publishedAt=dates.size===1?[...dates][0]:null;
   const excludedTerms=title?rule.excludedTerms.filter(t=>hasTerm(title,t)):[];
   const matches=!conflict&&title&&!excludedTerms.length?groups(title):[];
   const fresh=asOf-Date.parse(latest)<=policy.observationAgeDays*DAY;
   const complete=current.every(e=>marks.get(e.evidenceId)?.titleComplete===true);
   const recent=publishedAt!==null&&Date.parse(publishedAt)>=cutoff;
   const supporting=matches.length>0&&rule.groups.every(g=>matches.some(m=>m.groupId===g.id)||profileComplete&&profile.some(m=>m.groupId===g.id));
   return {workId,title,publishedAt,observedAt:latest,evidenceIds:current.map(e=>e.evidenceId),conflict,excludedTerms,matches,fresh,complete,recent,supporting};
  }).sort((a,b)=>(b.publishedAt??'').localeCompare(a.publishedAt??'')||a.workId.localeCompare(b.workId));
  const inspected=works.slice(0,policy.maximumWorks),safe=inspected.filter(w=>!w.conflict&&w.complete&&w.fresh&&w.recent&&w.title!==null),supporting=safe.filter(w=>w.supporting);
  const signals=new Set([...profile.map(m=>m.groupId),...inspected.filter(w=>!w.conflict).flatMap(w=>w.matches.map(m=>m.groupId))]);
  const completeTopic=profile.length===rule.groups.length||inspected.some(w=>w.supporting);
  const conflict=c.profile.state!=='consistent'||works.some(w=>w.conflict),exclusion=excludedProfile.length>0||works.some(w=>w.excludedTerms.length);
  const receipt=coverage.get(c.key),selected=receipt?.workIds??[];
  const chronological=receipt?.selection==='recent_chronological'&&receipt.contiguous&&canonical(selected)===canonical(works.slice(0,selected.length).map(w=>w.workId));
  const safeSelected=safe.filter(w=>selected.includes(w.workId));
  const eligibleSupporting=supporting.filter(w=>selected.includes(w.workId));
  if(signals.size)reasons.push({code:'topic_signals',groups:[...signals].sort()});
  if(profile.length)reasons.push({code:'profile_terms',evidenceIds:c.profileEvidenceIds,matches:profile});
  if(inspected.some(w=>w.matches.length))reasons.push({code:'work_terms',workIds:inspected.filter(w=>w.matches.length).map(w=>w.workId)});
  if(conflict)gaps.push('identity_or_text_conflict');if(exclusion)gaps.push('excluded_terms_need_review');
  if(!completeTopic)gaps.push('topic_dimensions_not_supported_together');
  if(!profileComplete)gaps.push('profile_completeness_unknown_or_truncated');
  if(works.some(w=>!w.complete))gaps.push('titles_incomplete_or_unknown');
  if(works.some(w=>!w.fresh))gaps.push('observations_stale');
  if(works.some(w=>!w.recent))gaps.push('publication_old_or_unknown');
  if(!chronological)gaps.push('recent_chronological_coverage_unverified');
  if(safeSelected.length<policy.minimumRecentWorks)gaps.push('recent_complete_sample_below_minimum');
  if(eligibleSupporting.length<policy.minimumSupportingWorks)gaps.push('independent_topic_support_below_minimum');
  const ready=!conflict&&!exclusion&&chronological&&safeSelected.length>=policy.minimumRecentWorks&&eligibleSupporting.length>=policy.minimumSupportingWorks;
  const state=conflict||exclusion?'needs_review':ready?'recommendable':completeTopic?'needs_evidence':signals.size?'potentially_relevant':'unclassified';
  if(conflict||exclusion)actions.push({kind:'review_conflicts_or_exclusions',automatic:false});
  if(state==='unclassified')actions.push({kind:'review_relevance_before_expansion',automatic:false});
  if(state!=='recommendable'&&signals.size){
   if(!profileComplete)actions.push({kind:'verify_complete_profile',automatic:false});
   if(works.some(w=>!w.complete))actions.push({kind:'retrieve_complete_observed_titles',workIds:works.filter(w=>!w.complete).slice(0,30).map(w=>w.workId),automatic:false});
   actions.push({kind:'obtain_recent_chronological_sample',targetDistinctWorks:10,maximumDistinctWorks:30,shortfall:Math.max(0,10-safeSelected.length),automatic:false});
   if(!completeTopic)actions.push({kind:'review_topic_dimensions_and_synonyms',automatic:false});
  }
  return {candidateKey:c.key,candidateId:c.candidateId,state,profileMatches:profile,works:inspected,reasons,gaps,usableRecentWorkCount:safeSelected.length,independentSupportingWorkCount:supporting.length,eligibleSupportingWorkCount:eligibleSupporting.length,coverageSelection:receipt?.selection??'unknown',plan:{scope:merged.scope,candidateKey:c.key,basisDigest:hash({candidate:c,rule,quality}),actions,networkRequestsPlanned:null,executionAllowed:false},shortlistConfirmed:false,commercialFit:'not_assessed',coverageVerification:'caller_supplied_not_authenticated_here'};
 });
 return {version:'candidate-triage.1',scope:merged.scope,sourceKind:merged.sourceKind,asOf:merged.asOf,rule,ruleDigest:hash(rule),mergedDigest:hash(merged),qualityDigest:hash(quality),policy,results,platformAcceptance:'not_verified',executionAllowed:false};
}

export const contentEvidencePolicyVersion='content-evidence.2';
// Default policy: content sufficiency and sample coverage are separate.
// The historical evaluator above is retained for reproducible comparisons.
export function triageCandidates(merged,ruleInput,quality){
 const old=triageCandidatesLegacy(merged,ruleInput,quality);
 const policy={...old.policy,version:contentEvidencePolicyVersion,minimumRecentWorks:2,referenceRecentWorks:10,
  coverageRequiredForRecommendation:false,recommendationScope:'content_relevance_only',statisticsScope:'observed_sample_only'};
 const results=old.results.map(row=>{
  const receipt=quality.coverage.find(c=>c.candidateKey===row.candidateKey),candidate=merged.candidates.find(c=>c.key===row.candidateKey);
  const knownMissing=receipt?.knownMissingWorkIds??[],ids=new Set(candidate.evidence.filter(e=>e.work).map(e=>e.work.id));
  if(!Array.isArray(knownMissing)||knownMissing.length>30||new Set(knownMissing).size!==knownMissing.length||knownMissing.some(id=>!ids.has(id)))throw new TypeError('known missing works must bind this candidate snapshot');
  const usable=row.works.filter(w=>!w.conflict&&w.complete&&w.fresh&&w.recent&&w.title!==null),support=usable.filter(w=>w.supporting),blocking=[];
  for(const code of ['identity_or_text_conflict','excluded_terms_need_review','topic_dimensions_not_supported_together'])if(row.gaps.includes(code))blocking.push(code);
  if(support.length<policy.minimumSupportingWorks)blocking.push('independent_topic_support_below_minimum');
  const warnings=row.gaps.filter(g=>!['identity_or_text_conflict','excluded_terms_need_review','topic_dimensions_not_supported_together','independent_topic_support_below_minimum','recent_complete_sample_below_minimum'].includes(g));
  if(usable.length<policy.referenceRecentWorks)warnings.push('reference_sample_below_ten');if(knownMissing.length)warnings.push('known_profile_work_missing');
  const ready=blocking.length===0,state=row.state==='needs_review'?'needs_review':ready?'recommendable':row.state==='recommendable'?'needs_evidence':row.state;
  const actions=[];
  if(state==='needs_review')actions.push({kind:'review_conflicts_or_exclusions',automatic:false,optional:false});
  else if(state==='unclassified'||state==='potentially_relevant')actions.push({kind:'review_relevance_before_expansion',automatic:false,optional:false});
  if(!ready&&state!=='needs_review'){
   if(row.works.some(w=>!w.complete))actions.push({kind:'retrieve_complete_observed_titles',workIds:row.works.filter(w=>!w.complete).map(w=>w.workId),automatic:false,optional:false});
   actions.push({kind:'obtain_independent_topic_evidence',targetDistinctWorks:policy.minimumSupportingWorks,maximumDistinctWorks:policy.maximumWorks,shortfall:Math.max(0,policy.minimumSupportingWorks-support.length),automatic:false,optional:false});
  }
  if(ready&&warnings.length)actions.push({kind:'review_sample_quality',automatic:false,optional:true,reason:'coverage_and_bias_are_quality_warnings_not_recommendation_gates'});
  return{...row,state,policyVersion:contentEvidencePolicyVersion,gaps:[...blocking,...warnings],blockingGaps:blocking,dataQualityWarnings:warnings,
   usableRecentWorkCount:usable.length,eligibleSupportingWorkCount:support.length,selectedUsableRecentWorkCount:row.usableRecentWorkCount,selectedSupportingWorkCount:row.eligibleSupportingWorkCount,
   contentAssessment:{state:ready?'sufficient':'insufficient_or_review',supportingWorkIds:support.map(w=>w.workId),minimumSupportingWorks:policy.minimumSupportingWorks,scope:'literal_rule_content_relevance_not_commercial_fit',fullProfileShortcut:false},
   confidence:{level:!ready?'insufficient':warnings.length?'limited':'supported_sample',basis:'qualitative_evidence_quality_not_calibrated_probability'},
   sampleQuality:{observedDistinctWorks:row.works.length,usableRecentWorks:usable.length,referenceRecentWorks:policy.referenceRecentWorks,coverageSelection:row.coverageSelection,knownMissingWorkIds:[...knownMissing],warnings,fullAccountCoverageVerified:false},
   statisticsScope:'sample_only_not_account_population_or_daily_growth',plan:{...row.plan,basisDigest:hash({candidate,rule:old.rule,quality,policy}),actions},shortlistConfirmed:false,commercialFit:'not_assessed'};
 });
 return{...old,version:'candidate-triage.2',policy,results,ruleDigest:hash({rule:old.rule,policyVersion:contentEvidencePolicyVersion})};
}
