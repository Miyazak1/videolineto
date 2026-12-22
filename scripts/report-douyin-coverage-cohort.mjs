import fs from 'node:fs/promises';import path from 'node:path';
import{summarizeDouyinCohort}from'../src/discovery/douyin-coverage-cohort.mjs';
const[input,out]=process.argv.slice(2);if(!input||!path.isAbsolute(out??''))throw new Error('capture and new absolute output required');
const capture=JSON.parse(await fs.readFile(input,'utf8')),report=summarizeDouyinCohort(capture);
const esc=x=>String(x??'未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const rate=x=>x.absenceFraction?`${x.absenceFraction.numerator}/${x.absenceFraction.denominator}（${(100*x.absenceFraction.numerator/x.absenceFraction.denominator).toFixed(1)}%）`:'不可计算';
const groupLabels={study_education:'留学教育入口',food_life:'做饭生活入口',photography_skill:'摄影技能入口',travel_life:'旅行生活入口'};
const states={listed:'已在主页找到',confirmed_absent_from_observed_profile:'确认在已覆盖主页中缺席',inconclusive:'尚不能判断',duplicate_author:'重复账号，不重复计数'};
const reasons={seed_identity_or_access_unverified:'种子作品身份或访问未核实',profile_access_unverified:'主页访问未核实',profile_control_detail_unverified:'主页对照作品详情未核实',
 invalid_profile_page_scope:'主页数据范围或页内容异常',conflicting_same_cursor_pages:'相同游标返回内容冲突',first_profile_page_not_observed:'未取得主页首屏',cursor_cycle:'游标发生循环',continuation_unknown:'分页延续状态未知',
 profile_control_not_bound_to_visible_card:'主页可见卡片与对照未绑定',capture_issue_requires_review:'存在读取异常需复查',external_seed_observed_in_profile:'搜索入口作品出现在主页',seed_not_reverified_after_profile:'主页检查后未再次核实种子可访问',
 seed_publication_changed_or_unknown:'种子发布时间变化或未知',pinned_state_unknown:'置顶状态未知',post_publication_unknown:'普通作品日期未知',post_order_not_chronological:'普通作品顺序异常',
 seed_date_not_covered_before_limit:'有限翻页未覆盖到种子日期',public_list_end_observed:'连续页链到达公开列表末尾',continuous_prefix_crossed_seed_date:'连续普通作品序列已翻过种子日期',seed_still_accessible_after_profile:'主页检查后种子详情仍可访问'};
const newVerdict=report.newSamples.confirmedAbsent>0?'新增账号也出现该现象，因此并非只限原来的两个账号。':'本轮新增有效样本中尚未复现缺席，不能据此证明现象仅限原两个账号。';
const diversity=report.newSamples.listed>0?'同时存在可正常找到入口作品的账号，不能说所有账号都发生。':'';
const rows=cohort=>report.results.filter(r=>r.cohort===cohort).map(r=>{const raw=capture.samples.find(s=>s.sampleId===r.sampleId);
 return`<tr data-sample="${esc(r.sampleId)}"><td>${esc(r.sampleId)}</td><td>${esc(r.name)}<small>${esc(groupLabels[r.group]??r.group)}</small></td><td><a href="https://www.douyin.com/video/${esc(r.seedWorkId)}" target="_blank" rel="noreferrer">${esc(raw.seedBefore?.response?.title?.slice(0,70)??r.seedWorkId)}</a></td><td>${esc(states[r.state])}</td><td>${r.linkedPages}页 / ${r.observedWorks}条</td><td>${r.controlVerified?'已核实':'未核实'}</td><td>${r.reasons.map(x=>esc(reasons[x]??x)).join('；')}</td></tr>`;
}).join('');
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>抖音扩大样本核查</title>
<style>body{font:16px/1.65 system-ui;max-width:1350px;margin:32px auto;padding:0 20px;color:#243244}.notice{background:#fff2ce;padding:16px}.result{background:#edf6ff;padding:16px}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;min-width:1050px;margin:18px 0}td,th{border:1px solid #ccd5df;padding:8px;text-align:left;overflow-wrap:anywhere}small{display:block;color:#526174}a{color:#1559a0}h1{font-size:28px}pre{white-space:pre-wrap}</style>
<h1>抖音扩大样本核查</h1><p class="notice">固定入口的便利样本，非随机抽样。统计单位为每位作者的一条独立搜索入口作品，不是账号全部作品，也不是全抖音发生率。搜索缓存仅选入口，作者身份和主页结果均另作真实浏览器核查。无TikHub、无付费、无业务名单写入，原演示保留。</p>
<p class="result">${newVerdict}${diversity}缺席指“详情仍可访问，但未出现在已覆盖的公开主页序列中”，不解释为删除、私密、审核或广告。</p>
<h2>新增样本</h2><p>已尝试 ${report.newSamples.attempted} 个入口；可比较独立账号 ${report.newSamples.comparable} 个：主页找到 ${report.newSamples.listed} 个、确认缺席 ${report.newSamples.confirmedAbsent} 个。未能判断 ${report.newSamples.inconclusive} 个，重复账号 ${report.newSamples.duplicateAuthors} 个。</p>
<p>本样本条件下缺席比例：<strong>${rate(report.newSamples)}</strong>。失败和未覆盖完整的观察不算缺席；分母不包含原问题账号或主页抽取的控制作品。</p>
<div class="scroll"><table id="groups"><tr><th>入口分组</th><th>尝试</th><th>可比较</th><th>主页找到</th><th>确认缺席</th><th>未能判断</th><th>本组样本比例</th></tr>${Object.entries(report.newByGroup).map(([g,t])=>`<tr><td>${esc(groupLabels[g]??g)}</td><td>${t.attempted}</td><td>${t.comparable}</td><td>${t.listed}</td><td>${t.confirmedAbsent}</td><td>${t.inconclusive}</td><td>${rate(t)}</td></tr>`).join('')}</table></div>
<div class="scroll"><table id="new"><tr><th>编号</th><th>账号</th><th>独立入口</th><th>结果</th><th>覆盖</th><th>正常对照</th><th>依据或缺口</th></tr>${rows('new')}</table></div>
<h2>原4个账号复查，单独统计</h2><p>可比较 ${report.historicalRechecks.comparable} 个；找到 ${report.historicalRechecks.listed} 个，确认缺席 ${report.historicalRechecks.confirmedAbsent} 个；未能判断 ${report.historicalRechecks.inconclusive} 个。此组有历史问题选择偏差，不并入新增比例。</p>
<div class="scroll"><table id="historical"><tr><th>编号</th><th>账号</th><th>独立入口</th><th>结果</th><th>覆盖</th><th>正常对照</th><th>依据或缺口</th></tr>${rows('historical_recheck')}</table></div>
<h2>验证边界</h2><p>主页来源的正常控制作品共尝试 ${report.controls.attempted} 条，核实 ${report.controls.verified} 条。控制作品本来就来自主页，所以不参与缺席比例。内容分组按选样搜索入口预先标注，不是完整账号内容分类。</p>
<p>未执行的主样本：${report.primaryNotAttempted.map(esc).join('、')||'无'}。一个入口作品正常，不代表该账号所有作品均可完整取得；观察到多账号缺席，也不能据此断言平台普遍发生或推断内部原因。</p>
<p>运行证据和计划散列见同目录 report.json 与上级 cohort.json。此报告只读，不确认名单，不自动提升推荐，不发送联系或发布。</p></html>`;
await fs.mkdir(out);await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(out,'preview.html'),html);
console.log(JSON.stringify({newSamples:report.newSamples,historicalRechecks:report.historicalRechecks,byGroup:report.newByGroup,notAttempted:report.primaryNotAttempted}));
