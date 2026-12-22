import path from 'node:path';
import { createRequire } from 'node:module';
import { captureDouyinSession } from './lib/douyin-capture-session.mjs';
const outDir = process.argv[2];
if (!outDir || !path.isAbsolute(outDir)) throw new Error('new absolute output required');
const { chromium } = createRequire(import.meta.url)('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-1169-0_26.1130.1169.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const context = await chromium.launchPersistentContext('E:/CodexData/build/videoline/douyin-browser-capture-20261203-01/browser',
  { channel: 'msedge', headless: false, chromiumSandbox: true, timeout: 60000, viewport: { width: 1440, height: 1000 } });
try {
  const report = await captureDouyinSession(context, { outDir,
    seedIds: process.argv[3] ? process.argv[3].split(',') : null });
  console.log(JSON.stringify({ authorsWithObservedWorks: report.authorsWithObservedWorks,
    samples: report.samples.map(s => ({ label: s.label, status: s.status, works: s.works.length })), stopReason: report.stopReason ?? null }));
} finally { await context.close(); }
