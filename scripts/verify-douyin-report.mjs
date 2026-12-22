import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw new Error('absolute report directory required');
const report = JSON.parse(await fs.readFile(path.join(out, 'preflight.json'), 'utf8'));
const { chromium } = createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
const checks = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = []; page.on('pageerror', e => errors.push(e.name));
  await page.goto(pathToFileURL(path.join(out, 'preview.html')).href);
  assert.equal(await page.locator('article').count(), report.authors.length); checks.push('all_authors_rendered');
  assert.equal(await page.locator('button,input,form').count(), 0); checks.push('no_mutation_controls');
  assert.equal(await page.locator('a[href*="/video/"]').count(), report.acceptedWorkCount); checks.push('work_sources_present');
  assert.ok((await page.locator('body').innerText()).includes('不写回业务名单')); checks.push('readonly_boundary_visible');
  assert.ok(report.authors.every(a => a.statistics.metrics.plays.mean === null)); checks.push('unknown_plays_preserved');
  assert.ok(report.authors.every(a => a.after.state !== 'recommendable')); checks.push('unverified_coverage_not_recommended');
  assert.deepEqual(errors, []); checks.push('no_page_errors');
  await page.screenshot({ path: path.join(out, 'preview-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(out, 'preview-mobile.png') });
} finally { await browser.close(); }
await fs.writeFile(path.join(out, 'browser-verification.json'), JSON.stringify({ checks, passed: checks.length, sourceKind: report.sourceKind }, null, 2));
console.log(JSON.stringify({ passed: checks.length, checks }));
