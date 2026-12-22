import fs from "node:fs/promises";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.MEDIA_PLAYWRIGHT_MODULE ?? "playwright",
);
const root = process.argv[2];
const [port, endpoint] = (
  await fs.readFile(
    `${process.env.MEDIA_DESKTOP_USER_DATA ?? `${root}/electron-user-data`}/DevToolsActivePort`,
    "utf8",
  )
)
  .trim()
  .split("\n");
const browser = await chromium.connectOverCDP(
  `ws://127.0.0.1:${port}${endpoint}`,
);
for (const context of browser.contexts())
  for (const page of context.pages()) {
    if (
      process.env.MEDIA_DESKTOP_ENABLE === "1" &&
      (await page
        .getByRole("button", { name: "立即启用", exact: true })
        .isVisible()
        .catch(() => false))
    )
      await page.getByRole("button", { name: "立即启用", exact: true }).click();
    console.log(
      JSON.stringify({
        url: new URL(page.url()).protocol,
        text: (await page.locator("body").innerText()).slice(-7000),
      }),
    );
    await page.screenshot({ path: `${root}/desktop-current.png` });
  }
// Disconnect only; the launching test owns shutdown.
await browser.close();
