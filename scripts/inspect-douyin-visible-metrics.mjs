import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
const [input, out] = process.argv.slice(2);
if (!input || !out || !path.isAbsolute(out)) throw new Error('capture input and new absolute out required');
const capture = JSON.parse(await fs.readFile(input, 'utf8'));
if (capture.version !== 'douyin-browser-capture.2' || capture.samples.length > 5) throw new Error('bounded capture required');
await fs.mkdir(out);
const { chromium } = createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context = await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',
  { channel: 'msedge', headless: false, chromiumSandbox: true, viewport: { width: 1440, height: 1000 } });
const results = [];
try {
  const page = context.pages()[0];
  for (const sample of capture.samples.filter(s => s.seedEvidence)) {
    if (!/^https:\/\/www\.douyin\.com\/video\/\d{10,30}$/.test(sample.seedUrl)) throw new Error('invalid seed URL');
    const row = { seedWorkId: sample.seedWorkId, creatorId: sample.creatorId, observedAt: new Date().toISOString(), elements: [] };
    results.push(row);
    try {
      await page.goto(sample.seedUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      await page.locator('h1').first().waitFor({ timeout: 12000 }).catch(() => {});
      const access = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
      if (/安全验证|拖动滑块|请完成验证|访问过于频繁/.test(access)) { row.status = 'security_verification_required'; break; }
      row.elements = await page.locator('[data-e2e]').evaluateAll(es => es.filter(e => /digg|like|comment|collect|share/.test(e.getAttribute('data-e2e')))
        .slice(0, 40).map(e => ({ key: e.getAttribute('data-e2e'), text: e.innerText?.slice(0, 100) ?? '',
          label: e.getAttribute('aria-label'), title: e.getAttribute('title') })));
      const h1 = page.locator('h1').first(), box = await h1.boundingBox();
      row.visibleTitle = await h1.innerText().catch(() => null);
      if (box) {
        const y = Math.max(0, box.y - 20), height = Math.min(230, 1000 - y);
        if (height > 0) await page.screenshot({ path: path.join(out, `${sample.seedWorkId}-metrics.png`),
          clip: { x: Math.max(0, box.x - 10), y, width: Math.min(1000, 1440 - Math.max(0, box.x - 10)), height } });
      }
      row.status = 'visible_elements_inspected_not_automatically_approved';
    } catch (e) { row.status = 'inspection_failed'; row.error = e.name; }
    await fs.writeFile(path.join(out, 'visible.json'), JSON.stringify({ sourceKind: 'live_browser', results, paidCalls: 0 }, null, 2));
  }
} finally {
  await fs.writeFile(path.join(out, 'visible.json'), JSON.stringify({ sourceKind: 'live_browser', results, paidCalls: 0 }, null, 2));
  await context.close();
}
console.log(JSON.stringify(results.map(r => ({ seedWorkId: r.seedWorkId, status: r.status, elements: r.elements }))));
