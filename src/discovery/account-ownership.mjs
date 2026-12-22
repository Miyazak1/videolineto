import{hash}from'./candidates.mjs';import{normalizeDouyinEvidenceText as norm}from'./douyin-description.mjs';
export const ownershipPolicyVersion='public-account-ownership.1';
const DAY=86400000;
const publicUrl=(value,creatorId)=>{try{const u=new URL(value);return u.origin==='https://www.douyin.com'&&u.pathname.replace(/\/$/,'')===`/user/${creatorId}`&&!u.search;}catch{return false;}};
const publicWorkUrl=(value,workId)=>{try{const u=new URL(value);return u.origin==='https://www.douyin.com'&&new RegExp(`^/(video|note)/${workId}/?$`).test(u.pathname)&&!u.search;}catch{return false;}};
const personalName=name=>/(?:老师|学姐|学长|先生|女士|博士|教授|(?:哥|姐)(?:说|讲|聊|$)|(?:[A-Za-z]{3,})(?:聊|说|学姐|老师|英国)|^.{1,3}在英国|^留学女孩)/.test(name)||(/^[\u4e00-\u9fff]{2,4}$/.test(name)&&!/留学|教育|国际|学姐|机构|咨询|会计|中心/.test(name));
const ownTeam=/(?:我们(?:的)?团队|我们这边(?:的)?导师|本公司|我司|创始人|主理人|合伙人|CEO|founder)/i;
const workOwnTeam=/(?:我们(?:的)?团队|我们这边(?:的)?导师|我们(?:的)?(?:公司|机构)|本公司|我司|(?:我是|本人|我担任).{0,25}(?:创始人|主理人|合伙人|CEO|founder))/i;
const institutional=/(?:我们是.{0,15}机构|(?:本土|线下|专业|认证|监护|服务|教育).{0,12}(?:机构|实体公司)|(?:机构|公司)(?:官方|账号)|官方(?:账号|抖音|平台))/;
const biography=text=>{
 const clauses=text.split(/[\n｜|]/).map(t=>t.trim());
 return /(?:我是|本人|我在|我的|我毕业|毕业于|毕业\d+年|(?:本科|硕士|大学|本硕)毕业|定居|现居|(?:留英|留美|留澳)\d+年)/.test(text)||clauses.some(c=>!/(?:申请|辅导|服务|专注|主营)/.test(c)&&/(?:本科.{0,15}硕士|硕士.{0,15}本科|(?:UCL|UAL|伦敦大学学院|剑桥|牛津).{0,12}(?:本硕|经济系|毕业|专业)|\d+年.{0,8}留学行业经验|留学行业.{0,8}年经验)/i.test(c));
};

export function bindOwnershipProfile(row){
 const v=row?.response;if(!v||row.status!=='profile_bound'||!publicUrl(row.sourceUrl,row.creatorId)||row.finalUrlMatches!==true||v.creatorId!==row.creatorId||typeof v.name!=='string'||!v.name.trim()||typeof row.headerText!=='string'||!norm(row.headerText).includes(norm(v.name))&&!row.headerNodes?.some(n=>typeof n.text==='string'&&norm(n.text)===norm(v.name)))return null;
 const bio=typeof v.bio==='string'?v.bio:null,bioBound=Boolean(bio&&row.headerNodes?.some(n=>typeof n.text==='string'&&norm(n.text)===norm(bio)));
 const certificate=typeof v.enterpriseVerifyReason==='string'&&v.enterpriseVerifyReason&&norm(row.headerText).includes(norm(v.enterpriseVerifyReason))?v.enterpriseVerifyReason:null;
 return{creatorId:row.creatorId,name:v.name,bio:bioBound?bio:null,bioBound,certificate,customCertificate:typeof v.customVerify==='string'&&v.customVerify&&norm(row.headerText).includes(norm(v.customVerify))?v.customVerify:null,observedAt:v.observedAt,sourceUrl:row.sourceUrl,
  method:'ordinary_profile_response_same_creator_with_semantic_dom_binding',expandedByObservedControl:row.expandedByObservedControl===true,certificateAbsenceVerified:false};
}

export function bindOwnershipCardWorks(row){
 if(!bindOwnershipProfile(row))return[];const works=[];
 for(const w of (row.profileResponseWorks??[]).slice(0,10)){
  if(w.creatorId!==row.creatorId||!/^\d{10,30}$/.test(w.workId)||typeof w.title!=='string'||!w.title||w.title.length>2000)continue;const card=row.profileCards?.find(c=>c.workId===w.workId);if(!card||!publicWorkUrl(card.sourceUrl,w.workId))continue;
  const exact=card.candidates?.find(t=>typeof t==='string'&&(norm(t)===norm(w.title)||norm(t)===norm(`${w.name}：${w.title}`)));
  if(exact)works.push({workId:w.workId,creatorId:w.creatorId,title:w.title,publishedAt:w.publishedAt,observedAt:w.observedAt,sourceUrl:card.sourceUrl,titleComplete:true,
   sourceKind:'live_profile_card',method:'same_work_and_author_full_description_or_exact_author_prefix_in_dom',boundText:exact});
 }
 return works;
}

