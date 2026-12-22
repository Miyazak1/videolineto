import fs from 'node:fs/promises';
import path from 'node:path';
import {hash} from '../src/discovery/candidates.mjs';
const[input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('comparison input and new absolute output required');
const data=JSON.parse(await fs.readFile(input,'utf8'));
if(data.version!=='douyin-session-comparison.1'||!data.finishedAt||data.sessions.length!==2)throw new Error('finished two-session comparison required');
const ids=[...new Set(data.sessions.flatMap(s=>s.pages.map(p=>p.creatorId)))];
if(ids.length!==2)throw new Error('two authors required');
const summary={version:'douyin-session-comparison-report.1',sourceKind:'live_browser',sourceDigest:hash(data),authors:[],rootCauseProven:false,paidCalls:0,businessWrites:0};
for(const creatorId of ids){
 const contexts=data.sessions.map(s=>{
  const pages=s.pages.filter(p=>p.creatorId===creatorId),profile=pages.find(p=>p.kind==='profile'),missing=pages.find(p=>p.role==='missing'),control=pages.find(p=>p.role==='control');
  const bound=row=>Boolean(row?.detail?.creatorId===creatorId&&row.detail.workId===row.workId);
  const profileUsable=Boolean(profile&&profile.access==='no_explicit_access_prompt'&&profile.listedControl===true&&profile.pages.some(p=>p.requestCursor==='0')&&profile.crossedMissingDate);
  return {mode:s.mode,name:profile?.name??missing?.name,creatorId,missingWorkId:missing?.workId,controlWorkId:control?.workId,
   missingDetailBound:bound(missing),controlDetailBound:bound(control),access:profile?.access??'not_observed',
   anyLoginPrompt:pages.some(p=>p.access==='login_prompt'),observedProfileWorks:profile?.observedWorkCount??0,
   missingListed:profile?.listedMissing??null,controlListed:profile?.listedControl??null,crossedMissingDate:profile?.crossedMissingDate??false,
   profileUsable,missingFlags:missing?.detail?.flags??null,controlFlags:control?.detail?.flags??null,
   missingStatus:missing?.detail?.status??null,controlStatus:control?.detail?.status??null};
 });
 const comparable=contexts.every(c=>c.profileUsable&&c.missingDetailBound&&c.controlDetailBound&&!c.anyLoginPrompt);
 const outcome=!comparable?'session_comparison_inconclusive':contexts.every(c=>c.missingListed===false)?'absence_observed_in_both_sessions':
  contexts.every(c=>c.missingListed===true)?'absence_not_reproduced':'session_correlated_difference_not_causal_proof';
 summary.authors.push({creatorId,name:contexts[0].name,contexts,comparable,outcome,rootCauseProven:false});
}
const esc=x=>String(x??'未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const bool=x=>x===true?'是':x===false?'否':'未知';
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>抖音会话对照核查</title>
<style>body{font:16px/1.65 system-ui;max-width:1200px;margin:32px auto;padding:0 20px;color:#243244}article{border:1px solid #ccd5df;padding:20px;margin:24px 0}.notice{background:#fff3d1;padding:16px}.scroll{overflow:auto}table{border-collapse:collapse;min-width:800px;width:100%}td,th{border:1px solid #ccd5df;padding:8px;text-align:left}pre{white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:28px}</style>
<h1>抖音会话对照核查</h1><p class="notice">仅正常浏览公开页面，未登录浏览器使用本任务新建的独立配置，未导出或复制用户凭据。无TikHub、无付费、无业务写入。本轮没有证实两条主页缺席的根因。</p>
${summary.authors.map(a=>`<article><h2>${esc(a.name)}</h2><p>对照${a.comparable?'条件成立':'条件不足'}；${a.outcome==='session_comparison_inconclusive'?'登录提示、对照作品或读取证据不满足比较条件，不能作账号权限归因。':'只记录观察到的相关性，不作内部根因推断。'}</p>
<div class="scroll"><table><tr><th>环境</th><th>缺席作品详情已绑定</th><th>对照作品详情已绑定</th><th>主页观察作品数</th><th>主页含缺席作品</th><th>主页含对照作品</th><th>登录提示</th></tr>${a.contexts.map(c=>`<tr><td>${c.mode==='guest'?'未登录':'原登录配置'}</td><td>${bool(c.missingDetailBound)}</td><td>${bool(c.controlDetailBound)}</td><td>${c.observedProfileWorks}</td><td>${bool(c.missingListed)}</td><td>${bool(c.controlListed)}</td><td>${bool(c.anyLoginPrompt)}</td></tr>`).join('')}</table></div>
<p>“否”仅表示本次已观察数据中未取得，不自动表示作品已删除、私密或被审核。根因：未证实。</p><details><summary>原始状态字段对照（不解释其未公开语义）</summary><pre>${esc(JSON.stringify(a.contexts.map(c=>({mode:c.mode,missingFlags:c.missingFlags,controlFlags:c.controlFlags,missingStatus:c.missingStatus,controlStatus:c.controlStatus})),null,2))}</pre></details></article>`).join('')}
<p>长图文定位已在上一轮修复，40条身份均绑定，98项精确数值、62项未知的结果保持。两处覆盖缺口继续保留。继续确认内部原因需要新的公开证据、作者后台状态或平台针对具体作品ID的解释。</p></html>`;
await fs.mkdir(out);await fs.writeFile(path.join(out,'report.json'),JSON.stringify(summary,null,2));await fs.writeFile(path.join(out,'preview.html'),html);
console.log(JSON.stringify(summary.authors.map(a=>({name:a.name,outcome:a.outcome,comparable:a.comparable}))));
