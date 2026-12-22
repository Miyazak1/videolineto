import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildDouyinCaptureReport } from '../src/discovery/douyin-capture-report.mjs';
import { hash } from '../src/discovery/candidates.mjs';

const escape = value => String(value ?? '未知').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const state = value => ({ needs_review: '需要复核', recommendable: '规则层可推荐', needs_evidence: '需要补证',
  potentially_relevant: '潜在相关', unclassified: '尚未分类' })[value] ?? value;
const fraction = value => value === null ? '未知' : `${value.numerator}/${value.denominator}`;
const gapLabel = value => ({ profile_completeness_unknown_or_truncated: '主页资料完整性待核查',
  titles_incomplete_or_unknown: '标题完整性待核查', recent_chronological_coverage_unverified: '近期连续作品覆盖未证明',
  recent_complete_sample_below_minimum: '已确认完整的近期样本不足', independent_topic_support_below_minimum: '独立主题证据不足',
  topic_dimensions_not_supported_together: '主题条件尚未同时满足', publication_old_or_unknown: '存在较旧或日期未知作品',
  observations_stale: '存在过期观察', identity_or_text_conflict: '身份或文本存在冲突', excluded_terms_need_review: '排除词需复核' })[value] ?? value;
export function renderDouyinCaptureReport(report) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>抖音自动补证 · 独立只读报告</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font:16px/1.6 system-ui;margin:32px auto;max-width:1200px;padding:0 20px;color:#243244}article{border:1px solid #ccd4dd;border-radius:10px;padding:20px;margin:24px 0}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #ccd4dd;padding:8px;text-align:left}small{display:block;overflow-wrap:anywhere;color:#546274}a{color:#135c9f}.notice{background:#fff4d6;padding:16px}td{overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:600px){article{padding:12px}table{display:block;overflow-x:auto}h1{font-size:26px}small{font-size:12px}}</style>
<h1>抖音自动补证 · 独立只读报告</h1>
<p class="notice">${report.sourceKind === 'synthetic' ? '合成测试，不是平台实测。' : '浏览器实测记录，尚未通过平台验收。'} 不写回业务名单、不确认名单、不联系作者。响应中的计数尚需与页面标签核对；播放量未知。近期连续覆盖、标题完整性及资料完整性未证明，不能据此自动推荐。</p>
<p>报告时间：${escape(report.asOf)} · 作者 ${report.authors.length} · 接收作品 ${report.acceptedWorkCount} · 拒收记录 ${report.rejected.length}</p>
${report.authors.map(a => `<article><h2>${escape(a.name)} <small>${escape(a.creatorId)}</small></h2>
<p><a href="${escape(a.profileUrl)}" target="_blank" rel="noreferrer">公开作者主页</a></p>
<p>补证前：${escape(state(a.before.state))}（${a.before.works} 条作品证据） → 补证后：${escape(state(a.after.state))}（${a.after.works} 条作品证据）</p>
<p>剩余缺口：${a.gaps.map(g => escape(gapLabel(g))).join('；')}</p>
<p>统计窗口：${a.statistics.windowDays} 天；已识别视频样本 ${a.statistics.sampleCount} 条。下表为采样计数的描述统计，不代表账号全量表现；均值和中位数用精确分数表示。</p>
<table><tr><th>指标</th><th>有效 / 缺失</th><th>均值</th><th>中位数</th></tr>${Object.entries(a.statistics.metrics).map(([key, value]) => `<tr><td>${escape(({ plays: '播放', likes: '点赞', comments: '评论', favorites: '收藏', shares: '分享' })[key] ?? key)}</td><td>${value.validCount} / ${value.missingCount}</td><td>${escape(fraction(value.mean))}</td><td>${escape(fraction(value.median))}</td></tr>`).join('')}</table>
<p>趋势：本轮单次采集不能证明日增长趋势；采样连续性和数据时间未经核验，也不能代表账号整体趋势。</p>
<table><tr><th>作品 / 原始来源</th><th>发布时间（UTC）</th><th>点赞 / 评论 / 收藏 / 分享</th><th>观察时间（UTC）</th></tr>${a.works.map(w => `<tr><td><a href="${escape(w.sourceUrl)}" target="_blank" rel="noreferrer">${escape(w.title ?? w.workId)}</a></td><td>${escape(w.publishedAt)}</td><td>${['likes', 'comments', 'favorites', 'shares'].map(k => escape(w.metrics[k].value)).join(' / ')}</td><td>${escape(w.observedAt)}</td></tr>`).join('')}</table></article>`).join('')}
<h2>拒收与核查</h2><pre>${escape(JSON.stringify(report.rejected, null, 2))}</pre>
<p>本轮仅验证已知作品入口的补证能力，不等于通过批量搜索验收。真实计费调用 ${report.paidCalls} 次，业务写入 ${report.businessWrites} 次。</p></html>`;
}

async function main() {
  const args = process.argv.slice(2), allowed = ['--input', '--rule', '--out-dir'];
  if (args.length !== 6 || args.some((arg, i) => i % 2 === 0 && !allowed.includes(arg))) throw new Error('required: --input <capture.json> --rule <rule.json> --out-dir <new absolute directory>');
  const flags = Object.fromEntries(Array.from({ length: 3 }, (_, i) => [args[i * 2], args[i * 2 + 1]]));
  if (Object.keys(flags).length !== 3 || !path.isAbsolute(flags['--out-dir'])) throw new Error('unique flags and absolute out-dir required');
  const capture = JSON.parse(await fs.readFile(flags['--input'], 'utf8'));
  const rule = JSON.parse(await fs.readFile(flags['--rule'], 'utf8'));
  const report = buildDouyinCaptureReport(capture, { rule, scope: { projectId: 'isolated_douyin_pilot',
    runId: `capture_${hash(capture).slice(0, 20)}`, queryId: 'known_public_seeds' } });
  await fs.mkdir(flags['--out-dir']);
  await fs.writeFile(path.join(flags['--out-dir'], 'preflight.json'), JSON.stringify(report, null, 2));
  await fs.writeFile(path.join(flags['--out-dir'], 'preview.html'), renderDouyinCaptureReport(report));
  console.log(JSON.stringify({ authors: report.authors.length, works: report.acceptedWorkCount, rejected: report.rejected.length,
    businessWrites: 0, platformAcceptance: report.platformAcceptance, outDir: flags['--out-dir'] }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
