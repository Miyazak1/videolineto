import fs from 'node:fs/promises';import path from 'node:path';
import{hash,mergeSearchHits}from'../src/discovery/candidates.mjs';
import{triageCandidates,triageCandidatesLegacy}from'../src/discovery/triage.mjs';
import{compareDouyinWorkMetrics}from'../src/discovery/douyin-work-audit.mjs';
import{gapLabels,stateLabels,actionLabels}from'../src/discovery/triage-preview.mjs';
const[auditFile,statisticsFile,coverageFile,out]=process.argv.slice(2);
if(!auditFile||!statisticsFile||!coverageFile||!path.isAbsolute(out??''))throw new Error('three evidence files and new absolute output required');
const[audit,statistics,coverage]=await Promise.all([auditFile,statisticsFile,coverageFile].map(async p=>JSON.parse(await fs.readFile(p,'utf8'))));
if(audit.version!=='douyin-work-audit.1'||statistics.auditDigest!==hash(audit)||coverage.version!=='douyin-coverage-cohort-report.1')throw new Error('source evidence digest/version mismatch');
const scope={projectId:'isolated_content_policy',runId:'frozen_evidence_comparison',queryId:'study_abroad_topic'};
const rule=JSON.parse(await fs.readFile(new URL('../docs/samples/douyin-pilot-match-rule.json',import.meta.url),'utf8'));
const hits=[],titleMarks=new Map();
for(const author of audit.authors)for(const row of author.works){
 const checked=compareDouyinWorkMetrics(row),w=row.response;
 if(!checked.identityVerified||!w||w.creatorId!==author.creatorId)throw new Error('unbound work in comparison');
 const hitId=`observed_${author.creatorId}_${w.workId}`;
 hits.push({scope,hitId,platform:'douyin',creatorId:w.creatorId,creatorUrl:w.profileUrl,name:w.name,bio:null,observedAt:w.observedAt,
  source:{kind:'browser_seed',keyword:'已核实作品详情的离线内容重评',pageToken:null,rank:hits.length+1,url:w.sourceUrl},
  work:{id:w.workId,url:w.sourceUrl,title:w.title,publishedAt:w.publishedAt}});
 titleMarks.set(hitId,true);
}
const merged=mergeSearchHits({scope,sourceKind:'live_browser',asOf:audit.finishedAt,hits});
const quality={scope,mergedDigest:hash(merged),evidence:merged.candidates.flatMap(c=>c.evidence.map(e=>({evidenceId:e.evidenceId,titleComplete:e.hitIds.every(id=>titleMarks.has(id)),profileComplete:null}))),
 coverage:merged.candidates.map(c=>({candidateKey:c.key,evidenceDigest:hash(c.evidence),selection:'unknown',contiguous:false,
  workIds:[...new Set(c.evidence.filter(e=>e.work).map(e=>e.work.id))],
  knownMissingWorkIds:coverage.results.filter(r=>r.creatorId===c.creatorId&&r.state==='confirmed_absent_from_observed_profile').map(r=>r.seedWorkId).filter(id=>c.evidence.some(e=>e.work?.id===id))}))};
const before=triageCandidatesLegacy(merged,rule,quality),after=triageCandidates(merged,rule,quality);
const report={version:'content-policy-comparison.1',sourceKind:'live_browser_reanalysis_no_new_platform_calls',asOf:audit.finishedAt,
 sourceDigests:{audit:hash(audit),statistics:hash(statistics),coverage:hash(coverage)},scope,rule,quality,before,after,
 authors:merged.candidates.map(c=>({creatorId:c.creatorId,name:c.profile.name,profileUrl:`https://www.douyin.com/user/${c.creatorId}`,
   before:before.results.find(r=>r.candidateKey===c.key),after:after.results.find(r=>r.candidateKey===c.key),
   statistics:statistics.authors.find(a=>a.creatorId===c.creatorId)?.verifiedVisibleStatistics??null})),
 businessWrites:0,paidCalls:0,executionAllowed:false,shortlistConfirmed:false};
