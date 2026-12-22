import {hash} from './candidates.mjs';
const fields=p=>p?{creatorId:p.creatorId,sourceUrl:p.sourceUrl,name:p.name,bio:p.bio,bioBound:p.bioBound,certificate:p.certificate,customCertificate:p.customCertificate}:null;
// A smaller metric sample cannot erase still-valid, source-bound content proof.
// Changed/unbound/stale profiles fail closed; no numeric field is reused here.
export function retainApprovedPreflightOwnership({approved,currentProfile,currentOwnership,asOf}){
 const accepted=['personal_ip','personal_with_team'],time=Date.parse(asOf),observed=Date.parse(approved?.profile?.observedAt),currentObserved=Date.parse(currentProfile?.observedAt);
 if(currentOwnership.state!=='needs_review'||approved?.state!=='ready_for_metrics'||!accepted.includes(approved.ownership?.state)||!currentProfile?.bioBound||!approved.profile?.bioBound||
  currentOwnership.reason==='profile_observation_stale_or_invalid'||!Number.isFinite(time)||!Number.isFinite(observed)||observed>time||time-observed>7*86400000||
  !Number.isFinite(currentObserved)||currentObserved>time||time-currentObserved>7*86400000||hash(fields(currentProfile))!==hash(fields(approved.profile)))return {ownership:currentOwnership,retained:false};
 return {ownership:structuredClone(approved.ownership),retained:true,basis:'unchanged_bound_profile_with_valid_approved_preflight_evidence'};
}
