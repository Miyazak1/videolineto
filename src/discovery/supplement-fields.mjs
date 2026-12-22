// Browser/server shared field diagnostics. They do not authenticate declarations.
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const time=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,19)===v.slice(0,19);
export function validateSupplementFields(batch,context){
 const issues=[],add=(path,code,message)=>issues.push({path,code,message});
 const schema=(v,keys,path)=>{if(!plain(v)){add(path,'invalid_fields','请填写对象格式的字段。');return false;}for(const k of keys)if(!Object.hasOwn(v,k))add(path?`${path}.${k}`:k,'invalid_fields','缺少此字段，请使用完整模板。');for(const k of Object.keys(v))if(!keys.includes(k))add(path?`${path}.${k}`:k,'invalid_fields','此字段不受支持，请删除。');return true;};
 if(!schema(batch,['version','dataKind','scope','baselineDigest','candidateKey','asOf','observations','coverage'],''))return issues;
 if(batch.version!=='manual-supplement.1')add('version','invalid_version_or_kind','补证包版本不受支持。');if(!['operator_supplied','demonstration'].includes(batch.dataKind))add('dataKind','invalid_version_or_kind','请选择人工声明或虚构演示。');
 if(JSON.stringify(batch.scope&&Object.keys(batch.scope).sort().map(k=>[k,batch.scope[k]]))!==JSON.stringify(Object.keys(context.scope).sort().map(k=>[k,context.scope[k]])))add('scope','scope_mismatch','需求或项目不符，请切换到对应候选或重新载入模板。');
 if(batch.baselineDigest!==context.baselineDigest)add('baselineDigest','baseline_mismatch','原快照已不匹配，请重新载入当前模板，不要改摘要来强行通过。');if(batch.candidateKey!==context.candidateKey)add('candidateKey','candidate_mismatch','补证包与当前候选不符。');
 if(!time(batch.asOf))add('asOf','invalid_time','请填写评估时间。JSON时间须为有效UTC时间并以Z结尾。');else if(Date.parse(batch.asOf)<Date.parse(context.asOf)||Date.parse(batch.asOf)>Date.parse(context.now))add('asOf','asof_out_of_range','评估时间不能早于原快照或晚于当前时间。');
 if(!Array.isArray(batch.observations)||batch.observations.length<1||batch.observations.length>30)add('observations','invalid_observation_count','请录入1至30条作品观察。');
 const seen=new Set(),known=new Map((context.knownWorks??[]).map(w=>[w.id,w]));
 for(const [i,o] of (Array.isArray(batch.observations)?batch.observations.slice(0,30):[]).entries()){
  const p=`observations.${i}`;if(!schema(o,['creatorId','workId','sourceUrl','title','titleComplete','publishedAt','observedAt','profile','note'],p))continue;
  if(o.creatorId!==context.creatorId)add(p+'.creatorId','owner_mismatch','作者UID须与当前候选一致；不能通过昵称确认归属。');
  if(typeof o.workId!=='string'||!/^BV[A-Za-z0-9]{10}$/.test(o.workId))add(p+'.workId','duplicate_or_invalid_work','请填写完整BVID：BV后为10位字母或数字。');else if(seen.has(o.workId))add(p+'.workId','duplicate_or_invalid_work','此作品在本包中重复，请合并或删除重复行。');seen.add(o.workId);
  if(o.sourceUrl!==`https://www.bilibili.com/video/${o.workId}/`)add(p+'.sourceUrl','source_mismatch','来源须精确对应BVID，使用HTTPS公开作品链接，不能带参数或相似域名。');
  if(context.otherWorkIds?.includes(o.workId))add(p+'.workId','existing_owner_conflict','此作品已归属其他作者，须先核查，不能在此改归属。');
  for(const [key,max] of [['title',2000],['note',300]])if(typeof o[key]!=='string'||!o[key].trim()||o[key].length>max)add(p+'.'+key,'invalid_text',key==='title'?'请填写1至2000字符的标题。':'请填写1至300字符的来源说明。');
  if(![true,false,null].includes(o.titleComplete))add(p+'.titleComplete','invalid_completeness','请明确选择完整、截断或未知。');
  if(!time(o.observedAt))add(p+'.observedAt','invalid_time','请填写有效观察时间。');else if(time(batch.asOf)&&Date.parse(o.observedAt)>Date.parse(batch.asOf))add(p+'.observedAt','observation_or_publication_in_future','观察时间不能晚于评估时间。');
  if(o.publishedAt!==null&&!time(o.publishedAt))add(p+'.publishedAt','invalid_time','发布时间须为有效时间，未知请留空。');else if(o.publishedAt&&time(o.observedAt)&&Date.parse(o.publishedAt)>Date.parse(o.observedAt))add(p+'.publishedAt','observation_or_publication_in_future','发布时间不能晚于观察时间。');
  const old=known.get(o.workId);if(old){if(time(o.observedAt)&&Date.parse(o.observedAt)<=Date.parse(old.observedAt))add(p+'.observedAt','observation_not_newer','既有作品的补证观察必须晚于原观察。');if(old.publishedAt&&(!time(o.publishedAt)||Date.parse(o.publishedAt)!==Date.parse(old.publishedAt)))add(p+'.publishedAt','publication_change_requires_review','既有发布时间不可静默改写，请沿用原值；确有错误须另行核查。');}
  if(o.profile!==null&&schema(o.profile,['name','bio','complete'],p+'.profile')){if(typeof o.profile.name!=='string'||!o.profile.name.trim()||o.profile.name.length>300)add(p+'.profile.name','invalid_text','请填写1至300字符的本次核查名称。');if(o.profile.bio!==null&&(typeof o.profile.bio!=='string'||o.profile.bio.length>3000))add(p+'.profile.bio','invalid_profile','简介最多3000字符，未知可留空。');if(![true,false,null].includes(o.profile.complete))add(p+'.profile.complete','invalid_completeness','请明确简介完整性，未知不当作完整。');}
 }
 if(schema(batch.coverage,['selection','contiguous','workIds'],'coverage')){const c=batch.coverage;if(!['curated','recent_chronological','unknown'].includes(c.selection))add('coverage.selection','invalid_coverage','请选择精选资料、近期连续采样或未知。');if(typeof c.contiguous!=='boolean')add('coverage.contiguous','invalid_coverage','请明确是否声明连续采样。');if(!Array.isArray(c.workIds)||c.workIds.length>30||new Set(c.workIds).size!==c.workIds.length)add('coverage.workIds','invalid_coverage','作品集合最多30条，不能重复。');else{const allowed=new Set([...known.keys(),...seen]);if(c.workIds.some(id=>!allowed.has(id)))add('coverage.workIds','invalid_coverage','采样集合包含当前候选和补证包之外的作品。');}}
 return issues;
}
export function toBeijingInput(iso){return time(iso)?new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,-1):'';}
export function fromBeijingInput(local){if(!local)return null;const d=new Date(local+'Z');return Number.isFinite(d.getTime())?new Date(d.getTime()-8*3600000).toISOString():local;}