const esc=x=>String(x??'未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const number=f=>{if(!f)return'未知';const n=BigInt(f.numerator),d=BigInt(f.denominator),remainder=n*1000n%d;let scaled=n*1000n/d;if(remainder*2n>=d)scaled++;const decimal=String(scaled%1000n).padStart(3,'0').replace(/0+$/,'');return`${remainder?'≈':''}${scaled/1000n}${decimal?'.'+decimal:''}`;};
const confidence={limited:'内容依据足够，样本质量有限',supported_sample:'内容与样本证据较充分',insufficient:'内容证据不足或有待核查问题'};
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>内容推荐与数据质量 · 新规则预览</title>
<style>body{font:16px/1.65 system-ui;max-width:1250px;margin:32px auto;padding:0 20px;color:#243244}.notice{background:#fff3d1;padding:16px}.rules{background:#edf6ff;padding:16px}article{border:1px solid #ccd5df;border-radius:10px;margin:24px 0;padding:20px}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;min-width:650px}td,th{border:1px solid #ccd5df;padding:8px;text-align:left}small{color:#526174}a{color:#1559a0}.tag{background:#e4f2e8;padding:4px 8px;display:inline-block}pre{white-space:pre-wrap}@media(max-width:600px){h1{font-size:26px}article{padding:12px}}</style>
<h1>内容推荐与数据质量 · 新规则预览</h1><p class="notice">按已采集的真实公开资料离线重评，没有新增平台调用。此页只展示内容相关性推荐；受众、主营方向和商业适配仍需核查，不确认名单，不发送邀约，不写业务数据。</p>
<p class="rules">内容门槛：至少${after.policy.minimumSupportingWorks}条不同作品的近期、完整且可核实标题支持所需主题；身份冲突和排除语境仍阻断。连续覆盖、全量作品和10条参考样本不再是推荐前提。置信提示是定性说明，不是概率。</p>
<p>本次词表仅演示“留学主题相关内容”，没有验证具体本科受众或商业合作适配。评估时点为原观察快照 ${esc(report.asOf)}，不是实时数据。</p>
${report.authors.map(a=>`<article data-creator="${esc(a.creatorId)}"><h2>${esc(a.name)}</h2><a href="${esc(a.profileUrl)}" target="_blank" rel="noreferrer">公开主页</a>
<p>旧规则：<span class="old-state">${esc(stateLabels[a.before.state])}</span> → 新规则：<strong class="new-state">${esc(stateLabels[a.after.state])}</strong></p>
<p class="tag">${esc(confidence[a.after.confidence.level])}</p><p>内容支持：${a.after.eligibleSupportingWorkCount}条不同作品；可核实近期标题样本：${a.after.usableRecentWorkCount}条。</p>
<h3>内容判断的阻断问题</h3><ul class="blocking">${a.after.blockingGaps.length?a.after.blockingGaps.map(g=>`<li>${esc(gapLabels[g]??g)}</li>`).join(''):'<li>无；内容规则可推荐，仍不等于名单确认。</li>'}</ul>
<h3>数据质量提示</h3><ul class="quality">${a.after.dataQualityWarnings.map(g=>`<li>${esc(gapLabels[g]??g)}</li>`).join('')||'<li>未列出额外提示；仍不宣称全账号数据完整。</li>'}</ul>
${a.after.sampleQuality.knownMissingWorkIds.length?`<p class="notice">已知未出现在主页的作品仍保留：${a.after.sampleQuality.knownMissingWorkIds.map(id=>`<a href="https://www.douyin.com/video/${esc(id)}" target="_blank" rel="noreferrer">${esc(id)}</a>`).join('、')}。这是覆盖提示，不自动否定整个账号。</p>`:''}
<h3>已采集样本的表现</h3><p>仅统计有页面精确核实值的视频样本；未知不补0，不把均值当账号全量水平。缺播放量时不计算播放相关比率，日增长趋势未验证。</p>
${a.statistics?`<div class="scroll"><table><tr><th>指标</th><th>有效 / 缺失</th><th>均值</th><th>中位数</th></tr>${Object.entries(a.statistics.metrics).map(([k,m])=>`<tr><td>${esc(({plays:'播放',likes:'点赞',comments:'评论',favorites:'收藏',shares:'分享'})[k]??k)}</td><td>${m.validCount} / ${m.missingCount}</td><td>${esc(number(m.mean))}</td><td>${esc(number(m.median))}</td></tr>`).join('')}</table></div>`:'<p>统计数据未提供。</p>'}
<h3>后续建议，不自动执行</h3><ul>${a.after.plan.actions.map(x=>`<li>${x.optional?'可选：':''}${esc(actionLabels[x.kind]??x.kind)}</li>`).join('')||'<li>人员复核内容与商业适配，再决定是否确认名单。</li>'}</ul>
<details><summary>查看支持内容判断的作品</summary><ul>${a.after.works.filter(w=>a.after.contentAssessment.supportingWorkIds.includes(w.workId)).map(w=>`<li><a href="https://www.douyin.com/video/${esc(w.workId)}" target="_blank" rel="noreferrer">${esc(w.title)}</a><small> · ${esc(w.publishedAt)}</small></li>`).join('')}</ul></details></article>`).join('')}
<p>旧版结果保留用于比较。内容证据不足时仍须补证；只有资料有冲突或不足以判断主题时阻断。数据覆盖未知和缺失指标始终可见。</p></html>`;
await fs.mkdir(out);await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(out,'preview.html'),html);
console.log(JSON.stringify(report.authors.map(a=>({name:a.name,before:a.before.state,after:a.after.state,support:a.after.eligibleSupportingWorkCount,quality:a.after.dataQualityWarnings,knownMissing:a.after.sampleQuality.knownMissingWorkIds}))));
