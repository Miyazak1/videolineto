import {toBeijingInput,fromBeijingInput} from '/fields.js';
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
export function createEditor(root,{onChange,makeRow,profileName}){
 let model=null,controls=new Map(),errors=new Map();
 const changed=()=>{clearIssues();onChange(model);};
 function field(parent,label,path,value,set,{kind='text',options=null,help=''}={}){
  const wrap=el('label',label),id='field-'+path.replaceAll('.','-'),e=el(options?'select':kind==='textarea'?'textarea':'input');e.id=id;e.dataset.path=path;
  if(options){for(const [v,t] of options)e.append(new Option(t,v));if(!options.some(([v])=>v===value)){const invalid=new Option('原值无效，请重新选择','__invalid');invalid.disabled=true;e.prepend(invalid);e.value='__invalid';}else e.value=value;}else{if(kind!=='textarea')e.type=kind;e.value=kind==='datetime-local'?toBeijingInput(value):value??'';if(kind==='datetime-local')e.step='0.001';}
  const error=el('span');error.id=id+'-error';error.className='field-error';error.hidden=true;e.setAttribute('aria-describedby',error.id);controls.set(path,e);errors.set(path,error);wrap.append(e);if(help)wrap.append(el('small',help));wrap.append(error);parent.append(wrap);
  e.addEventListener(options?'change':'input',()=>{set(kind==='datetime-local'?fromBeijingInput(e.value):e.value);changed();});return e;
 }
 const completeness=[['unknown','未知'],['yes','完整'],['no','截断或不完整']],toChoice=v=>v===true?'yes':v===false?'no':v===null?'unknown':'__invalid',fromChoice=v=>v==='yes'?true:v==='no'?false:null;
 function render(){root.replaceChildren();controls=new Map();errors=new Map();if(!model){root.append(el('p','请载入模板或JSON资料。'));return;}
  field(root,'资料类型','dataKind',model.dataKind,v=>model.dataKind=v,{options:[['operator_supplied','人工录入声明（未核验）'],['demonstration','虚构演示（非真实资料）']]});
  field(root,'评估时间（北京时间）','asOf',model.asOf,v=>model.asOf=v,{kind:'datetime-local',help:'表单按北京时间填写，JSON仍使用UTC；不会自动填成当前时间。'});
  const rows=el('div');root.append(rows);
  for(const [i,o] of model.observations.entries()){
   const box=el('fieldset'),p=`observations.${i}`;box.className='observation';box.append(el('legend',`作品观察 ${i+1}`));rows.append(box);
   field(box,'作者UID（须与当前候选一致）',p+'.creatorId',o.creatorId,v=>o.creatorId=v);field(box,'作品BVID',p+'.workId',o.workId,v=>o.workId=v);
   const source=field(box,'公开来源链接',p+'.sourceUrl',o.sourceUrl,v=>o.sourceUrl=v);const derive=el('button','由BVID填充来源链接');derive.type='button';derive.addEventListener('click',()=>{o.sourceUrl=`https://www.bilibili.com/video/${o.workId}/`;source.value=o.sourceUrl;changed();});box.append(derive);
   field(box,'标题',p+'.title',o.title,v=>o.title=v,{kind:'textarea'});field(box,'标题完整性',p+'.titleComplete',toChoice(o.titleComplete),v=>o.titleComplete=fromChoice(v),{options:completeness});
   field(box,'发布时间（北京时间，未知可留空）',p+'.publishedAt',o.publishedAt,v=>o.publishedAt=v,{kind:'datetime-local'});field(box,'观察时间（北京时间）',p+'.observedAt',o.observedAt,v=>o.observedAt=v,{kind:'datetime-local'});
   field(box,'来源说明',p+'.note',o.note,v=>o.note=v,{kind:'textarea',help:'说明人工核查依据，最多300字符；不要填凭据。'});
   const profileLabel=el('label'),toggle=el('input');toggle.type='checkbox';toggle.checked=o.profile!==null;toggle.setAttribute('aria-label',`作品观察 ${i+1} 本次重新核查了简介`);profileLabel.append(toggle,document.createTextNode('本次重新核查了简介'));box.append(profileLabel);toggle.addEventListener('change',()=>{o.profile=toggle.checked?{name:profileName(),bio:null,complete:null}:null;render();changed();});
   if(o.profile!==null){field(box,'本次核查名称',p+'.profile.name',o.profile.name,v=>o.profile.name=v);field(box,'本次核查简介',p+'.profile.bio',o.profile.bio,v=>o.profile.bio=v||null,{kind:'textarea'});field(box,'简介完整性',p+'.profile.complete',toChoice(o.profile.complete),v=>o.profile.complete=fromChoice(v),{options:completeness});}
   const remove=el('button',`删除作品观察 ${i+1}`);remove.type='button';remove.addEventListener('click',()=>{model.observations.splice(i,1);render();changed();});box.append(remove);
  }
  const add=el('button','增加作品观察');add.type='button';add.disabled=model.observations.length>=30;add.addEventListener('click',()=>{model.observations.push(makeRow());render();changed();controls.get(`observations.${model.observations.length-1}.workId`)?.focus();});root.append(add);
  const coverage=el('fieldset');coverage.append(el('legend','采样声明（真实性未验证）'));root.append(coverage);
  field(coverage,'采样方式','coverage.selection',model.coverage.selection,v=>model.coverage.selection=v,{options:[['curated','精选资料'],['recent_chronological','按时间近期采样'],['unknown','未知']]});field(coverage,'是否声明连续采样','coverage.contiguous',String(model.coverage.contiguous),v=>model.coverage.contiguous=v==='true',{options:[['false','未声明连续'],['true','声明连续（非平台证明）']]});
  field(coverage,'采样作品集合（每行一个BVID）','coverage.workIds',Array.isArray(model.coverage.workIds)?model.coverage.workIds.join('\n'):'',v=>model.coverage.workIds=v.split(/[\s,]+/).filter(Boolean),{kind:'textarea',help:'保留实际顺序，不自动去重。精选资料可留空。'});
 }
 function clearIssues(){for(const e of controls.values())e.removeAttribute('aria-invalid');for(const e of errors.values()){e.hidden=true;e.textContent='';}}
 return {get model(){return model;},load(value){if(!value||typeof value!=='object'||Array.isArray(value)||!Array.isArray(value.observations)||value.observations.length>30||value.observations.some(o=>!o||typeof o!=='object'||Array.isArray(o)||o.profile!==null&&(!o.profile||typeof o.profile!=='object'||Array.isArray(o.profile)))||!value.coverage||typeof value.coverage!=='object'||Array.isArray(value.coverage))throw new Error('JSON结构无法载入表单，请使用当前完整模板。');model=structuredClone(value);render();},clear(){model=null;render();},clearIssues,issues(issues){clearIssues();for(const issue of issues){const e=controls.get(issue.path),error=errors.get(issue.path);if(e&&error){e.setAttribute('aria-invalid','true');error.hidden=false;error.textContent+=(error.textContent?'；':'')+issue.message;}}},focus(path){const e=controls.get(path)??root;e.tabIndex=e.tabIndex<0?0:e.tabIndex;e.focus();e.scrollIntoView({block:'center'});}};
}
