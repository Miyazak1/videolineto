import fs from 'node:fs/promises';
import path from 'node:path';
import { projectDouyinWork, classifyDouyinAccess, selectDouyinAuthorWorks } from '../../src/discovery/douyin-browser-evidence.mjs';

const seeds = [ ['几斤石榴籽', '7686413760802856950'], ['陈星讲留学-唯寻版', '7702036826336283913'],
  ['武汉新东方留学', '7709089965942131987'], ['仰能留学', '7714802970826689855'] ];

// Only called after the user returns control. Reuses the task-owned context;
// never exports cookies, storage state, request headers, signatures or raw JSON.
export async function captureDouyinSession(context, { outDir, seedIds = null }) {
  if (!path.isAbsolute(outDir)) throw new TypeError('absolute output required');
  await fs.mkdir(outDir); // Fail rather than overwrite an earlier run.
  const report = { version: 'douyin-browser-capture.2', sourceKind: 'live_browser',
    startedAt: new Date().toISOString(), samples: [], paidCalls: 0, loginUsed: 'user_managed_not_independently_verified',
    navigationLimit: 8, navigations: 0, platformAcceptance: 'not_verified', writesBusinessData: false };
  const save = () => fs.writeFile(path.join(outDir, 'capture.json'), JSON.stringify(report, null, 2));
  const page = context.pages()[0];
  if (!page) throw new Error('task browser page missing');
  await save();
  try {
    for (const [label, seedId] of seeds.filter(([, id]) => seedIds === null || seedIds.includes(id))) {
      const sample = { label, seedWorkId: seedId, seedUrl: `https://www.douyin.com/video/${seedId}`,
        creatorId: null, profileUrl: null, works: [], issues: [], responses: [], status: 'starting' };
      report.samples.push(sample); await save();
      const found = new Map(), pending = new Set(); let active = true;
      const receive = async response => {
        try {
          const url = new URL(response.url());
          if (!(url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com')) ||
              !/(aweme|post|detail)/.test(url.pathname) || !response.headers()['content-type']?.includes('json')) return;
          let timer;
          const raw = await Promise.race([response.text(), new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('response_read_timeout')), 6000);
          })]).finally(() => clearTimeout(timer));
          if (!active || raw.length > 2000000) return;
          const data = JSON.parse(raw);
          for (const value of [data.aweme_detail, ...(Array.isArray(data.aweme_list) ? data.aweme_list.slice(0, 30) : [])]) {
            try {
              const work = projectDouyinWork(value, { observedAt: new Date().toISOString(), sourcePath: url.pathname });
              if (work) found.set(work.workId, work);
            } catch { sample.issues.push('response_work_validation_failed'); }
          }
          if (sample.responses.length < 100) sample.responses.push({ path: url.pathname, status: response.status(),
            detail: Boolean(data.aweme_detail), listCount: Array.isArray(data.aweme_list) ? data.aweme_list.length : null });
        } catch { /* Unreadable or non-JSON responses provide no evidence. */ }
      };
      const listener = response => { const task = receive(response); pending.add(task); task.finally(() => pending.delete(task)); };
      const drain = () => Promise.allSettled([...pending]);
      const open = async url => {
        if (++report.navigations > report.navigationLimit) throw new Error('navigation budget exhausted');
        try { return (await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }))?.status() ?? null; }
        catch (e) { sample.issues.push(`navigation_${e.name}`); return null; }
      };
      const access = async () => classifyDouyinAccess(await page.locator('body').innerText({ timeout: 3000 }).catch(() => ''));
      const updateWorks = () => {
        if (!sample.creatorId) return;
        const selection = selectDouyinAuthorWorks([...found.values()], sample.creatorId);
        sample.works = selection.works; sample.quarantinedOtherAuthorWorks = selection.quarantined;
        sample.coverage = { selection: selection.selection, contiguous: false, completenessProven: false,
          targetRecentWorks: 10, method: 'profile_navigation_max_two_scrolls' };
      };
      page.on('response', listener);
      try {
        sample.seedHttpStatus = await open(sample.seedUrl);
        await page.getByText(label, { exact: true }).first().waitFor({ timeout: 12000 }).catch(() => {});
        await drain();
        const seed = found.get(seedId);
        // No guessed author link from comments or recommendations. Exact target
        // work response must supply the stable author identity for this pilot.
        if (seed) {
          sample.seedEvidence = seed;
          sample.creatorId = seed.creatorId; sample.profileUrl = seed.profileUrl;
          sample.observedName = seed.name; sample.identityBasis = 'exact_seed_work_response';
        }
        updateWorks(); sample.seedAccess = await access();
        if (sample.seedAccess === 'security_verification_required') {
          sample.status = 'security_verification_required'; report.stopReason = 'security_verification_no_bypass'; break;
        }
        if (sample.seedAccess === 'login_prompt') {
          sample.status = 'login_required'; report.stopReason = 'login_not_established_or_expired'; break;
        }
        if (!sample.creatorId) { sample.status = 'identity_unresolved'; sample.issues.push('target_work_identity_unavailable'); continue; }
        sample.profileHttpStatus = await open(sample.profileUrl);
        if (sample.observedName) await page.getByText(sample.observedName, { exact: true }).first().waitFor({ timeout: 12000 }).catch(() => {});
        await drain();
        for (let scroll = 0; scroll < 2; scroll++) {
          const state = await access();
          if (state !== 'no_explicit_access_prompt') break;
          await page.mouse.wheel(0, 1400); await page.waitForTimeout(1200); await drain();
          if ([...found.values()].filter(w => w.creatorId === sample.creatorId).length >= 10) break;
        }
        sample.profileAccess = await access(); updateWorks();
        sample.status = sample.profileAccess === 'security_verification_required' ? 'security_verification_required' :
          sample.profileAccess === 'login_prompt' ? 'login_required' : sample.works.length ? 'partial_capture' : 'works_unavailable';
        if (sample.profileAccess !== 'no_explicit_access_prompt') { report.stopReason = sample.status; break; }
      } catch (e) { sample.status = 'capture_error'; sample.error = e.name; }
      finally { page.off('response', listener); await drain(); active = false; updateWorks(); sample.finishedAt = new Date().toISOString(); await save(); }
    }
  } finally {
    report.finishedAt = new Date().toISOString();
    report.authorsWithObservedWorks = report.samples.filter(s => s.creatorId && s.works.length).length;
    // Captured response counters still need comparison against visible page
    // semantics and readonly preflight. Capture alone never marks acceptance.
    await save();
  }
  return report;
}
