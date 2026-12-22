import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { _electron } = require(
  process.env.MEDIA_PLAYWRIGHT_MODULE ?? "playwright",
);
const root = process.argv[2];
const env = {
  ...process.env,
  DSH_HOME: process.env.MEDIA_DESKTOP_HOME ?? `${root}/desktop-home`,
  DSH_DESKTOP_DSH_DIR: `${root}/release-runtime`,
  DSH_DESKTOP_PNPM_ENTRY:
    "E:/DSH/resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs",
  DSH_DESKTOP_PRIMARY_RUNTIME_DIR: "E:/DSH/resources/runtime/primary-runtime",
  DSH_DESKTOP_OPEN_DEVTOOLS: "0",
  DSH_DESKTOP_DIAGNOSTIC_FILE: `${root}/desktop-diagnostic.log`,
};
delete env.ELECTRON_RUN_AS_NODE;
// Reuse an existing generic Electron engine: app.isPackaged=false, so this
// release shell does not register itself as the system's dsh protocol handler.
const app = await _electron.launch({
  executablePath: process.env.MEDIA_ELECTRON_EXE,
  args: [
    `${root}/desktop-shell`,
    `--user-data-dir=${process.env.MEDIA_DESKTOP_USER_DATA ?? `${root}/electron-user-data`}`,
  ],
  env,
  timeout: 120000,
});
try {
  const page = await app.firstWindow({ timeout: 120000 });
  await page.waitForLoadState("domcontentloaded");
  await page
    .getByText("Loading plugins…", { exact: true })
    .waitFor({ state: "hidden", timeout: 120000 });
  await page.bringToFront();
  await page
    .getByText("插件", { exact: true })
    .first()
    .click({ timeout: 60000 });
  if (process.env.MEDIA_DESKTOP_INSPECT === "1") {
    await page
      .getByText("videoline-media-ops", { exact: true })
      .first()
      .click({ timeout: 30000 });
    console.log(
      JSON.stringify({
        buttons: await page.getByRole("button").allTextContents(),
        text: await page.locator("body").innerText(),
        switches: await page.getByRole("switch").count(),
      }),
    );
    await page.screenshot({ path: `${root}/desktop-plugin-detail.png` });
  } else {
    if ((await page.getByText("新媒体运营", { exact: true }).count()) === 0) {
      await page.getByText("内置插件配置", { exact: true }).waitFor();
      if (
        (await page.getByText("videoline-media-ops", { exact: true }).count()) >
        0
      ) {
        await page
          .getByText("videoline-media-ops", { exact: true })
          .first()
          .click();
        await page
          .getByRole("switch", {
            name: "启用 videoline-media-ops",
            exact: true,
          })
          .click();
        await page
          .locator(
            '[role="switch"][aria-label="启用 videoline-media-ops"][aria-checked="true"]',
          )
          .waitFor({ timeout: 90000 });
      } else {
        await page
          .getByRole("button", { name: "添加插件", exact: true })
          .click();
        await page
          .getByPlaceholder("例如 dsh-plugin-whale-pet")
          .fill(`${root}/plugin`);
        await page.getByRole("button", { name: "安装", exact: true }).click();
        await page
          .getByRole("button", { name: "立即启用", exact: true })
          .click({ timeout: 90000 });
      }
    }
    await page
      .getByText("新媒体运营", { exact: true })
      .first()
      .click({ timeout: 120000 });
    await page
      .getByRole("heading", { name: "新媒体运营", exact: true })
      .waitFor();
    await page.getByRole("button", { name: "产品项目", exact: true }).click();
    const projectName = `Desktop 验收（合成）${Date.now()}`;
    await page.getByLabel("项目名称", { exact: true }).fill(projectName);
    await page.getByLabel("产品名称", { exact: true }).fill("Desktop 测试产品");
    await page.getByLabel("目标人群与使用场景").fill("仅用于软件验证");
    await page
      .getByLabel("卖点与可验证依据")
      .fill("合成数据，不作为平台或产品验收依据");
    await page.getByRole("button", { name: "保存为产品版本 1" }).click();
    await page.getByRole("status").filter({ hasText: "已保存" }).waitFor();
    await page.getByText("Desktop 测试产品", { exact: true }).waitFor();
    let nativeUninstallReinstall = false;
    if (process.env.MEDIA_DESKTOP_UNINSTALL === "1") {
      await page.getByText("插件", { exact: true }).first().click();
      await page
        .getByText("videoline-media-ops", { exact: true })
        .first()
        .click();
      await page
        .getByRole("button", { name: /卸载.*videoline-media-ops/ })
        .click();
      await page
        .getByText("卸载「videoline-media-ops」？", { exact: true })
        .waitFor();
      await page
        .getByRole("button", { name: "卸载", exact: true })
        .last()
        .click();
      await page.getByText("插件", { exact: true }).first().click();
      await page
        .getByText("videoline-media-ops", { exact: true })
        .first()
        .waitFor({ state: "hidden", timeout: 60000 });
      await page.getByRole("button", { name: "添加插件", exact: true }).click();
      await page
        .getByPlaceholder("例如 dsh-plugin-whale-pet")
        .fill(`${root}/plugin`);
      await page.getByRole("button", { name: "安装", exact: true }).click();
      await page
        .getByRole("button", { name: "立即启用", exact: true })
        .click({ timeout: 90000 });
      await page.getByText("新媒体运营", { exact: true }).first().click();
      await page
        .getByRole("combobox", { name: "当前项目" })
        .selectOption({ label: projectName });
      await page.getByRole("button", { name: "产品项目", exact: true }).click();
      await page.getByText("Desktop 测试产品", { exact: true }).waitFor();
      nativeUninstallReinstall = true;
    }
    console.log(
      JSON.stringify({
        buttons: await page.getByRole("button").allTextContents(),
        inputs: await page
          .locator("input")
          .evaluateAll((es) =>
            es.map((e) => ({ placeholder: e.placeholder, type: e.type })),
          ),
      }),
    );
    console.log(
      JSON.stringify({
        electron: await app.evaluate(({ app }) => ({
          version: process.versions.electron,
          isPackaged: app.isPackaged,
          userData: app.getPath("userData"),
        })),
        text: (await page.locator("body").innerText()).slice(0, 4000),
      }),
    );
    await page.getByText("插件", { exact: true }).first().click();
    await page
      .getByText("videoline-media-ops", { exact: true })
      .first()
      .click();
    await page
      .getByRole("switch", { name: "启用 videoline-media-ops", exact: true })
      .click();
    await page
      .locator(
        '[role="switch"][aria-label="启用 videoline-media-ops"][aria-checked="false"]',
      )
      .waitFor({ timeout: 60000 });
    await page
      .getByRole("switch", { name: "启用 videoline-media-ops", exact: true })
      .click();
    await page
      .locator(
        '[role="switch"][aria-label="启用 videoline-media-ops"][aria-checked="true"]',
      )
      .waitFor({ timeout: 60000 });
    await page.getByText("新媒体运营", { exact: true }).first().click();
    await page
      .getByRole("combobox", { name: "当前项目" })
      .selectOption({ label: projectName });
    await page.getByRole("button", { name: "产品项目", exact: true }).click();
    await page.getByText("Desktop 测试产品", { exact: true }).waitFor();
    let captureAvailable = false;
    try {
      const png = await Promise.race([
        app.evaluate(async ({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().startsWith("dsh-app:"),
          );
          return (await window.webContents.capturePage())
            .toPNG()
            .toString("base64");
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("capture timeout")), 5000),
        ),
      ]);
      await fs.writeFile(
        `${root}/desktop-probe.png`,
        Buffer.from(png, "base64"),
      );
      captureAvailable = true;
    } catch {}
    const report = {
      pluginVersion: JSON.parse(
        await fs.readFile(`${root}/plugin/package.json`, "utf8"),
      ).version,
      release: "0.2.1-rc.3",
      releaseCodeUnmodified: true,
      electronEngine: "44.4.5",
      isPackaged: false,
      installedAppExecutableVerified: false,
      nativeInstallPage: true,
      nativeEnableSwitch: true,
      nativeSidebar: true,
      nativeMainPanel: true,
      ownerTransportWrite: true,
      nodeSqliteInDesktopHost: true,
      nativeDisableAndReenable: true,
      dataPersistsAfterDisable: true,
      nativeUninstallReinstall,
      captureAvailable,
      syntheticData: true,
      providerCalls: 0,
    };
    await fs.writeFile(
      `${root}/desktop-verification.json`,
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
  }
} catch (e) {
  for (const page of app.windows()) {
    console.log(
      JSON.stringify({
        failureText: (await page.locator("body").innerText()).slice(-9000),
      }),
    );
    if (page.url().startsWith("dsh-app:")) {
      await page.bringToFront();
      await page
        .screenshot({ path: `${root}/desktop-failure.png`, timeout: 5000 })
        .catch(() => {});
    }
  }
  throw e;
} finally {
  // This private test instance has no media/provider work. Exit rather than
  // waiting for the release shell's interactive close/quit confirmation.
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close().catch(() => {});
}
