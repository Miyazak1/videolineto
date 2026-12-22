import fs from 'node:fs/promises';
import path from 'node:path';
import { assessDouyinCoverage, compareDouyinWorkMetrics } from '../src/discovery/douyin-work-audit.mjs';
import { summarizeWorks } from '../src/discovery/analytics.mjs';
import { hash } from '../src/discovery/candidates.mjs';
const [input, out, ...coverageInputs] = process.argv.slice(2);
if (!input || !out || !path.isAbsolute(out)) throw new Error('audit input and new absolute output required');
const audit = JSON.parse(await fs.readFile(input, 'utf8'));
if (audit.version !== 'douyin-work-audit.1' || !audit.finishedAt || !Array.isArray(audit.authors) || audit.authors.length > 4) throw new Error('bounded finished audit required');
if (coverageInputs.length > 4) throw new Error('bounded coverage inputs required');
const extras = await Promise.all(coverageInputs.map(async file => JSON.parse(await fs.readFile(file, 'utf8'))));
if (extras.some(e => e.version !== audit.version || !e.finishedAt)) throw new Error('finished coverage input required');
const extra = extras.length ? { authors: extras.flatMap(e => e.authors), finishedAt: extras.map(e => e.finishedAt).sort().at(-1) } : null;
if (extra && new Set(extra.authors.map(a => a.creatorId)).size !== extra.authors.length) throw new Error('duplicate coverage author requires reconciliation');
const metrics = ['likes', 'comments', 'favorites', 'shares'];
const labels = { likes: '点赞', comments: '评论', favorites: '收藏', shares: '分享' };
const stateLabels = { exact_match: '数值一致', identity_unverified: '页面身份/标题未完整核实', response_missing: '缺响应值',
  mismatch: '数值不一致', abbreviated_not_exact: '显示缩略值', display_missing: '未找到数值元素', display_not_numeric: '按钮文字，数值未知' };
const gapLabels = { recent_video_count_below_target: '近90天视频少于10条', recent_window_end_not_reached: '尚未翻过近期窗口',
  pinned_status_unknown: '置顶状态未知', non_pinned_order_not_chronological: '普通作品顺序存在倒序异常',
  capture_issues_require_review: '采集异常需复查', dom_response_pin_conflict: '页面置顶与响应冲突' };
gapLabels.known_recent_work_missing_from_profile = '已知近期作品未出现在主页列表，完整性存疑';
gapLabels.known_work_publication_conflict = '主页和作品详情发布时间冲突';
const report = { version: 'douyin-work-audit-report.1', sourceKind: 'live_browser', asOf: audit.finishedAt,
  auditDigest: hash(audit), coverageAuditDigest: extra ? hash(extra) : null, authors: [], businessWrites: 0, paidCalls: 0,
  coverageSources: extras.map((e,i) => ({ file: coverageInputs[i], digest: hash(e) })),
  platformAcceptance: 'not_verified', shortlistConfirmed: false };
