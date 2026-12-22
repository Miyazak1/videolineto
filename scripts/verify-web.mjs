import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.MEDIA_PLAYWRIGHT_MODULE ?? "playwright",
);
const root = process.argv[2];
const log = await fs.readFile(`${root}/web-host.log`, "utf8");
const launch = log.match(/dsh web: (https?:\/\/\S+)/)?.[1];
assert.ok(launch, "Host did not publish a ready URL");
const base = new URL(launch).origin;
const unauthorized = await fetch(`${base}/api/mediaops.command`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: "{}",
});
assert.equal(unauthorized.status, 401);
const forbidden = await fetch(`${base}/api/mediaops.command`, {
  method: "POST",
  headers: {
    Origin: "https://untrusted.example",
    "Content-Type": "application/json",
  },
  body: "{}",
});
assert.equal(forbidden.status, 403);
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const projectName = `安装验收项目（合成样例）${Date.now()}`;
try {
  await page.goto(launch, { waitUntil: "domcontentloaded" });
  const preview = page.getByRole("button", { name: "继续", exact: true });
  try {
    await preview.waitFor({ state: "visible", timeout: 10000 });
    await preview.click();
    await preview.waitFor({ state: "hidden" });
  } catch {}
  const onboarding = page.getByText("开始使用", { exact: true });
  try {
    await onboarding.waitFor({ state: "visible", timeout: 5000 });
    await page.keyboard.press("Escape");
    await onboarding.waitFor({ state: "hidden", timeout: 2000 });
  } catch {
    if (await onboarding.isVisible())
      await page
        .getByRole("button", { name: /关闭|close/i })
        .last()
        .click();
  }
  console.log("Native shell ready; opening plugin panel.");
  await page
    .getByText("新媒体运营", { exact: true })
    .first()
    .click({ timeout: 60000 });
  await page
    .getByRole("heading", { name: "新媒体运营", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "产品项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill(projectName);
  await page.getByLabel("产品名称", { exact: true }).fill("收纳盒（合成样例）");
  await page
    .getByLabel("目标人群与使用场景")
    .fill("小空间使用者，仅用于软件验收");
  await page
    .getByLabel("卖点与可验证依据")
    .fill("合成验收数据，不作为真实产品或平台验证依据");
  await page.getByRole("button", { name: "保存为产品版本 1" }).click();
  await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
  await page.getByRole("button", { name: "博主发现", exact: true }).click();
  await page.getByText("导入名单", { exact: true }).click();
  await page
    .getByLabel("资料来源说明")
    .fill("合成 UI 验收数据，无平台 API 调用");
  await page.getByLabel("候选 JSON 数组").fill(
    JSON.stringify([
      {
        platform: "bilibili",
        stableId: "synthetic-ui-1",
        name: "合成验收博主",
        profileUrl: "https://space.bilibili.com/123",
        works: [
          {
            externalId: "synthetic-work-1",
            title: "收纳空间（合成标题）",
            url: "https://www.bilibili.com/video/BV-synthetic",
            observedAt: "2026-11-24T10:00:00+08:00",
            views: null,
          },
        ],
      },
    ]),
  );
  await page.getByRole("button", { name: "校验并导入" }).click();
  await page.getByRole("button").filter({ hasText: "合成验收博主" }).click();
  await page.getByText("播放量：未知", { exact: false }).waitFor();
  await page
    .getByLabel("基于所列证据的匹配判断")
    .fill("标题包含收纳，与产品场景相关；尚无正文依据。");
  await page
    .getByLabel("缺失信息与判断限制")
    .fill("合成数据，仅演示引用关系；受众与播放量未知。");
  await page.getByRole("button", { name: "保存带证据分析" }).click();
  await page.getByText("引用 1 条证据", { exact: false }).waitFor();
  await page
    .getByLabel("名单决定原因")
    .fill("软件验收用人员确认，不表示真实商业选择");
  await page.getByRole("button", { name: "人员确认" }).click();
  await page.getByRole("button", { name: "合作管理", exact: true }).click();
  await page.getByRole("heading", { name: "合成验收博主 · 待联系" }).waitFor();
  await page.screenshot({ path: `${root}/web-workbench.png`, fullPage: true });
  await page.getByRole("button", { name: "内容生产", exact: true }).click();
  await page.getByLabel("文稿标题", { exact: true }).fill("合成脚本审核验收");
  await page
    .getByLabel("文稿正文", { exact: true })
    .fill("第一版合成脚本，仅用于软件测试。");
  await page.getByRole("button", { name: "保存文稿版本", exact: true }).click();
  await page
    .getByRole("heading", { name: "合成脚本审核验收 · v1", exact: true })
    .waitFor();
  await page.getByRole("button", { name: "申请审核", exact: true }).click();
  await page
    .getByRole("button", { name: "人员批准此版本（24 小时）", exact: true })
    .click();
  await page.getByText("已批准当前版本", { exact: true }).waitFor();
  await page.screenshot({ path: `${root}/web-review.png`, fullPage: true });
  await page.getByRole("button", { name: "修订为新版本", exact: true }).click();
  await page
    .getByLabel("文稿正文", { exact: true })
    .fill("修改后的第二版，不得继承第一版批准。");
  await page.getByRole("button", { name: "保存文稿版本", exact: true }).click();
  await page
    .getByRole("heading", { name: "合成脚本审核验收 · v2", exact: true })
    .waitFor();
  await page.getByText("草稿 / 需重新审核", { exact: true }).waitFor();
  assert.equal(
    await page.getByText("已批准当前版本", { exact: true }).count(),
    0,
  );
  await page.getByLabel("文稿标题", { exact: true }).fill("保留的未保存草稿");
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "任务中心", exact: true }).click();
  assert.equal(
    await page.getByLabel("文稿标题", { exact: true }).inputValue(),
    "保留的未保存草稿",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "合作管理", exact: true }).click();
  await page.reload({ waitUntil: "domcontentloaded" });
  try {
    await onboarding.waitFor({ state: "visible", timeout: 5000 });
    await page.keyboard.press("Escape");
    await onboarding.waitFor({ state: "hidden" });
  } catch {}
  await page.getByText("新媒体运营", { exact: true }).first().click();
  await page
    .getByRole("combobox", { name: "当前项目" })
    .selectOption({ label: projectName });
  await page.getByRole("button", { name: "博主发现", exact: true }).click();
  await page.getByRole("button").filter({ hasText: "合成验收博主" }).waitFor();
  const report = {
    pluginVersion: JSON.parse(
      await fs.readFile(`${root}/plugin/package.json`, "utf8"),
    ).version,
    checkedAt: new Date().toISOString(),
    runtime: "0.2.1-rc.3",
    unauthenticated: 401,
    crossOrigin: 403,
    nativePanel: true,
    createProject: true,
    import: true,
    evidenceAnalysis: true,
    humanConfirmation: true,
    scriptReview: true,
    editedContentNeedsNewApproval: true,
    unsavedDraftGuard: true,
    pageReloadPersistence: true,
    pageErrors: errors,
    sourceType: "synthetic_ui_test",
    platformApiVerified: false,
  };
  await fs.writeFile(
    `${root}/web-verification.json`,
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} catch (e) {
  await page.screenshot({ path: `${root}/web-failure.png`, fullPage: true });
  console.log(
    JSON.stringify({
      pageErrors: errors,
      visibleText: (await page.locator("body").innerText()).slice(-7000),
    }),
  );
  throw e;
} finally {
  await browser.close();
}
