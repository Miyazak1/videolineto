import{hash,mergeSearchHits}from'./candidates.mjs';
import{triageCandidates}from'./triage.mjs';
import{evaluateSearchRun}from'./search-run.mjs';
import{evaluateOwnershipCapture,assessOwnership}from'./account-ownership.mjs';
export const unifiedCandidatePolicyVersion='unified-candidates.1';
const order={priority_review:0,supplement_content:1,verify_relationship:2,exclude_institution:3};

export function decideUnifiedAction(ownership,content){
 const ready=content.state==='recommendable'&&content.blockingGaps.length===0;
 if(ownership.state==='institution_official')return{kind:'exclude_institution',priority:3,reason:'institution_positioning_excluded',excluded:true,executionAllowed:false};
 if(ownership.state==='needs_review'||ownership.state==='personal_with_team'||content.state==='needs_review')return{kind:'verify_relationship',priority:2,reason:ownership.state==='personal_with_team'?'personal_team_relationship_requires_review':ownership.state==='needs_review'?'account_relationship_unresolved':'content_conflict_requires_review',excluded:false,executionAllowed:false};
 if(ownership.state==='personal_ip'&&ready)return{kind:'priority_review',priority:0,reason:'personal_positioning_and_content_evidence_sufficient',excluded:false,executionAllowed:false};
 return{kind:'supplement_content',priority:1,reason:'personal_positioning_but_content_insufficient',excluded:false,executionAllowed:false};
}

export function buildUnifiedCandidates({source,captures,asOf,requireFullCoverage=true}){
 if(source?.version!=='douyin-search-trial.1'||!Array.isArray(captures)||!Number.isFinite(Date.parse(asOf))||Date.parse(asOf)<Date.parse(source.updatedAt))throw Error('valid frozen source, captures and evaluation time required');
 const ids=new Set(source.result.authors.map(a=>a.creatorId)),owners=new Map(),receiptDigests=[];
 for(const capture of captures){if(Date.parse(capture.updatedAt)>Date.parse(asOf))throw Error('ownership capture is from the future');
  const targetCreatorIds=capture.targets.map(t=>t.creatorId),r=evaluateOwnershipCapture(source,capture,{targetCreatorIds});receiptDigests.push(hash(capture));
  for(const row of r.rows){if(!ids.has(row.creatorId)||owners.has(row.creatorId))throw Error('duplicate or foreign ownership snapshot');owners.set(row.creatorId,row);}
 }
 if(requireFullCoverage&&owners.size!==ids.size)throw Error('unified ownership coverage incomplete');
 const hits=structuredClone(source.hits),complete=new Set(source.completeTitleHitIds),profileComplete=new Set(),metadata=[];
 for(const[creatorId,row]of owners){if(!row.profile)continue;const p=row.profile,bio=p.bio&&p.bio.length<=3000?p.bio:null;
  const append=(w=null)=>{const hitId='u_'+hash({creatorId,profile:p,work:w}).slice(0,40);if(hits.some(h=>h.hitId===hitId))return;
   const observedAt=w?.observedAt??p.observedAt;
   hits.push({scope:source.scope,hitId,platform:'douyin',creatorId,creatorUrl:p.sourceUrl,name:p.name,bio,observedAt,
    source:{kind:w?'browser_profile_work':'browser_seed',keyword:'已绑定公开主页补证',pageToken:null,rank:hits.length+1,url:w?.sourceUrl??p.sourceUrl},work:w?{id:w.workId,url:w.sourceUrl,title:w.title,publishedAt:w.publishedAt}:null});
   if(w?.titleComplete)complete.add(hitId);if(p.bioBound&&bio!==null)profileComplete.add(hitId);
   metadata.push({hitId,creatorId,sourceKind:w?.sourceKind??'live_bound_profile',profileObservedAt:p.observedAt,observedAt,method:w?.method??p.method});
  };append();for(const w of row.works)if(w.sourceKind==='live_profile_card')append(w);
 }
 const merged=mergeSearchHits({scope:source.scope,sourceKind:source.sourceKind,asOf,hits});
 const quality={scope:source.scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:e.work?e.hitIds.every(id=>complete.has(id)):null,profileComplete:e.hitIds.every(id=>profileComplete.has(id))?true:null}))),
  coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'unknown',contiguous:false,workIds:[...new Set(c.evidence.filter(e=>e.work).map(e=>e.work.id))].slice(0,30)}))};
 const content=triageCandidates(merged,source.need.rule,quality),original=evaluateSearchRun({...source,updatedAt:asOf});
 const rows=merged.candidates.map(c=>{const own=owners.get(c.creatorId),ownership=assessOwnership({profile:own?.profile??null,works:own?.works??[],asOf}),triage=content.results.find(r=>r.candidateKey===c.key),stats=original.authors.find(a=>a.creatorId===c.creatorId)?.statistics;
  const observations=source.observations.filter(w=>w.creatorId===c.creatorId),action=decideUnifiedAction(ownership,triage);
  return{creatorId:c.creatorId,candidateId:c.candidateId,name:own?.profile?.name??c.profile.name,profileUrl:`https://www.douyin.com/user/${c.creatorId}`,profile:own?.profile??null,ownership,content:triage,statistics:stats,
   statisticsEvidence:{observationCount:observations.length,observedAtFrom:observations.map(w=>w.observedAt).sort()[0]??null,observedAtTo:observations.map(w=>w.observedAt).sort().at(-1)??null,observationDigest:hash(observations),semantics:'ordinary_browser_response_sample_not_independently_page_verified',newProfileCardMetricsUsed:false,playsAvailable:observations.some(w=>w.metrics.plays.value!==null)},
   originalContentState:original.authors.find(a=>a.creatorId===c.creatorId)?.triage.state,sourceEvidence:c.evidence,evidenceChange:own?.evidenceChange??null,action,
   rankBasis:{ownershipState:ownership.state,contentState:triage.state,contentReady:triage.state==='recommendable',supportingWorkCount:triage.eligibleSupportingWorkCount,usableRecentTitles:triage.usableRecentWorkCount,videoMetricSampleCount:stats?.sampleCount??0},
   shortlistConfirmed:false,commercialFit:'not_assessed'};
 });
 rows.sort((a,b)=>order[a.action.kind]-order[b.action.kind]||Number(b.rankBasis.contentReady)-Number(a.rankBasis.contentReady)||b.rankBasis.supportingWorkCount-a.rankBasis.supportingWorkCount||b.rankBasis.usableRecentTitles-a.rankBasis.usableRecentTitles||b.rankBasis.videoMetricSampleCount-a.rankBasis.videoMetricSampleCount||a.creatorId.localeCompare(b.creatorId));
 rows.forEach((r,i)=>{r.rank=i+1;});
 return{version:'unified-candidate-results.1',policyVersion:unifiedCandidatePolicyVersion,scope:source.scope,asOf,sourceRunDigest:hash(source),ownershipCaptureDigests:receiptDigests,ownershipCovered:owners.size,candidateCount:rows.length,need:source.need,
  ruleDigest:content.ruleDigest,evidenceDigest:hash({merged,quality,metadata}),counts:rows.reduce((m,r)=>(m[r.action.kind]=(m[r.action.kind]??0)+1,m),{}),rows,
  ranking:'workflow_gate_then_content_and_sample_evidence_not_popularity_or_probability',metadata,businessWrites:0,paidCalls:0,shortlistConfirmed:false,precision:'pending_independent_human_labels',executionAllowed:false};
}
