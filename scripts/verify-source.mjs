import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.MEDIA_PLAYWRIGHT_MODULE ?? "playwright",
);
const root = process.argv[2];
const source = JSON.parse(
  await fs.readFile(
    new URL("../docs/samples/public-bilibili-import.json", import.meta.url),
    "utf8",
  ),
);
const log = await fs.readFile(`${root}/web-host.log`, "utf8");
const launch = log.match(/dsh web: (https?:\/\/\S+)/)?.[1];
assert.ok(launch);
const base = new URL(launch).origin;
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(launch, { waitUntil: "domcontentloaded" });
  let seq = 0;
  const prefix = `public-metadata-${Date.now()}`;
  const call = async (command, input) => {
    const response = await context.request.post(
      `${base}/api/mediaops.command`,
      {
        data: {
          type: "client-request",
          rpcId: `source-${++seq}`,
          method: "mediaops.command",
          payload: { command, input },
        },
      },
    );
    assert.equal(response.status(), 200);
    const r = await response.json();
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    return r.result.value;
  };
  const { projectId } = await call("createProject", {
    operationId: `${prefix}-project`,
    name: "真实公开元数据导入验证（假设产品）",
    productName: "桌面收纳盒（假设产品，非业务验收）",
    audience: "假设面向桌面收纳场景，实际业务目标未提供",
    sellingPoints:
      "没有真实产品规格；本项目仅验证公开元数据进入系统，不用于商业推荐",
  });
  const imported = await call("importCandidates", {
    projectId,
    operationId: `${prefix}-import`,
    ...source,
  });
  assert.equal(imported.added, 1);
  const repeated = await call("importCandidates", {
    projectId,
    operationId: `${prefix}-import`,
    ...source,
  });
  assert.deepEqual(repeated, imported);
  const duplicate = await call("importCandidates", {
    projectId,
    operationId: `${prefix}-dedup`,
    ...source,
  });
  assert.equal(duplicate.added, 0);
  assert.equal(duplicate.duplicates, 1);
  let snapshot = await call("snapshot", { projectId });
  const candidate = snapshot.candidates[0];
  assert.equal(candidate.stable_id, "345863189");
  assert.equal(candidate.evidence[0].data.views, null);
  await call("submitAnalysis", {
    operationId: `${prefix}-analysis`,
    projectId,
    candidateId: candidate.id,
    expectedVersion: candidate.version,
    productVersion: 1,
    evidenceIds: [candidate.evidence[0].id],
    reason:
      "公开作品标题与标签涉及桌面和收纳，可列入进一步人工查看的资料池。尚不能据此确认适合某个真实产品。",
    limitations:
      "此判断只基于取得的缓存页面标题与标签，未观看视频、未取得字幕；实时指标、粉丝画像、报价、合作意向及实际产品要求均未知。",
  });
  snapshot = await call("snapshot", { projectId });
  assert.equal(snapshot.candidates[0].status, "pending");
  const report = {
    pluginVersion: JSON.parse(
      await fs.readFile(`${root}/plugin/package.json`, "utf8"),
    ).version,
    checkedAt: new Date().toISOString(),
    sourceUrl: source.rows[0].works[0].url,
    sourceType: "manual_import_of_real_public_cached_metadata",
    sourceFreshness: "cached; platform real-time freshness unknown",
    creatorStableId: source.rows[0].stableId,
    projectId,
    importVerified: true,
    idempotencyVerified: true,
    dedupVerified: true,
    evidenceReferenceVerified: true,
    humanShortlistConfirmed: false,
    paidProviderCalls: 0,
    paidProviderCost: 0,
    businessUnitCost: null,
    businessUnitCostReason:
      "No real product baseline, qualification labels or operator labour rate",
    platformApiVerified: false,
    sourceAccountAuthenticated: false,
    privateMessageVerified: false,
    publishVerified: false,
  };
  await fs.writeFile(
    `${root}/real-source-verification.json`,
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
