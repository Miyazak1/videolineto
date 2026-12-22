import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

export async function verifyWorkbench({ playwrightModule, userData, origin, authenticatedUrl, projectId, screenshot }) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  assert.equal(new URL(authenticatedUrl).origin, origin);
  const { chromium } = require(playwrightModule);
  const context = await chromium.launchPersistentContext(userData, {
    channel: "msedge", headless: true, viewport: { width: 1440, height: 1000 },
    args: ["--disable-background-networking", "--disable-component-update", "--no-first-run"],
  });
  const errors = [], blocked = [];
  let previewAcknowledgements = 0;
  try {
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      blocked.push({ kind: "http", host: url.hostname }); return route.abort();
    });
    await context.routeWebSocket(/.*/, socket => {
      const url = new URL(socket.url()); url.protocol = url.protocol === "wss:" ? "https:" : "http:";
      if (url.origin === origin) socket.connectToServer();
      else { blocked.push({ kind: "websocket", host: url.hostname }); socket.close(); }
    });
    const page = context.pages()[0] ?? await context.newPage();
    page.on("pageerror", error => errors.push(error.message.replace(/https?:\/\/\S+/g, "[redacted-url]")));
    await page.goto(authenticatedUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    const open = async () => {
      const preview = page.getByRole("button", { name: "继续", exact: true });
      try {
        await preview.waitFor({ state: "visible", timeout: 10000 });
        await page.getByText("预览版说明", { exact: true }).first().waitFor();
        await preview.click();
        await preview.waitFor({ state: "hidden", timeout: 10000 });
        previewAcknowledgements++;
      } catch (error) {
        if (error.name !== "TimeoutError" || await preview.isVisible()) throw error;
      }
      // The stock first-run welcome can arrive after the sidebar has rendered.
      // Follow its normal dismissal instead of forcing clicks through a mask.
      const welcome = page.getByText("开始使用", { exact: true });
      await welcome.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
      if (await welcome.isVisible()) {
        await page.keyboard.press("Escape");
        await welcome.waitFor({ state: "hidden", timeout: 2000 }).catch(async () => {
          await page.getByRole("button", { name: /关闭|close/i }).last().click();
        });
      }
      await page.getByText("新媒体运营", { exact: true }).first().click({ timeout: 30000 });
      await page.getByRole("heading", { name: "新媒体运营", exact: true }).waitFor();
      await page.getByLabel("当前项目", { exact: true }).selectOption(projectId);
      await page.locator(".media-ops .actions .muted").filter({ hasText: "CLI合成验收项目" }).first().waitFor();
      await page.getByRole("button", { name: "产品项目", exact: true }).click();
      await page.getByLabel("项目名称", { exact: true }).waitFor();
    };
    await open();
    await page.reload({ waitUntil: "domcontentloaded" }); await open();
    assert.deepEqual(errors, []);
    await page.screenshot({ path: screenshot, fullPage: true });
    return { passed: true, nativeSidebar: true, nativeWorkbench: true, httpProjectVisible: true,
      reloadRestoresProject: true, previewAcknowledgements, pageErrors: errors, blockedExternalRequests: blocked,
      browser: context.browser()?.version() ?? "persistent-context", screenshot };
  } catch (error) {
    const page = context.pages()[0];
    if (page) {
      await page.screenshot({ path: screenshot.replace(/\.png$/, "-failure.png"), fullPage: true }).catch(() => {});
      const dialogs = await page.locator('[role="dialog"], [role="presentation"]').allTextContents().catch(() => []);
      error.message += `\nVisible dialog evidence: ${dialogs.join(" | ").slice(-1500)}`;
    }
    throw error;
  } finally { await context.close(); }
}
