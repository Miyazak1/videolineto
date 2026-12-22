import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--origin', '--out-dir', '--playwright-module'].includes(args[i]) || !args[i + 1] || options[args[i]]) throw new Error('invalid options');
  options[args[i]] = args[i + 1];
}
if (Object.keys(options).length !== 3 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(options['--origin'])) throw new Error('explicit loopback origin/out-dir/playwright module required');
const out = path.resolve(options['--out-dir']); await fs.mkdir(out);
const { chromium } = createRequire(import.meta.url)(path.resolve(options['--playwright-module']));
const context = await chromium.launchPersistentContext(path.join(out, 'browser-profile'), {
  channel: 'msedge', headless: true, viewport: { width: 1560, height: 1100 },
  args: ['--disable-background-networking', '--disable-component-update', '--no-first-run'],
});
const errors = [], external = [], checks = [], origin = options['--origin'];
try {
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    external.push(route.request().url()); return route.abort();
  });
  const page = context.pages()[0] ?? await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin); await page.locator('#rows tr').first().waitFor();
  assert.equal(await page.locator('#rows tr').count(), 10); assert.equal(await page.locator('#detail').getAttribute('data-candidate-key'), 'douyin:a_profile');
  await page.getByText('合成数据 · 未连接平台', { exact: true }).waitFor();
  assert.equal(await page.locator('#sort option[value="plays"]').evaluate(e => e.disabled), true); checks.push('unified-list-and-detail');
  await page.screenshot({ path: path.join(out, 'desktop.png'), fullPage: true });
  await page.locator('#platform').selectOption('douyin'); await page.locator('#sort').selectOption('plays');
  assert.equal(await page.locator('#rows tr').count(), 8); assert.equal(await page.locator('#sort').inputValue(), 'plays'); checks.push('same-platform-metric-sort');
  await page.getByLabel('对比 a_profile', { exact: true }).check(); await page.getByLabel('对比 b_titles', { exact: true }).check();
  await page.getByRole('button', { name: '对比（2/3）', exact: true }).click(); await page.getByRole('dialog').waitFor();
  assert.equal(await page.locator('#comparison tbody tr').count(), 8); await page.getByRole('button', { name: '关闭对比' }).click(); checks.push('same-platform-comparison');
  await page.getByRole('button', { name: '重置筛选' }).click(); await page.getByLabel('对比 a_profile', { exact: true }).check();
  await page.getByLabel('对比 xhs_sample', { exact: true }).click(); assert.equal(await page.getByLabel('对比 xhs_sample', { exact: true }).isChecked(), false);
  await page.getByText('最多选择 3 位同一平台的候选；请先取消其他选择。', { exact: true }).waitFor(); checks.push('cross-platform-comparison-blocked');
  await page.locator('#platform').selectOption('xiaohongshu'); assert.equal(await page.locator('#rows tr').count(), 1);
  assert.ok((await page.locator('#detail').innerText()).includes('不提供')); assert.equal(await page.locator('#trend-metric').inputValue(), 'likes');
  assert.equal(await page.locator('#trend-metric option[value="plays"]').evaluate(e => e.disabled), true); checks.push('xiaohongshu-no-plays');
  await page.getByRole('button', { name: '重置筛选' }).click(); await page.locator('#search').fill('d_synonym');
  await page.getByText('尚未采集作品指标，不能按 0 解读。', { exact: true }).waitFor(); checks.push('uncollected-not-zero');
  await page.locator('#search').fill('g_profile'); assert.ok((await page.locator('#rows').innerText()).includes('0.0'));
  await page.getByText(/数据积累中：需要至少两个/).waitFor(); checks.push('actual-zero-single-observation');
  await page.locator('#search').fill('c_same_name'); await page.getByText(/资料提示：包含缓存观察/).waitFor();
  await page.getByText(/数据积累中：需要至少两个/).waitFor(); checks.push('cached-no-fake-growth');
  await page.locator('#search').fill('no_such_creator'); await page.locator('#empty').waitFor();
  assert.equal(await page.locator('#detail').isHidden(), true); checks.push('empty-clears-detail');
  await page.getByRole('button', { name: '重置筛选' }).click(); await page.locator('#query').selectOption('storage');
  assert.equal(await page.locator('#rows tr').count(), 8); assert.equal(await page.getByRole('button', { name: '对比（0/3）', exact: true }).isDisabled(), true); checks.push('query-switch-clears-selection');
  await page.locator('#query').selectOption('undergraduate');
  let failed = false;
  await page.route(`${origin}/data.json`, async route => { if (!failed) { failed = true; await route.fulfill({ status: 503, body: 'synthetic unavailable' }); } else await route.continue(); });
  await page.reload(); await page.getByText(/样本载入失败。旧结果已隐藏/).waitFor(); assert.equal(await page.locator('#app').isHidden(), true);
  await page.getByRole('button', { name: '重新载入', exact: true }).click(); await page.locator('#rows tr').first().waitFor(); checks.push('load-failure-and-readonly-retry');
  await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: path.join(out, 'mobile.png'), fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); checks.push('mobile-no-page-overflow');
  assert.deepEqual(errors, []); assert.deepEqual(external, []);
  await fs.writeFile(path.join(out, 'browser-report.json'), JSON.stringify({ sourceKind: 'synthetic', platformVerified: false,
    checks, passed: checks.length, errors, externalRequests: external, actualPaidCalls: 0 }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ passed: checks.length, errors, externalRequests: external.length, outDir: out }));
} finally { await context.close(); }
