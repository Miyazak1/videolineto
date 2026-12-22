import {hash} from './candidates.mjs';
import {hasTerm} from './matching.mjs';
import {assessOwnershipReview} from './ownership-review.mjs';
import {bindOwnershipProfile} from './account-ownership.mjs';
import {applyStudyPresentationProof,previewStudyPresentationProof,previewPersonalEducationProof} from './personal-study-proof.mjs';

// Only metadata needed for discovery. Interaction counters are deliberately omitted.
export function projectDiscoveryWork(v,observedAt){
 const creatorId=v?.author?.sec_uid,workId=v?.aweme_id;
 if(!/^MS4[A-Za-z0-9_-]{7,197}$/.test(creatorId??'')||!/^\d{10,30}$/.test(workId??'')||typeof v.desc!=='string'||v.desc.length>2000||!Number.isFinite(v.create_time)||v.create_time<=0)return null;
 const date=new Date(v.create_time*1000);if(!Number.isFinite(date.getTime()))return null;const publishedAt=date.toISOString();
 if(!Number.isFinite(Date.parse(observedAt)))return null;
 return {creatorId,workId,name:typeof v.author.nickname==='string'?v.author.nickname.slice(0,300):null,title:v.desc,publishedAt,observedAt,
  workType:v.aweme_type===68?'image':'video',sourceUrl:`https://www.douyin.com/${v.aweme_type===68?'note':'video'}/${workId}`};
}
export function extractDiscoveryWorks(data,observedAt){
 const map=new Map();
 const walk=(v,depth=0)=>{if(!v||typeof v!=='object'||depth>8)return;if(v.aweme_id){const w=projectDiscoveryWork(v,observedAt);if(w)map.set(w.creatorId+':'+w.workId,w);return;}
  for(const[k,x]of Object.entries(v).slice(0,100)){if(/token|cookie|log_pb|statistics|author|user|url/i.test(k))continue;if(Array.isArray(x))x.slice(0,60).forEach(n=>walk(n,depth+1));else if(x&&typeof x==='object')walk(x,depth+1);}};
 walk(data);return [...map.values()];
}
export function rankActiveDiscoveries({works,excludeCreatorIds,criteria,asOf}){
 const end=Date.parse(asOf),cutoff=end-criteria.windowDays*86400000;if(!Number.isFinite(end)||!Array.isArray(excludeCreatorIds))throw Error('invalid_active_discovery_scope');
 const excluded=new Set(excludeCreatorIds),seen=new Map();let historical=0,oldOrFuture=0,offTopic=0;
 for(const w of works){if(excluded.has(w.creatorId)){historical++;continue;}const time=Date.parse(w.publishedAt);if(!Number.isFinite(time)||time<cutoff||time>end){oldOrFuture++;continue;}
  if(!criteria.topics.every(terms=>terms.some(t=>hasTerm(w.title,t)))){offTopic++;continue;}
  const row=seen.get(w.creatorId)??{creatorId:w.creatorId,name:w.name,profileUrl:'https://www.douyin.com/user/'+w.creatorId,works:[],latestPublishedAt:w.publishedAt};
  if(!row.works.some(x=>x.workId===w.workId))row.works.push(w);if(w.publishedAt>row.latestPublishedAt)row.latestPublishedAt=w.publishedAt;seen.set(w.creatorId,row);
 }
 return {rows:[...seen.values()].sort((a,b)=>b.latestPublishedAt.localeCompare(a.latestPublishedAt)||a.creatorId.localeCompare(b.creatorId)),historical,oldOrFuture,offTopic,
  boundary:'discovery response metadata is a lead, not verified complete content, identity or account statistics'};
}
export function assessActivePreflight({raw,criteria,asOf,policyVersion='active-author-preflight.1'}){
 if(!['active-author-preflight.1','active-author-preflight.2','active-author-preflight.3'].includes(policyVersion))throw Error('unsupported_active_preflight_policy');
 const profile=bindOwnershipProfile({creatorId:raw.creatorId,status:raw.basic.identityBound?'profile_bound':'needs_evidence',sourceUrl:raw.sourceUrl,finalUrlMatches:raw.basic.identityBound,
  headerText:raw.basic.headerText??'',headerNodes:raw.basic.headerNodes??[],response:raw.basic.response?{...raw.basic.response,enterpriseVerifyReason:raw.basic.response.certificate,customVerify:raw.basic.response.customCertificate}:null});
 const end=Date.parse(asOf),cutoff=end-criteria.windowDays*86400000;
 const works=(raw.content.works??[]).filter(w=>w.creatorId===raw.creatorId&&w.titleComplete===true&&['bound_profile_card','bound_detail_description'].includes(w.titleBinding)&&Date.parse(w.publishedAt)>=cutoff&&Date.parse(w.publishedAt)<=end);
 const support=[...new Map(works.filter(w=>criteria.topics.every(terms=>terms.some(t=>hasTerm(w.title,t)))).map(w=>[w.workId,w])).values()];
 const initialOwnership=assessOwnershipReview({profile,works,asOf});
 let ownership=initialOwnership;
 if(policyVersion==='active-author-preflight.2')ownership=applyStudyPresentationProof({ownership,profile,works,asOf});
 if(policyVersion==='active-author-preflight.3'){
  ownership=previewStudyPresentationProof({ownership,profile,works,asOf});
  ownership=previewPersonalEducationProof({ownership,profile,works,asOf});
 }
 const f=raw.basic.followers,followers=f?.value==null?null:typeof f.value==='object'?Number(f.value.numerator)/Number(f.value.denominator):Number(f.value);
 const reasons=[];if(!profile)reasons.push('profile_unbound');if(support.length<2)reasons.push('recent_complete_content_below_two');
 if(!['personal_ip','personal_with_team'].includes(ownership.state))reasons.push(ownership.state==='institution_official'?'institution_official':'public_operator_unresolved');
 if(followers===null||!Number.isFinite(followers))reasons.push('followers_unknown');else if(followers<criteria.minFollowers)reasons.push('followers_below_threshold');
 return {version:policyVersion,creatorId:raw.creatorId,profile,ownership,followers,completeRecentTitles:works.length,supportingRecentTitles:support.length,
  supportingWorks:support.map(w=>({workId:w.workId,title:w.title,publishedAt:w.publishedAt,sourceUrl:w.sourceUrl})),state:reasons.length?'held':'ready_for_metrics',reasons,
  basisDigest:hash({profile,works,followers,criteria}),asOf,statisticsCollected:false,shortlistConfirmed:false,fullAccountCoverageVerified:false};
}
