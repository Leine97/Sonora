import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const mobile of [true, false]) {
    const page = await browser.newPage({
      userAgent: mobile ? "Android" : "Windows",
      viewport: mobile
        ? { width: 360, height: 720 }
        : { width: 1250, height: 800 },
      hasTouch: mobile,
    });
    page.setDefaultTimeout(5000);
    await page.addInitScript(() => {
      window.isTauri = true;
      window.calls = [];
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, args) => {
          window.calls.push([cmd, args?.version]);
          if (cmd === "check_update") return "0.5.0";
          if (cmd === "download_update") {
            args.progress.onmessage(56);
            await new Promise((resolve) => (window.finish = resolve));
            if (window.fail) throw "Verification failed";
          }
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
    const prompt = page.locator(".update-prompt");
    const button = prompt.getByText(
      mobile ? "Download update" : "Update and restart",
      { exact: true },
    );
    for (const fail of [true, false]) {
      await page.evaluate((f) => (window.fail = f), fail);
      await button.click();
      await prompt.getByText("56%").waitFor();
      assert.equal(await prompt.locator(".primary").count(), 0);
      await page.evaluate(() => window.finish());
      if (fail) {
        await prompt.getByText(/verification failed/).waitFor();
        assert.equal(
          await page.evaluate(() =>
            window.calls.some(([cmd]) => cmd === "install_update"),
          ),
          false,
        );
      } else await prompt.waitFor({ state: "hidden" });
    }
    assert.deepEqual(
      await page.evaluate(() =>
        window.calls.filter(([cmd]) => cmd.endsWith("_update")),
      ),
      [
        ["check_update", undefined],
        ["download_update", "0.5.0"],
        ["download_update", "0.5.0"],
        ["install_update", "0.5.0"],
      ],
    );
    await page.close();
    console.log(
      mobile ? "Android" : "Windows",
      "dismissal, opt-out, manual check, progress, failed verification, retry and install passed.",
    );
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