export function assessOwnership({profile,works,asOf}){
 if(!Number.isFinite(Date.parse(asOf))||!Array.isArray(works)||works.length>100)throw TypeError('bounded works and explicit evaluation time required');
 const gaps=[],signals=[],support=[];const add=(kind,text,sourceUrl,observedAt)=>{signals.push({kind,text,sourceUrl,observedAt});};
 if(!profile){return{policyVersion:ownershipPolicyVersion,state:'needs_review',reason:'profile_identity_or_source_not_bound',gaps:['profile_identity_or_source_not_bound'],signals:[],support:[],authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false,excluded:false,shortlistConfirmed:false};}
 if(!Number.isFinite(Date.parse(profile.observedAt))||Date.parse(profile.observedAt)>Date.parse(asOf)||Date.parse(asOf)-Date.parse(profile.observedAt)>7*DAY)return{policyVersion:ownershipPolicyVersion,state:'needs_review',reason:'profile_observation_stale_or_invalid',gaps:['profile_observation_stale_or_invalid'],signals:[],support:[],authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false,excluded:false,shortlistConfirmed:false};
 const name=profile.name,bio=profile.bio??'',isPersonalName=personalName(name),isBio=profile.bioBound&&biography(bio);
 const recentWorks=works.filter(w=>w.creatorId===profile.creatorId&&w.titleComplete&&w.publishedAt&&Number.isFinite(Date.parse(w.observedAt))&&Date.parse(w.observedAt)<=Date.parse(asOf)&&Date.parse(asOf)-Date.parse(w.observedAt)<=7*DAY&&Number.isFinite(Date.parse(w.publishedAt))&&Date.parse(w.publishedAt)<=Date.parse(asOf)&&Date.parse(w.publishedAt)>=Date.parse(asOf)-180*DAY);
 const firstPerson=recentWorks.filter(w=>/(?:我(?!们|司|国|校|院|方)|本人)/.test(w.title));
 const teamWorks=recentWorks.filter(w=>workOwnTeam.test(w.title));
 const teamInBio=profile.bioBound&&ownTeam.test(bio);
 const orgClaim=profile.bioBound&&institutional.test(bio)&&!/(?:不是|并非|不代表).{0,5}(?:官方|机构)/.test(bio);
 const knownBrand=/(?:新东方|前途出国|新航道|启德教育|金吉列)/.test(name)&&!/(?:前|原|离职|曾任).{0,10}(?:新东方|新航道|启德|金吉列)/.test(name);
 const personal=isPersonalName&&(isBio||firstPerson.length>=2||teamInBio);
 if(isPersonalName)add('personal_account_name',name,profile.sourceUrl,profile.observedAt);
 if(isBio)add('personal_biography',bio,profile.sourceUrl,profile.observedAt);
 if(orgClaim)add('institution_self_description',bio,profile.sourceUrl,profile.observedAt);
 if(profile.certificate)add('public_organization_certification',profile.certificate,profile.sourceUrl,profile.observedAt);
 if(teamInBio)add('team_role_in_biography',bio,profile.sourceUrl,profile.observedAt);
 for(const w of firstPerson.slice(0,3))add('first_person_work_presentation',w.title,w.sourceUrl,w.observedAt);
 for(const w of teamWorks.slice(0,3))add('team_statement_in_work',w.title,w.sourceUrl,w.observedAt);
 if(!profile.bioBound)gaps.push('complete_biography_not_bound');
 let state='needs_review',reason='insufficient_account_positioning';
 if((knownBrand&&!isPersonalName)||(orgClaim&&!personal&&!isBio)){state='institution_official';reason='public_institution_positioning';}
 else if(personal&&(teamInBio||teamWorks.length)){state='personal_with_team';reason='personal_positioning_and_public_team_statement';gaps.push('team_control_and_account_operator_not_independently_verified');}
 else if(personal&&profile.certificate){reason='personal_presentation_with_company_certification_operator_unclear';gaps.push('company_certification_does_not_resolve_account_operator');}
 else if(personal&&!orgClaim){state='personal_ip';reason='public_personal_positioning';gaps.push('independent_operation_not_verified');}
 else {if(profile.certificate)gaps.push('company_certification_without_clear_personal_or_official_positioning');if(!isBio)gaps.push('personal_biography_insufficient');if(firstPerson.length<2)gaps.push('recent_first_person_work_support_below_two');}
 if(orgClaim&&(personal||isBio)&&!teamInBio&&!teamWorks.length){state='needs_review';reason='mixed_personal_and_institution_positioning';gaps.push('mixed_personal_and_institution_positioning');}
 support.push(...signals.map(s=>({sourceUrl:s.sourceUrl,kind:s.kind,observedAt:s.observedAt})));return{policyVersion:ownershipPolicyVersion,state,reason,gaps:[...new Set(gaps)],signals,support,
  recentWorkCount:recentWorks.length,firstPersonWorkCount:firstPerson.length,authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false,excluded:state==='institution_official',shortlistConfirmed:false};
}

