import {hash} from './candidates.mjs';

export const accountTypePolicyVersion='personal-ip.3';
// Public account positioning only: neither identity verification nor inference
// about an undisclosed owner. Affiliation is kept separate from account type.
export function assessAccountType(candidate,receipts=[],completeWorks=[]) {return assess(candidate,receipts,false,completeWorks);}
export function assessAccountTypeLegacy(candidate,receipts=[]) {return assess(candidate,receipts,true);}
function assess(candidate,receipts,legacy,completeWorks=[]) {
 const name=candidate.profile.name??'',bio=candidate.profile.bio??'';
 const evidence=receipts.filter(r=>r.creatorId===candidate.creatorId&&typeof r.visibleText==='string'&&typeof r.observedAt==='string'&&
   (r.name??'').normalize('NFC').trim()===name&&(r.bio??'').normalize('NFC').trim()===bio&&r.visibleText.includes(name)&&r.sourceUrl?.startsWith('https://www.douyin.com/'));
 const reasons=[],signals=[];const add=(code,field,text)=>signals.push({code,field,text});
 const brand=/(新东方|前途出国|新航道|启德教育|金吉列|学而思|高途教育|好未来)/;
 const former=legacy?/(?:前|离职|曾任|曾在|原).*?(?:新东方|前途出国|新航道|启德|金吉列)/:/(?:(?:前|离职|曾任|曾在|原).*?(?:新东方|前途出国|新航道|启德|金吉列)|(?:新东方|前途出国|新航道|启德|金吉列).{0,8}(?:离职|前员工|旧事))/;
 const personName=/(?:老师|学姐|学长|先生|女士|博士|教授|哥|姐|同学|妈妈|爸爸|小[\u4e00-\u9fff]|[A-Za-z]{3,})/;
 const personBio=legacy?/(?:我是|本人|我在|我的|毕业|留英\d+年|留美\d+年|留学\d+年|本科.{0,15}硕士|硕士.{0,15}本科|创始人|主理人|从业\d+年)/:/(?:我是|本人|我在|我的|毕业|留英\d+年|留美\d+年|留学\d+年|创始人|主理人|从业\d+年|\bCEO\b|\bfounder\b)/i;
 const explicitOfficial=/(?:官方账号|官方抖音|官方号|官方平台|校区官方|学校官方|大学官方)/;
 const negatedOfficial=/(?:不是|非|不代表|并非).{0,6}(?:官方|机构)/;
 const brandInName=brand.test(name)&&!former.test(name)&&(legacy||!negatedOfficial.test(name));
 const officialName=explicitOfficial.test(name)&&!negatedOfficial.test(name);
 const officialBio=explicitOfficial.test(bio)&&!negatedOfficial.test(bio);
 const organizationName=/(?:教育|留学|咨询|学院|大学|学校|中心|校区|公司|机构|国际)$/.test(name);
 const certifications=evidence.map(e=>e.certification??(!legacy?e.visibleText.match(/认证徽章\s*\n([^\n]{1,200})\s*\n/)?.[1]:null)??null).filter(v=>typeof v==='string'&&evidence.some(e=>e.visibleText.includes(v))&&/公司|学校|机构/.test(v));
 const affiliationText=bio.replace(/(?:不是|并非|非).{0,3}机构(?:官方号|号)?/g,'');
 const workAffiliations=!legacy?completeWorks.filter(w=>w.complete===true&&typeof w.title==='string'&&/(?:我们(?:的)?团队|我们这边(?:的)?导师|本机构|本公司|我司|旗下(?:品牌|机构))/.test(w.title)&&candidate.evidence?.some(e=>e.work?.id===w.workId&&e.work.title===w.title&&e.workAttribution==='consistent')):[];
 const affiliation=(legacy?/(?:公司|机构|团队|创始人|合伙人|主理人|工作室|校区|教育集团)/:/(?:公司|机构|团队|创始人|合伙人|主理人|工作室|校区|教育集团|CEO|founder)/i).test(affiliationText)||certifications.length>0||workAffiliations.length>0;
 const personal=personName.test(name)&&personBio.test(bio);
 if(brandInName)add('known_institution_brand','name',name);
 if(officialName)add('explicit_official_claim','name',name);
 if(officialBio)add('explicit_official_claim','bio',bio);
 if(personName.test(name))add('personal_name_or_role','name',name);
 if(personBio.test(bio))add('personal_self_description','bio',bio);
 if(!legacy)for(const text of [...new Set(certifications)])add('organization_certification','certification',text);
 for(const work of workAffiliations)signals.push({code:'organization_affiliation_in_verified_work',field:'work',text:work.title,workId:work.workId});
 let state='unknown';
 if(candidate.unresolvedProfileConflict||!evidence.length){reasons.push(candidate.unresolvedProfileConflict?'conflicting_profile':'no_bound_public_profile');}
 else if(officialName&&!personName.test(name)||brandInName&&!personName.test(name)||officialBio&&organizationName&&!personal){state='institution_official';reasons.push('institution_or_official_positioning');}
 else if(personal&&affiliation){state='personal_affiliated_review';reasons.push('personal_positioning_with_organization_affiliation');}
 else if(personal&&!officialBio){state='personal_ip_candidate';reasons.push('personal_name_and_self_description');}
 else if(affiliation||officialBio||brandInName){state='organization_or_affiliation_review';reasons.push('organization_signals_without_clear_account_owner');}
 else reasons.push('insufficient_personal_or_official_evidence');
 return {policyVersion:legacy?'personal-ip.1':accountTypePolicyVersion,state,excluded:state==='institution_official',eligible:state==='personal_ip_candidate',
   affiliation:affiliation?'organization_signal':'not_established',reasons,signals,evidence:[...evidence.map(e=>({sourceUrl:e.sourceUrl,creatorId:e.creatorId,observedAt:e.observedAt,receiptDigest:hash(e)})),...workAffiliations.map(w=>{const e=candidate.evidence.find(e=>e.work?.id===w.workId&&e.work.title===w.title);return{sourceUrl:e.work.url,creatorId:candidate.creatorId,observedAt:e.observedAt,receiptDigest:hash(w)};})],
   realPersonIdentityVerified:false,hiddenOwnershipVerified:false,humanConfirmationRequired:true};
}

export function personalIpDecision(content,accountType){
 if(accountType.excluded)return{state:'excluded_official',reason:'institution_official',recommendable:false};
 if(!accountType.eligible)return{state:'account_type_review',reason:accountType.state,recommendable:false};
 return{state:content.state==='recommendable'?'personal_ip_recommendable':content.state,reason:'content_and_public_account_positioning',recommendable:content.state==='recommendable'};
}
