import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { projectDouyinWork, classifyDouyinAccess } from '../src/discovery/douyin-browser-evidence.mjs';
import { assessDouyinCoverage } from '../src/discovery/douyin-work-audit.mjs';
const [input, out, mode, creatorFilter] = process.argv.slice(2);
if (mode !== undefined && mode !== '--coverage-only') throw new Error('unsupported mode');
if (!input || !out || !path.isAbsolute(out)) throw new Error('capture input and new absolute output required');
const baseline = JSON.parse(await fs.readFile(input, 'utf8'));
if (baseline.version !== 'douyin-browser-capture.2' || baseline.samples.length !== 4) throw new Error('four-author pilot required');
await fs.mkdir(out);
const report = { version: 'douyin-work-audit.1', sourceKind: 'live_browser', startedAt: new Date().toISOString(), authors: [],
  limits: { authors: 4, workPages: 40, profileScrollsPerAuthor: 8, responseReadMs: 6000 }, businessWrites: 0, paidCalls: 0 };
const save = () => fs.writeFile(path.join(out, 'audit.json'), JSON.stringify(report, null, 2));
const { chromium } = createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context = await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',
  { channel: 'msedge', headless: false, chromiumSandbox: true, viewport: { width: 1440, height: 1000 } });
const page = context.pages()[0]; page.setDefaultTimeout(5000);
let stage = null; const pending = new Set();
const receive = async res => {
  const target = stage; if (!target) return;
  try {
    const url = new URL(res.url());
    if (url.hostname !== 'www.douyin.com' || !res.headers()['content-type']?.includes('json') ||
      !/\/aweme\/(post|detail)\/$/.test(url.pathname)) return;
    let timer;
    const raw = await Promise.race([res.text(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('read_timeout')), 6000); })])
      .finally(() => clearTimeout(timer));
    if (stage !== target || raw.length > 2000000) return;
    const data = JSON.parse(raw), observedAt = new Date().toISOString();
    if (target.kind === 'profile' && url.pathname.endsWith('/post/')) {
      const owner = url.searchParams.get('sec_user_id');
      if (owner !== target.author.creatorId) { target.author.issues.push('post_request_owner_missing_or_different'); return; }
      const items = [];
      for (const value of (data.aweme_list ?? []).slice(0, 50)) {
        try {
          const work = projectDouyinWork(value, { observedAt, sourcePath: url.pathname });
          if (!work || work.creatorId !== target.author.creatorId) { target.author.issues.push('foreign_or_invalid_post'); continue; }
          items.push({ ...work, rawWorkType: Number.isSafeInteger(value.aweme_type) ? value.aweme_type : null,
            pinFields: Object.fromEntries(Object.entries(value).filter(([k,v]) => /^(is_top|is_pinned|is_pin|item_top)$/.test(k) && ['boolean','number'].includes(typeof v))) });
        } catch { target.author.issues.push('invalid_post_projection'); }
      }
      const cursor = value => /^(0|[1-9][0-9]{0,24})$/.test(String(value)) ? String(value) : null;
      target.author.pages.push({ observedAt, path: url.pathname, requestCursor: cursor(url.searchParams.get('max_cursor')),
        nextCursor: cursor(data.max_cursor), hasMore: data.has_more === 1 || data.has_more === true ? true : data.has_more === 0 || data.has_more === false ? false : null,
        statusCode: Number.isSafeInteger(data.status_code) ? data.status_code : null, items });
    }
    if (target.kind === 'work' && data.aweme_detail?.aweme_id === target.row.workId) {
      target.row.response = projectDouyinWork(data.aweme_detail, { observedAt, sourcePath: url.pathname });
    }
  } catch { target.errors.push('response_unreadable_or_timeout'); }
};
const listener = res => { const task = receive(res); pending.add(task); task.finally(() => pending.delete(task)); };
page.on('response', listener);
const drain = () => Promise.allSettled([...pending]);
const access = async () => classifyDouyinAccess(await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''));
const open = async url => { try { await page.goto(url, { waitUntil: 'commit', timeout: 18000 }); return true; } catch { return false; } };
try {
  for (const sample of baseline.samples.filter(s => !creatorFilter || s.creatorId === creatorFilter)) {
    if (sample.profileUrl !== `https://www.douyin.com/user/${sample.creatorId}` || sample.works.length !== 10) throw new Error('invalid pilot scope');
    const author = { creatorId: sample.creatorId, name: sample.observedName, profileUrl: sample.profileUrl,
      pages: [], domSnapshots: [], works: [], issues: [], startedAt: new Date().toISOString() };
    report.authors.push(author); await save();
    stage = { kind: 'profile', author, errors: author.issues };
    await open(author.profileUrl);
    await page.getByText(author.name, { exact: true }).first().waitFor({ timeout: 10000 }).catch(() => {});
    await drain(); author.access = await access();
    if (author.access !== 'no_explicit_access_prompt') { report.stopReason = author.access; break; }
    for (let scroll = 0; scroll <= 8; scroll++) {
      const cards = await page.locator('a[href*="/video/"],a[href*="/note/"]').evaluateAll(es => es.map(e => {
        const url = new URL(e.href); const item = e.closest('li') ?? e.parentElement;
        return { url: url.origin + url.pathname, pinnedLabelVisible: /置顶/.test(item?.innerText ?? ''),
          title: (e.getAttribute('title') ?? e.querySelector('img')?.getAttribute('alt') ?? e.innerText ?? '').slice(0, 500) };
      }).filter(x => /^https:\/\/www\.douyin\.com\/(video|note)\/\d{10,30}$/.test(x.url)).slice(0, 100));
      author.domSnapshots.push({ scroll, observedAt: new Date().toISOString(), cards }); await save();
      const boundedCoverage = assessDouyinCoverage(author, { asOf: new Date().toISOString() });
      if (boundedCoverage.windowCoverageProven && boundedCoverage.sampleMeetsTarget) break;
      if (author.pages.at(-1)?.hasMore === false || scroll === 8) break;
      const visibleCard = await page.locator('a[href*="/video/"],a[href*="/note/"]').evaluateAll(es => es.map(e => e.getBoundingClientRect())
        .filter(b => b.x > 200 && b.y >= 0 && b.y + b.height < innerHeight && b.width > 30 && b.height > 30)
        .map(b => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 }))[0] ?? null);
      if (visibleCard) await page.mouse.move(visibleCard.x, visibleCard.y);
      else (author.scrollWarnings ??= []).push({ scroll, reason: 'no_visible_card_scroll_target' });
      await page.mouse.wheel(0, 2200); await page.waitForTimeout(1600); await drain();
      author.access = await access(); if (author.access !== 'no_explicit_access_prompt') break;
    }
    stage = null; await drain(); await save();
    console.log(JSON.stringify({ stage: 'profile_finished', name: author.name, pages: author.pages.length,
      items: author.pages.reduce((n,p) => n+p.items.length,0) }));
    if (author.access !== 'no_explicit_access_prompt') { report.stopReason = author.access; break; }
    if (mode === '--coverage-only') { author.finishedAt = new Date().toISOString(); author.worksOmitted = 'coverage_only_followup'; await save(); continue; }
    for (const old of sample.works) {
      if (old.sourceUrl !== `https://www.douyin.com/video/${old.workId}` || old.creatorId !== author.creatorId) throw new Error('work scope mismatch');
      const row = { workId: old.workId, creatorId: author.creatorId, sourceUrl: old.sourceUrl,
        baseline: old, response: null, visible: {}, issues: [], startedAt: new Date().toISOString() };
      author.works.push(row); stage = { kind: 'work', row, errors: row.issues }; await save();
      row.navigationReached = await open(old.sourceUrl);
      await page.locator('h1').first().waitFor({ timeout: 10000 }).catch(() => {});
      await drain(); row.access = await access();
      if (row.access !== 'no_explicit_access_prompt') { report.stopReason = row.access; break; }
      const finalUrl = new URL(page.url());
      row.finalUrlMatches = finalUrl.hostname === 'www.douyin.com' && new RegExp(`^/(video|note)/${row.workId}/?$`).test(finalUrl.pathname);
      row.visibleTitle = await page.locator('h1').first().evaluate(e => {
        const clone = e.cloneNode(true);
        for (const img of clone.querySelectorAll('img')) img.replaceWith(document.createTextNode(img.getAttribute('alt') ?? ''));
        return clone.textContent?.trim() ?? null;
      }).catch(() => null);
      for (const [metric, key] of Object.entries({ likes: 'video-player-digg', comments: 'feed-comment-icon', favorites: 'video-player-collect', shares: 'video-player-share' })) {
        const values = await page.locator(`[data-e2e="${key}"]`).allInnerTexts();
        row.visible[metric] = values.length === 1 ? values[0].trim().slice(0, 80) : null;
      }
      row.finishedAt = new Date().toISOString(); stage = null; await drain(); await save();
      console.log(JSON.stringify({ stage: 'work_finished', name: author.name, checked: author.works.length, workId: row.workId }));
      await page.waitForTimeout(500);
    }
    author.finishedAt = new Date().toISOString(); await save();
    if (report.stopReason) break;
  }
} finally {
  stage = null; page.off('response', listener); await drain(); report.finishedAt = new Date().toISOString(); await save();
  await context.close();
}
console.log(JSON.stringify({ finished: true, authors: report.authors.length, workPages: report.authors.reduce((n,a) => n+a.works.length,0), stopReason: report.stopReason ?? null }));