export function evaluateOwnershipCapture(source,capture,{targetCreatorIds=null}={}){
 if(source?.version!=='douyin-search-trial.1'||capture?.version!=='account-ownership-capture.1'||capture.sourceRunDigest!==hash(source)||capture.scope?.projectId!==source.scope?.projectId)throw Error('ownership source/project snapshot mismatch');
 if(targetCreatorIds&&(!Array.isArray(targetCreatorIds)||targetCreatorIds.length<1||targetCreatorIds.length>30||new Set(targetCreatorIds).size!==targetCreatorIds.length||targetCreatorIds.some(id=>!source.result.authors.some(a=>a.creatorId===id))))throw Error('invalid trusted ownership subset');
 const targets=targetCreatorIds?targetCreatorIds.map(id=>source.result.authors.find(a=>a.creatorId===id)):source.result.authors.filter(a=>a.decision.state==='account_type_review');if((!targetCreatorIds&&targets.length!==22)||capture.targets.length!==targets.length||new Set(capture.targets.map(t=>t.creatorId)).size!==targets.length||capture.targets.some(t=>!targets.some(a=>a.creatorId===t.creatorId)))throw Error('frozen ownership target mismatch');
 if(new Set(capture.rows.map(r=>r.creatorId)).size!==capture.rows.length||capture.rows.some(r=>!targets.some(a=>a.creatorId===r.creatorId)))throw Error('duplicate or foreign ownership row');
 if(capture.state==='completed'&&capture.rows.length!==targets.length)throw Error('completed ownership queue missing targets');
 const rows=targets.map(a=>{
  const raw=capture.rows.find(r=>r.creatorId===a.creatorId)??null,profile=bindOwnershipProfile(raw),fresh=raw?bindOwnershipCardWorks(raw):[];
  const old=a.triage.works.filter(w=>w.complete&&!w.conflict).map(w=>({workId:w.workId,creatorId:a.creatorId,title:w.title,publishedAt:w.publishedAt,observedAt:w.observedAt,sourceUrl:`https://www.douyin.com/video/${w.workId}`,titleComplete:true,sourceKind:'prior_verified_detail',method:'frozen_source_triage_complete_title'}));
  const changedTitleWorkIds=fresh.filter(w=>old.some(o=>o.workId===w.workId&&norm(o.title)!==norm(w.title))).map(w=>w.workId);
  const combined=[...fresh,...old.filter(w=>!fresh.some(n=>n.workId===w.workId))];
  return{creatorId:a.creatorId,name:profile?.name??a.name,profileUrl:a.profileUrl,before:{accountType:a.accountType.state,decision:a.decision.state,content:a.triage.state},profile,
   evidenceChange:{liveProfileBound:Boolean(profile),completeBioBound:profile?.bioBound??false,companyCertificateBound:Boolean(profile?.certificate),liveCardWorks:fresh.length,priorVerifiedWorks:old.length,changedTitleWorkIds},
   works:combined,ownership:assessOwnership({profile,works:combined,asOf:capture.updatedAt}),captureStatus:raw?.status??'not_attempted',issues:raw?.issues??['not_attempted'],screenshot:raw?.screenshot??null};
 });
 return{version:'account-ownership-report.1',policyVersion:ownershipPolicyVersion,sourceRunDigest:hash(source),captureDigest:hash(capture),scope:capture.scope,asOf:capture.updatedAt,state:capture.state,stopReason:capture.stopReason,
  targetCount:targets.length,attemptedCount:capture.rows.length,counts:rows.reduce((m,r)=>(m[r.ownership.state]=(m[r.ownership.state]??0)+1,m),{}),rows,businessWrites:0,paidCalls:0,shortlistConfirmed:false,
  contentReevaluated:false,precision:'not_measured_no_independent_human_labels',authenticityVerified:false};
}
