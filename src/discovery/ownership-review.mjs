import {hash} from './candidates.mjs';
import {bindOwnershipProfile,bindOwnershipCardWorks,assessOwnership} from './account-ownership.mjs';
import {assessSearchGoal,goalCounts} from './search-goal.mjs';
import {decideUnifiedAction} from './unified-candidates.mjs';
export const reviewPolicy='public-account-ownership.2';
const names=/老师|学姐|学长|博士|教授|先生|女士|老板|(?:哥|姐|叔)(?:说|讲|聊|谈|留学|在|$)|[A-Za-z]{3,}(?:聊|说|谈|去|留学)|跟着[A-Za-z]{3,}去/;
const role=/(?:创始人|联合创始人|主理人|合伙人|董事长|CEO|founder)/i;
const negated=/(?:不是|并非|非本人|不代表|原任|曾任|前任|离职).{0,15}(?:创始人|董事长|CEO|官方|机构|公司)/i;
const badge=text=>/^(?:店铺账号|企业账号|企业认证|商家账号|个人认证)$/.test(text??'');
export function assessOwnershipReview({profile,works,asOf}){
 const old=assessOwnership({profile,works,asOf});
 if(!profile||old.reason==='profile_observation_stale_or_invalid')return {...old,policyVersion:reviewPolicy};
 const bio=profile.bioBound?profile.bio??'':'',cert=profile.certificate??'',custom=profile.customCertificate??'',signals=[...old.signals],gaps=[...old.gaps];
 const personalName=names.test(profile.name),personalCareer=/(?:毕业|保送生|本硕|定居|现居|一线.{0,12}规划师|\d+年.{0,12}(?:经验|规划师)|(?:北大|清华|哈佛|哥大|浙大).{0,15}[￫→]|[￫→].{0,10}(?:创业|投行))/.test(bio);
 const roleClauses=(bio+'\n'+custom).split(/[\n|｜]/),roleClaim=roleClauses.find(t=>role.test(t)&&!negated.test(t)&&!/(?:采访|访谈|申请|辅导|课程|培养|成为|对话|故事|介绍|服务|不是|前任|曾任|离职)/.test(t)),ownRole=Boolean(roleClaim);
 const orgClaim=/(?:官方账号|机构官方|公司官方|我们是.{0,15}机构|本土.{0,10}机构)/.test(bio)&&!/(?:不是|并非|不代表).{0,6}(?:官方|机构)/.test(bio);
 let state=old.state,reason=old.reason;
 if(old.state==='personal_with_team'&&!ownRole&&role.test(bio)&&!/(?:我们(?:的)?团队|本公司|我司)/.test(bio)){state='needs_review';reason='role_mention_not_current_owner_proof';for(let i=signals.length-1;i>=0;i--)if(signals[i].kind==='team_role_in_biography')signals.splice(i,1);}
 if(personalName&&(personalCareer||ownRole)){
  signals.push({kind:ownRole?'personal_business_role':'personal_education_or_career',text:ownRole?roleClaim:bio,sourceUrl:profile.sourceUrl,observedAt:profile.observedAt});
  if(ownRole){state='personal_with_team';reason='personal_public_business_role';}
  else if(orgClaim){state='needs_review';reason='mixed_personal_and_institution_positioning';}
  else if(cert&&!badge(cert)){state='needs_review';reason='personal_presentation_with_company_certification_operator_unclear';}
  else {state='personal_ip';reason='personal_name_with_bound_career_biography';}
 }
 if(state==='institution_official'&&personalName&&!orgClaim){state='needs_review';reason='institution_and_personal_signals_need_review';}
 if(cert&&badge(cert)){signals.push({kind:'account_type_badge_not_company_identity',text:cert,sourceUrl:profile.sourceUrl,observedAt:profile.observedAt});}
 const unresolved=state==='needs_review';
 const remaining=unresolved?gaps.filter(g=>!['personal_biography_insufficient','recent_first_person_work_support_below_two'].includes(g)):[];
 if(unresolved)remaining.push(reason==='personal_presentation_with_company_certification_operator_unclear'?'company_certification_does_not_resolve_account_operator':'personal_or_official_operator_not_resolved');
 else remaining.push(state==='personal_with_team'?'team_control_and_account_operator_not_independently_verified':state==='personal_ip'?'independent_operation_not_verified':'public_official_positioning_not_private_operator_verification');
 return {...old,policyVersion:reviewPolicy,state,reason,gaps:[...new Set(remaining)],signals,support:signals.map(s=>({kind:s.kind,sourceUrl:s.sourceUrl,observedAt:s.observedAt})),excluded:state==='institution_official',authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false};
}
export function buildOwnershipReview({original,capture,sourceTaskId,sourceDigest,asOf=capture?.updatedAt}){
 if(!original?.rows?.length||original.rows.length>8||hash(original)!==sourceDigest||!Array.isArray(capture?.targets)||hash(capture.targets.map(t=>t.creatorId).sort())!==hash(original.rows.map(r=>r.creatorId).sort())||!Number.isFinite(Date.parse(asOf))||Date.parse(asOf)<Date.parse(capture.updatedAt))throw Error('invalid frozen ownership review source');
 if(!['live_browser','saved_public_snapshot_reanalysis','synthetic'].includes(capture.sourceKind)||!Array.isArray(capture.rows)||new Set(capture.rows.map(r=>r.creatorId)).size!==capture.rows.length||capture.rows.some(r=>!original.rows.some(o=>o.creatorId===r.creatorId)))throw Error('foreign or duplicate ownership review row');
 if(new Set(original.rows.map(r=>r.creatorId)).size!==original.rows.length)throw Error('duplicate original ownership target');
 const rows=original.rows.map(row=>{
  const raw=capture.rows.find(r=>r.creatorId===row.creatorId),profile=raw?bindOwnershipProfile(raw):null,urls=new Map([...(row.statisticsByType?.video?.works??[]),...(row.statisticsByType?.image?.works??[])].map(w=>[w.workId,w.sourceUrl]));
  const prior=(row.content?.works??[]).filter(w=>w.complete&&!w.conflict&&urls.has(w.workId)).slice(0,80).map(w=>({creatorId:row.creatorId,workId:w.workId,title:w.title,publishedAt:w.publishedAt,observedAt:w.observedAt,sourceUrl:urls.get(w.workId),titleComplete:true,sourceKind:'original_verified_work'}));
  const fresh=raw?bindOwnershipCardWorks(raw):[],works=[...fresh,...prior.filter(w=>!fresh.some(f=>f.workId===w.workId))].slice(0,100),ownership=assessOwnershipReview({profile,works,asOf});
  return {...structuredClone(row),profile:profile??row.profile,ownership,action:decideUnifiedAction(ownership,row.content),ownershipReview:{status:raw?.status??'not_attempted',sourceKind:capture.sourceKind,originalState:row.ownership?.state??'needs_review',profileObservedAt:profile?.observedAt??null,assessmentAt:asOf,issues:raw?.issues??['not_attempted'],completeBiographyBound:profile?.bioBound??false,certificateBound:Boolean(profile?.certificate),freshBoundWorkCount:fresh.length,priorBoundWorkCount:prior.length,metricAsOf:row.statistics?.asOf??null,metricsRefreshed:false,evidence:ownership.signals,profileEvidenceAvailable:Boolean(profile)},...(original.goal?{goalAssessment:assessSearchGoal({...row,ownership},original.goal)}:{})};
 });
 const counts=rows.reduce((m,r)=>(m[r.ownership.state]=(m[r.ownership.state]??0)+1,m),{});
 return {version:'ownership-review-result.1',scope:{runId:capture.scope.runId},asOf,sourceKind:capture.sourceKind,rows,candidateCount:rows.length,goal:original.goal??null,counts:original.goal?goalCounts(rows):null,ownershipCounts:counts,ownershipReview:{policyVersion:reviewPolicy,sourceTaskId,sourceDigest,captureDigest:hash(capture),originalAsOf:original.asOf,metricsRefreshed:false,sourceKind:capture.sourceKind},businessWrites:0,paidCalls:0,shortlistConfirmed:false};
}
