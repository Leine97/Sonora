import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    userAgent: "Android",
    viewport: { width: 360, height: 720 },
    hasTouch: true,
  });
  page.setDefaultTimeout(7500);
  await page.addInitScript(() => {
    window.isTauri = true;
    window.calls = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        window.calls.push([cmd, args]);
        if (cmd === "check_update") return "0.5.0";
        if (cmd === "connect") return null;
      },
    };
  });
  const start = async () => {
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByText("Explore the sample library").waitFor();
  };
  await start();
  await page.getByText("Later", { exact: true }).click();
  await page.getByText("Explore the sample library").click();
  await page.locator("header [aria-label=Settings]").click();
  await page.getByLabel("Check GitHub at startup").uncheck();
  await start();
  assert.equal(
    await page.evaluate(() =>
      window.calls.some(([cmd]) => cmd === "check_update"),
    ),
    false,
  );
  await page.getByText("Explore the sample library").click();
  await page.locator("header [aria-label=Settings]").click();
  await page.getByText("Check now").click();
  await page.locator(".update-prompt .primary").click();
  assert.deepEqual(
    await page.evaluate(() =>
      window.calls.filter(([cmd]) => cmd === "download_update"),
    ),
    [["download_update", { version: "0.5.0", portable: false }]],
  );
  console.log("Update dismissal, opt-out, manual check and download passed.");
} finally {
  await browser.close();
  server.httpServer.close();
}