for (const author of audit.authors) {
  if (!/^MS4[A-Za-z0-9_-]{7,197}$/.test(author.creatorId) || author.profileUrl !== `https://www.douyin.com/user/${author.creatorId}` ||
      !Array.isArray(author.works) || author.works.length > 10 || author.works.some(w => !/^\d{10,30}$/.test(w.workId) ||
      w.creatorId !== author.creatorId || w.sourceUrl !== `https://www.douyin.com/video/${w.workId}`)) throw new Error('invalid report author/work scope');
  const replacement = extra?.authors.find(a => a.creatorId === author.creatorId);
  const coverageAuthor = replacement ?? author;
  const coverageTime = a => a.domSnapshots.at(-1)?.observedAt ?? a.pages.at(-1)?.observedAt ?? a.startedAt;
  const coverage = assessDouyinCoverage(coverageAuthor, { asOf: coverageTime(coverageAuthor),
    knownWorks: author.works.map(w => w.response ?? w.baseline).filter(Boolean) });
  const beforeCoverage = assessDouyinCoverage(author, { asOf: coverageTime(author) });
  const works = author.works.map(compareDouyinWorkMetrics);
  const rows = author.works.filter((w,i) => works[i].identityVerified && w.response.workType === 'video').map((w,i) => {
    const checked = compareDouyinWorkMetrics(w), response = w.response;
    return Object.fromEntries(['platform', 'creatorId', 'workId', 'sourceUrl', 'publishedAt', 'observedAt', 'providerDataAt', 'freshness', 'workType']
      .map(k => [k,response[k]]).concat([['metrics', { plays: { value: null, status: 'not_provided' },
        ...Object.fromEntries(metrics.map(k => [k, { value: checked.metrics[k].verifiedValue,
          status: checked.metrics[k].verifiedValue === null ? 'not_provided' : 'available' }])) }]]));
  });
  report.authors.push({ creatorId: author.creatorId, name: author.name, profileUrl: author.profileUrl, works,
    beforeCoverage, coverage, coverageSupplementUsed: Boolean(replacement), checkedWorks: works.length,
    exactMetricMatches: works.reduce((n,w) => n+metrics.filter(k => w.metrics[k].state === 'exact_match').length,0),
    metricStates: Object.fromEntries([...new Set(works.flatMap(w => metrics.map(k => w.metrics[k].state)))].map(state =>
      [state, works.reduce((n,w) => n+metrics.filter(k => w.metrics[k].state === state).length,0)])),
    verifiedVisibleStatistics: summarizeWorks(rows, { platform: 'douyin', creatorId: author.creatorId, asOf: audit.finishedAt }),
    recommendationState: 'not_promoted_profile_title_and_commercial_checks_remain', growthTrend: 'not_proven' });
}
report.checkedWorks = report.authors.reduce((n,a) => n+a.checkedWorks,0);
report.exactMetricMatches = report.authors.reduce((n,a) => n+a.exactMetricMatches,0);
report.metricSlots = report.checkedWorks*4;
const esc = value => String(value ?? '未知').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const mean = m => m?.mean ? `${m.mean.numerator}/${m.mean.denominator}` : '未知';
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>抖音逐作品核对与分页覆盖</title>
<style>body{font:16px/1.65 system-ui;max-width:1250px;margin:32px auto;padding:0 20px;color:#243244}article{border:1px solid #cbd5e1;border-radius:10px;padding:20px;margin:24px 0}.notice{background:#fff3d1;padding:16px}table{border-collapse:collapse;width:100%;margin:16px 0}td,th{border:1px solid #cbd5e1;padding:8px;text-align:left;overflow-wrap:anywhere}.scroll{overflow:auto}a{color:#1559a0}small{display:block;overflow-wrap:anywhere}pre{white-space:pre-wrap}@media(max-width:600px){article{padding:10px}h1{font-size:26px}table{min-width:850px}}</style>
<h1>抖音逐作品核对与分页覆盖</h1><p class="notice">真实浏览器实测，只读结果。未使用TikHub、未付费、未写业务名单、未替换原演示。页面不显示数值时保持未知，不能用响应中的0冒充页面已核实的0。播放量仍未知，日增长趋势未证明，不自动升级推荐或确认名单。</p>
<p>核对 ${report.authors.length} 位作者、${report.checkedWorks} 条作品、${report.metricSlots} 个互动指标；其中 ${report.exactMetricMatches} 项页面精确数值与同次响应一致。其他项逐项保留原因。</p>
${report.authors.map(a => `<article><h2>${esc(a.name)}</h2><a href="${esc(a.profileUrl)}" target="_blank" rel="noreferrer">作者公开主页</a>
<p>逐作品指标：${a.exactMetricMatches}/${a.checkedWorks*4} 项精确一致。${Object.entries(a.metricStates).map(([k,v])=>`${esc(stateLabels[k]??k)} ${v}`).join('；')}。</p>
<h3>近期窗口覆盖</h3><p>上轮：未证明。此次：${a.coverage.windowCoverageProven ? '观察到公开主页近90天窗口覆盖' : '仍需核查'}。${a.coverage.sampleMeetsTarget ? '视频样本达到10条门槛。' : '视频样本不足10条，保留样本量缺口。'}</p>
<p>连续连接 ${a.coverage.linkedPages} 页；公开列表${a.coverage.reachedPublicListEnd?'已到末尾':'未到末尾'}；${a.coverage.crossedWindow?'已翻过90天截止时间':'未翻过90天截止时间'}。取得 ${a.coverage.uniqueWorks} 条不同作品，近90天 ${a.coverage.recentWorks} 条，其中视频 ${a.coverage.recentVideos} 条。置顶 ${a.coverage.pinnedWorks.length} 条；其他/未解释类型 ${a.coverage.nonVideoTypeCount} 条（代码 ${a.coverage.unknownOrOtherTypes.map(esc).join(', ')||'无'}）。</p>
<p>剩余覆盖问题：${a.coverage.gaps.map(g=>esc(gapLabels[g]??g)).join('；')||'未发现此有限观察范围内的覆盖阻断'}。范围仅为观察时的公开主页，不包含私密、删除、不可见作品，也不代表平台全部历史。${a.coverageSupplementUsed?'本轮使用单独补查记录，原记录保留。':''}</p>
${a.coverage.missingKnownRecentWorks.length ? `<p>缺席的已知作品：${a.coverage.missingKnownRecentWorks.map(id=>`<a href="https://www.douyin.com/video/${esc(id)}" target="_blank" rel="noreferrer">${esc(id)}</a>`).join('；')}。列表结束标志不能单独消除该缺口。</p>` : ''}
<details><summary>游标链证据</summary><pre>${esc(JSON.stringify(a.coverage.cursorChain,null,2))}</pre></details>
<h3>仅使用页面精确核实值的统计</h3><p>下表仅基于已逐条核实且识别为视频的样本；按钮不显示数字的值不参与均值。不能代表账号全量表现。</p>
<div class="scroll"><table><tr><th>指标</th><th>有效/缺失</th><th>均值（精确分数）</th></tr>${metrics.map(k=>`<tr><td>${labels[k]}</td><td>${a.verifiedVisibleStatistics.metrics[k].validCount}/${a.verifiedVisibleStatistics.metrics[k].missingCount}</td><td>${esc(mean(a.verifiedVisibleStatistics.metrics[k]))}</td></tr>`).join('')}</table></div>
<h3>逐条核对</h3><div class="scroll"><table><tr><th>作品</th>${metrics.map(k=>`<th>${labels[k]}：页面 / 同次响应</th>`).join('')}</tr>${a.works.map(w=>`<tr><td><a href="${esc(w.sourceUrl)}" target="_blank" rel="noreferrer">${esc(w.title??w.workId)}</a><small>${esc(w.workId)} · ${esc(w.observedAt)}</small></td>${metrics.map(k=>`<td>${esc(w.metrics[k].visibleText)} / ${esc(w.metrics[k].responseValue)}<small>${esc(stateLabels[w.metrics[k].state]??w.metrics[k].state)}</small></td>`).join('')}</tr>`).join('')}</table></div></article>`).join('')}
<p>覆盖与指标核对是两项独立证据。主页简介、标题完整性、主题匹配和商业适配仍需各自验证；本报告不替代推荐审核、名单确认或发送授权。</p></html>`;
await fs.mkdir(out); await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)); await fs.writeFile(path.join(out,'preview.html'),html);
console.log(JSON.stringify({ checkedWorks: report.checkedWorks, metricSlots: report.metricSlots, exactMetricMatches: report.exactMetricMatches,
  authors: report.authors.map(a=>({name:a.name,coverage:a.coverage.state,gaps:a.coverage.gaps,metricStates:a.metricStates})) }));
