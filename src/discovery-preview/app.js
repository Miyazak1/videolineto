const $ = id => document.getElementById(id);
const platformNames = { douyin: '抖音', xiaohongshu: '小红书', bilibili: 'B站' };
const queryNames = { undergraduate: '英国本科 · 合成需求', storage: '桌面收纳 · 合成需求', fitness: '居家健身 · 合成需求' };
const matchNames = { matched_profile: '资料匹配', matched_titles: '标题补充匹配', insufficient_evidence: '证据不足', excluded_by_rule: '规则排除' };
const statusNames = { not_provided: '未提供', fetch_failed: '采集失败', unsupported: '不提供' };
let data, current, activeKey, selected = new Set();
const node = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const number = v => v === null || v === undefined ? '—' : BigInt(v).toLocaleString('zh-CN');
function decimal(r, digits = 1) {
  if (!r) return '—';
  const n = BigInt(r.numerator), d = BigInt(r.denominator), scale = 10n ** BigInt(digits), sign = n < 0n ? '-' : '';
  const absolute = n < 0n ? -n : n, scaled = (absolute * scale * 2n + d) / (2n * d);
  return `${sign}${(scaled / scale).toLocaleString('zh-CN')}${digits ? '.' + String(scaled % scale).padStart(digits, '0') : ''}`;
}
const percent = r => r ? `${decimal({ numerator: String(BigInt(r.numerator) * 100n), denominator: r.denominator }, 2)}%` : '—';
const metric = m => m?.status === 'available' ? number(m.value) : statusNames[m?.status] ?? '未采集';
const time = s => s ? s.slice(0, 10) : '未知';
const notice = text => { $('status').textContent = text; };
const isMatched = c => ['matched_profile', 'matched_titles'].includes(c.match.state);
function matchTag(c) { return node('span', matchNames[c.match.state], `match-tag ${isMatched(c) ? '' : c.match.state === 'excluded_by_rule' ? 'excluded' : 'uncertain'}`); }
function rationalCompare(a, b) {
  if (!a) return b ? 1 : 0; if (!b) return -1;
  const delta = BigInt(b.numerator) * BigInt(a.denominator) - BigInt(a.numerator) * BigInt(b.denominator);
  return delta < 0n ? -1 : delta > 0n ? 1 : 0;
}
function visibleCandidates() {
  const term = $('search').value.trim().toLocaleLowerCase();
  return current.candidates.filter(c => ($('platform').value === 'all' || c.platform === $('platform').value) &&
    ($('match').value === 'all' || ($('match').value === 'matched' ? isMatched(c) : c.match.state === $('match').value)) &&
    (!term || [c.profile.name, c.profile.bio, c.creatorId].filter(Boolean).join(' ').toLocaleLowerCase().includes(term)))
    .sort((a, b) => ($('sort').value === 'match' ? b.match.score - a.match.score : rationalCompare(a.summary.metrics[$('sort').value].median, b.summary.metrics[$('sort').value].median)) ||
      ['douyin', 'xiaohongshu', 'bilibili'].indexOf(a.platform) - ['douyin', 'xiaohongshu', 'bilibili'].indexOf(b.platform) || a.key.localeCompare(b.key));
}
function updateCompare() { $('compare').textContent = `对比（${selected.size}/3）`; $('compare').disabled = selected.size < 2; }
function renderList() {
  const candidates = visibleCandidates(); $('rows').replaceChildren();
  $('empty').hidden = candidates.length > 0;
  $('list-subtitle').textContent = `当前显示 ${candidates.length} 位 / 资料池 ${current.candidates.length} 位 · 截至 ${time(current.asOf)}`;
  if (!candidates.some(c => c.key === activeKey)) activeKey = candidates[0]?.key;
  for (const c of candidates) {
    const tr = node('tr'); tr.dataset.key = c.key; if (c.key === activeKey) tr.className = 'selected';
    const checkCell = node('td'), check = node('input'); check.type = 'checkbox'; check.setAttribute('aria-label', `对比 ${c.creatorId}`); check.checked = selected.has(c.key);
    check.addEventListener('change', () => {
      if (check.checked) {
        if (selected.size >= 3 || [...selected].some(key => current.candidates.find(c => c.key === key).platform !== c.platform)) {
          check.checked = false; notice('最多选择 3 位同一平台的候选；请先取消其他选择。'); return;
        } selected.add(c.key);
      } else selected.delete(c.key);
      updateCompare();
    }); checkCell.append(check); tr.append(checkCell);
    const nameCell = node('td'), name = node('button', c.profile.name || '资料存在冲突', 'name-button');
    name.setAttribute('aria-label', `查看 ${c.creatorId}`); name.addEventListener('click', () => { activeKey = c.key; renderList(); });
    nameCell.append(name, node('div', `${platformNames[c.platform]} · ${c.creatorId}`, 'creator-meta'));
    tr.append(nameCell); const matchCell = node('td'); matchCell.append(matchTag(c)); tr.append(matchCell);
    tr.append(node('td', c.platform === 'xiaohongshu' ? '不提供' : decimal(c.summary.metrics.plays.median)),
      node('td', decimal(c.summary.metrics.likes.median)), node('td', c.dataState === 'not_collected' ? '未采集' : `${c.summary.sampleCount} 条`));
    $('rows').append(tr);
  }
  $('detail-empty').hidden = !!activeKey; $('detail').hidden = !activeKey;
  if (activeKey) renderDetail(current.candidates.find(c => c.key === activeKey)); else $('detail').replaceChildren();
  updateCompare();
}
function section(title) { const e = node('section', undefined, 'detail-section'); e.append(node('h3', title)); return e; }
function stat(label, value) { const e = node('div', undefined, 'stat'); e.append(node('small', label), node('strong', value)); return e; }
function miniChart(points, connected, label) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 360 112'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  if (!points.length) return node('p', '没有可绘制的有效数据。');
  const minTime = Math.min(...points.map(p => p.t)), maxTime = Math.max(...points.map(p => p.t));
  const values = points.map(p => BigInt(p.v)), min = values.reduce((a, b) => a < b ? a : b), max = values.reduce((a, b) => a > b ? a : b);
  const coords = points.map(p => ({ x: 18 + (maxTime === minTime ? 160 : ((p.t - minTime) / (maxTime - minTime)) * 324),
    y: 92 - (max === min ? 35 : Number((BigInt(p.v) - min) * 7000n / (max - min)) / 100), p }));
  const line = document.createElementNS(ns, 'line'); for (const [k, v] of Object.entries({ x1: 18, y1: 93, x2: 342, y2: 93, stroke: '#dde8e4' })) line.setAttribute(k, v); svg.append(line);
  if (connected && points.length > 1) { const path = document.createElementNS(ns, 'polyline'); path.setAttribute('points', coords.map(p => `${p.x},${p.y}`).join(' ')); path.setAttribute('fill', 'none'); path.setAttribute('stroke', '#2f8b78'); path.setAttribute('stroke-width', '2'); svg.append(path); }
  for (const p of coords) { const circle = document.createElementNS(ns, 'circle'); circle.setAttribute('cx', p.x); circle.setAttribute('cy', p.y); circle.setAttribute('r', 3.5); circle.setAttribute('fill', '#2f8b78');
    const title = document.createElementNS(ns, 'title'); title.textContent = `${p.p.date} · ${number(p.p.v)}`; circle.append(title); svg.append(circle); }
  const wrap = node('div'); wrap.append(svg); const caption = node('div', undefined, 'axis-caption'); caption.append(node('span', `${time(new Date(minTime).toISOString())} → ${time(new Date(maxTime).toISOString())}`), node('span', `${number(min)}—${number(max)}`)); wrap.append(caption); return wrap;
}
function renderDetail(c) {
  const root = $('detail'); root.replaceChildren(); root.dataset.candidateKey = c.key;
  const header = node('div', undefined, 'detail-header'); header.append(node('h2', c.profile.name || '资料存在冲突'), matchTag(c),
    node('p', `${platformNames[c.platform]} · ${c.creatorId}`), node('p', c.profile.bio || '简介未提供或存在冲突', 'detail-bio')); root.append(header);
  const matching = section('为什么匹配'); matching.append(node('p', c.match.state === 'matched_profile' ? '名称与简介命中全部需求维度，未继续分析标题。' : c.match.state === 'matched_titles' ? `资料不足，由 ${c.match.supportingWorkCount} 条独立作品标题补充支持。` : '当前证据不足以确认内容方向，保留待判断。'));
  matching.append(node('p', `资料命中：${c.match.profileMatches.map(m => m.matchedTerms.join(' / ')).join('；') || '无'}。这不是人员确认或受众画像。`));
  if (c.match.titleChecks.length) { const details = node('details'), summary = node('summary', `查看标题依据（${c.match.titleChecks.length} 条）`); details.append(summary);
    for (const w of c.match.titleChecks) details.append(node('p', `${w.title || '标题未知/冲突'} · ${w.matches.length ? w.matches.map(m => m.matchedTerms.join('/')).join('，') : '未形成支持'}`)); matching.append(details); }
  root.append(matching);
  const stats = section('作品表现');
  const grid = node('div', undefined, 'stats-grid'); grid.append(stat('播放中位数', c.platform === 'xiaohongshu' ? '不提供' : decimal(c.summary.metrics.plays.median)),
    stat('点赞中位数', decimal(c.summary.metrics.likes.median)), stat('平均播放', c.platform === 'xiaohongshu' ? '不提供' : decimal(c.summary.metrics.plays.mean)),
    stat('最高作品占总播放', percent(c.summary.metrics.plays.top1Share))); stats.append(grid);
  stats.append(node('p', `近 ${c.summary.windowDays} 天，最多 ${c.summary.maxWorks} 条；实际 ${c.summary.sampleCount} 条。播放有效 ${c.summary.metrics.plays.validCount} 条，点赞有效 ${c.summary.metrics.likes.validCount} 条。来源整体覆盖未知。`));
  stats.append(node('p', `加权点赞率 ${percent(c.summary.likeRates.weighted)}；逐作品点赞率均值 ${percent(c.summary.likeRates.meanPerWork)}。有效配对 ${c.summary.likeRates.pairedCount} 条。`));
  if (c.flags.length || c.dataState === 'not_collected') stats.append(node('div', c.dataState === 'not_collected' ? '尚未采集作品指标，不能按 0 解读。' : `资料提示：${c.flags.map(f => ({ cached_observations: '包含缓存观察，不能据此计算增长', profile_conflict: '资料冲突', work_owner_conflict: '作品归属冲突' })[f]).join('；')}`, 'callout'));
  root.append(stats);
  const works = section('逐作品明细');
  if (!c.summary.works.length) works.append(node('p', '没有可展示的作品采样。'));
  else { const scroll = node('div', undefined, 'table-scroll'), table = node('table'), head = node('thead'), hr = node('tr');
    for (const label of ['作品 / 发布', '播放', '点赞', '评论', '收藏', '分享']) hr.append(node('th', label)); head.append(hr); table.append(head);
    const body = node('tbody'); for (const w of c.summary.works) { const tr = node('tr'), title = node('td'); title.append(node('div', w.title || w.workId), node('div', time(w.publishedAt), 'creator-meta')); tr.append(title);
      for (const key of ['plays', 'likes', 'comments', 'favorites', 'shares']) tr.append(node('td', metric(w.metrics[key]))); body.append(tr); }
    table.append(body); scroll.append(table); works.append(scroll); }
  root.append(works);
  const trend = section('表现与增长');
  if (c.summary.works.length) {
    const controls = node('div', undefined, 'metric-choice'), ml = node('label', '指标'), ms = node('select'); ms.id = 'trend-metric'; ms.setAttribute('aria-label', '趋势指标');
    for (const [value, label] of [['plays', '播放'], ['likes', '点赞']]) { const opt = node('option', label); opt.value = value; opt.disabled = value === 'plays' && c.platform === 'xiaohongshu'; ms.append(opt); }
    ms.value = c.platform === 'xiaohongshu' ? 'likes' : 'plays'; ml.append(ms); controls.append(ml); trend.append(controls);
    const cross = node('div'), growth = node('div'); trend.append(cross);
    const workLabel = node('label', '观察作品'), workSelect = node('select'); workSelect.id = 'trend-work'; workSelect.setAttribute('aria-label', '观察作品');
    for (const w of c.summary.works) { const opt = node('option', w.title || w.workId); opt.value = w.workId; workSelect.append(opt); } workLabel.append(workSelect); const wc = node('div', undefined, 'metric-choice'); wc.append(workLabel); trend.append(wc, growth);
    const draw = () => {
      const m = ms.value; cross.replaceChildren(node('p', '不同作品表现 · 横轴为发布时间，纵轴为本次累计值；不是每日增长。'));
      const points = c.summary.works.filter(w => w.publishedAt && w.metrics[m].status === 'available').map(w => ({ t: Date.parse(w.publishedAt), date: time(w.publishedAt), v: w.metrics[m].value }));
      cross.append(miniChart(points, false, '不同作品累计表现散点图'));
      const work = c.summary.works.find(w => w.workId === workSelect.value), g = work.growth[m];
      growth.replaceChildren(node('p', '同一作品增长 · 仅连接真实观察点，中间没有补造每日数据。'));
      if (g.state !== 'interval_growth') growth.append(node('div', g.state === 'unsupported' ? '来源不提供该指标。' : '数据积累中：需要至少两个数据时间可靠且不同的有效观察点。缓存和未知新鲜度不用于增长。', 'callout'));
      else {
        growth.append(miniChart(g.points.map(p => ({ t: Date.parse(p.dataAt), date: time(p.dataAt), v: p.value })), true, '同一作品累计值观察图'));
        for (const interval of g.intervals) growth.append(node('p', `${time(interval.from)} → ${time(interval.to)}：增量 ${number(interval.delta)}，等效 ${decimal(interval.perDayEquivalent)} / 日${interval.correctionFlag ? '（负增量，需核查）' : ''}。`));
      }
      growth.append(node('p', `发布后第 7 天点赞：${work.agePoints[7].point ? number(work.agePoints[7].point.value) : '缺少当时观察，不能回填'}。`));
    }; ms.addEventListener('change', draw); workSelect.addEventListener('change', draw); draw();
  } else trend.append(node('p', '数据积累中：尚无作品采样。'));
  root.append(trend);
  const sources = section('可追溯证据'); const details = node('details'); details.append(node('summary', `展开 ${c.evidence.length} 条搜索证据`));
  for (const e of c.evidence) { const item = node('div', undefined, 'evidence-item'); item.append(node('div', `${e.source.kind === 'user_search' ? '账号搜索' : '作品搜索'} · ${e.source.keyword} · 页 ${e.source.pageToken ?? '未知'} · 位置 ${e.source.rank}`),
    node('div', `观察 ${time(e.observedAt)} · ${e.work?.title ?? '主页资料'}`), node('div', e.work?.url ?? e.creatorUrl, 'mono'));
    if (e.workAttribution === 'conflicting') item.append(node('div', '作品归属冲突，不作为匹配依据')); details.append(item); }
  sources.append(details, node('p', '以上为合成链接，仅展示来源结构，不打开平台页面。')); root.append(sources);
}
function changeFilters() {
  selected.clear(); activeKey = null;
  const crossPlatform = $('platform').value === 'all';
  for (const opt of $('sort').options) if (opt.value !== 'match') opt.disabled = crossPlatform;
  if (crossPlatform && $('sort').value !== 'match') $('sort').value = 'match';
  notice(crossPlatform ? '全部平台只按内容匹配排序；选择单个平台后可按播放或点赞排序。' : '统计排序仅针对当前平台，缺失指标排在最后。'); renderList();
}
function renderQuery() {
  current = data.queries.find(q => q.scope.queryId === $('query').value); selected.clear(); activeKey = null;
  $('candidate-count').textContent = current.candidates.length; $('matched-count').textContent = current.recommendedCount;
  $('stats-count').textContent = current.candidates.filter(c => c.dataState === 'sample_available').length; $('evidence-count').textContent = current.evidenceCount; changeFilters();
}
$('compare').addEventListener('click', () => {
  const candidates = current.candidates.filter(c => selected.has(c.key));
  const table = node('table', undefined, 'comparison-table'), body = node('tbody');
  const fields = [['博主', c => c.profile.name || c.creatorId], ['平台', c => platformNames[c.platform]], ['内容匹配', c => matchNames[c.match.state]],
    ['作品样本', c => String(c.summary.sampleCount)], ['播放中位数', c => c.platform === 'xiaohongshu' ? '不提供' : decimal(c.summary.metrics.plays.median)],
    ['点赞中位数', c => decimal(c.summary.metrics.likes.median)], ['最高作品占总播放', c => percent(c.summary.metrics.plays.top1Share)], ['加权点赞率', c => percent(c.summary.likeRates.weighted)]];
  for (const [label, value] of fields) { const tr = node('tr'); tr.append(node('th', label)); for (const c of candidates) tr.append(node('td', value(c))); body.append(tr); } table.append(body); $('comparison').replaceChildren(table); $('compare-dialog').showModal();
});
$('close-compare').addEventListener('click', () => $('compare-dialog').close());
for (const id of ['platform', 'match', 'sort']) $(id).addEventListener('change', changeFilters);
$('search').addEventListener('input', changeFilters); $('query').addEventListener('change', renderQuery);
$('reset').addEventListener('click', () => { $('platform').value = 'all'; $('match').value = 'all'; $('sort').value = 'match'; $('search').value = ''; changeFilters(); });
async function load() {
  $('app').hidden = true; $('error').hidden = true; notice('正在载入独立合成样本…');
  try {
    const response = await fetch('/data.json', { cache: 'no-store' }); if (!response.ok) throw new Error('data unavailable');
    data = await response.json(); if (data.version !== 'discovery-results.1' || data.sourceKind !== 'synthetic' || !data.queries?.length) throw new Error('invalid preview data');
    $('query').replaceChildren(); for (const q of data.queries) { const opt = node('option', queryNames[q.scope.queryId] ?? q.scope.queryId); opt.value = q.scope.queryId; $('query').append(opt); }
    $('app').hidden = false; renderQuery();
  } catch {
    notice(''); $('error').hidden = false; const retry = node('button', '重新载入'); retry.addEventListener('click', load);
    $('error').replaceChildren(node('p', '样本载入失败。旧结果已隐藏，没有重新提交任何平台请求。'), retry);
  }
}
load();
