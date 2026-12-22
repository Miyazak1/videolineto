// Stronger public positioning evidence for arbitrary nicknames. This is not
// private identity certification and does not change any business threshold.
export function applyStudyPresentationProof(args){return applyProof(args,false);}
// Alternative proof used by explicit policy.3 and independent offline previews.
// Policy.2 remains unchanged.
export function previewStudyPresentationProof(args){return applyProof(args,true);}
// An independent alternative for public education/career narratives.
// It does not require a name-shaped nickname or claim current enrolment.
export function previewPersonalEducationProof({ownership,profile,works,asOf}){
 if(ownership.state!=='needs_review'||!profile?.bioBound||profile.certificate||ownership.reason==='profile_observation_stale_or_invalid')return ownership;
 const end=Date.parse(asOf);
 if(!Number.isFinite(end)||!Number.isFinite(Date.parse(profile.observedAt))||Date.parse(profile.observedAt)>end||end-Date.parse(profile.observedAt)>7*86400000)return ownership;
 const bio=profile.bio??'';
 if(/官方|机构|公司|企业|集团|工作室|本校|我司|我们(?:的)?团队/.test(bio))return ownership;
 const clauses=bio.split(/[\n|｜，,]/).map(s=>s.trim());
 const claim=clauses.find(s=>!/(?:不是|并非|不代表|假如|假设|如果|计划|准备|未来|即将|将要|希望|女儿|儿子|孩子|家长|学员|客户|申请|辅导|招生|课程|服务|帮助|我们|他们|她们)/.test(s)&&(
  /(?:大学|学院|伦敦|爱丁堡|牛津|剑桥|UCL|LSE|UAL|IC).{0,20}(?:本科|本硕|硕士|博士)/i.test(s)||
  /(?:本科|本硕|硕士|博士).{0,20}(?:大学|学院)/.test(s)));
 if(!claim)return ownership;
 const proof=[];
 for(const w of works){
  if(w.creatorId!==profile.creatorId||!w.titleComplete||!['bound_profile_card','bound_detail_description'].includes(w.titleBinding)||!/^\d{10,30}$/.test(w.workId??''))continue;
  const date=Date.parse(w.publishedAt),observed=Date.parse(w.observedAt);
  if(!Number.isFinite(date)||!Number.isFinite(observed)||date<end-180*86400000||date>end||observed>end||end-observed>7*86400000)continue;
  if(!new RegExp('^https://www\\.douyin\\.com/(?:video|note)/'+w.workId+'$').test(w.sourceUrl??''))continue;
  const body=w.title.replace(/#[^\s#]+/g,' ');
  const sentence=body.split(/[。！？!\n；;]/).find(s=>{
   if(/采访|访谈|假如|假设|如果|计划|未来|即将|将要|不曾|从未|没有|没读|没去|未曾|建议|应该|女儿|儿子|客户|案例/.test(s))return false;
   const m=s.match(/(?:我(?:自己|当年|曾经)?|本人)(?:在[^，。;；！？!\n]{1,24})?(?:读书|读本科|读硕士|读博士|留学)/);
   return Boolean(m&&!/帮|教|带|申请|学生|学员|他们|她们/.test(m[0]));
  });
  if(sentence&&!proof.some(p=>p.workId===w.workId))proof.push(w);
 }
 if(proof.length<2)return ownership;
 const signals=[...ownership.signals,{kind:'bound_personal_education_claim',text:claim,sourceUrl:profile.sourceUrl,observedAt:profile.observedAt},...proof.slice(0,2).map(w=>({kind:'recent_first_person_education_experience',text:w.title,sourceUrl:w.sourceUrl,observedAt:w.observedAt}))];
 return {...ownership,state:'personal_ip',reason:'bound_education_claim_and_two_explicit_first_person_experiences',signals,support:signals.map(s=>({kind:s.kind,sourceUrl:s.sourceUrl,observedAt:s.observedAt})),gaps:['independent_operation_not_verified'],excluded:false,authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false};
}
function applyProof({ownership,profile,works,asOf},preview){
 if(ownership.state!=='needs_review'||!profile?.bioBound||profile.certificate||ownership.reason==='profile_observation_stale_or_invalid')return ownership;
 const bio=profile.bio??'';
 if(/官方|机构|公司|企业|集团|工作室|本校|我司|我们(?:的)?团队/.test(bio))return ownership;
 const clauses=bio.split(/[\n|｜，,]/).map(s=>s.trim()).filter(Boolean);
 const legacyClaim=s=>!/(?:申请|辅导|招生|课程|客户|案例|录取|提供|帮助|曾经|曾任|前任|原任|不是|并非|假如)/.test(s)&&(
  /(?:本科|硕士|博士|博[一二三四五六七]|大[一二三四]).{0,12}在读/.test(s)||
  /[\p{L}\p{S}].{0,30}大[一二三四](?:$|\s)/u.test(s)||
  /(?:一个|本人|我是).{0,20}在.{1,20}(?:读书|上学)/.test(s)||
  /[→➡].{1,40}(?:本科|硕士|博士)/.test(s));
 const previewClaim=s=>!/(?:申请|辅导|招生|课程|客户|案例|录取|提供|帮助|曾经|曾任|前任|原任|不是|并非|假如|假设|如果|不再|没有|尚未|计划|准备|希望|想去|即将|将要|未来|女儿|儿子|孩子|家长|学员|他们|她们|我们)/.test(s)&&(legacyClaim(s)||/(?:本科|本硕|本博|硕士|博士)\s*(?:留学中|求学中|在读)/.test(s));
 const claim=clauses.find(preview?previewClaim:legacyClaim);
 if(!claim)return ownership;
 const end=Date.parse(asOf),personal=[];
 for(const w of works){
  if(w.creatorId!==profile.creatorId||!w.titleComplete||!/^\d{10,30}$/.test(w.workId??'')||!Number.isFinite(Date.parse(w.publishedAt))||!Number.isFinite(Date.parse(w.observedAt))||Date.parse(w.publishedAt)<end-180*86400000||Date.parse(w.publishedAt)>end||Date.parse(w.observedAt)>end||end-Date.parse(w.observedAt)>7*86400000)continue;
  if(!new RegExp('^https://www\\.douyin\\.com/(?:video|note)/'+w.workId+'$').test(w.sourceUrl??''))continue;
  if(/(?:假如|假设|如果|采访|访谈|客户|学生案例|自我成长)/.test(w.title))continue;
  if(preview){const body=w.title.replace(/#[^\s#]+/g,' '),personal=/我|本人|自己|妈咪镜头下/.test(body),academic=/(?:留学|读书|读博|博士|硕士|本科|上课|上学|开学|大学|学习|毕业典礼|welcome\s+week)/i.test(body)||/妈咪镜头下/.test(body)&&/毕业典礼/.test(w.title);if(!personal||!academic)continue;}
  if((preview||/我的|我在|我.{0,20}(?:留学|读书|读博|博士|硕士|本科|上课|开学|大学|英国|牛津|伦敦|港大|学习|申请)|(?:读博|留学|博士).{0,15}(?:我|本人)/.test(w.title))&&!personal.some(p=>p.workId===w.workId))personal.push(w);
 }
 if(personal.length<2)return ownership;
 const signals=[...ownership.signals,{kind:'bound_personal_study_claim',text:claim,sourceUrl:profile.sourceUrl,observedAt:profile.observedAt},...personal.slice(0,2).map(w=>({kind:'recent_personal_study_experience',text:w.title,sourceUrl:w.sourceUrl,observedAt:w.observedAt}))];
 return {...ownership,state:'personal_ip',reason:'bound_study_claim_and_two_recent_personal_experiences',signals,support:signals.map(s=>({kind:s.kind,sourceUrl:s.sourceUrl,observedAt:s.observedAt})),gaps:['independent_operation_not_verified'],excluded:false,authenticityVerified:false,independentOperationVerified:false,teamControlVerified:false};
}
