import { checkSkipIcons } from "./skip-icons.mjs";
import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [width, height] of [
    [360, 630],
    [360, 700],
    [360, 780],
    [412, 892],
    [780, 360],
    [800, 1200],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
    });
    page.setDefaultTimeout(4000);
    const check = async (selectors) => {
      const bad = await page
        .locator(selectors)
        .evaluateAll((els) =>
          els
            .filter(
              (e) =>
                e.clientWidth &&
                (e.scrollWidth > e.clientWidth + 3 ||
                  e.getBoundingClientRect().right > innerWidth + 2),
            )
            .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
        );
      assert.deepEqual(bad, [], width + "px " + JSON.stringify(bad));
    };
    await page.goto(server.resolvedUrls.local[0]);
    await check("form,.welcome");
    for (const [w, h] of [
      [320, 540],
      [360, 580],
      [360, 640],
      [360, 630],
      [360, 700],
      [width, height],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      for (const selector of ["form .primary", "form .preview"]) {
        const rect = await page.locator(selector).boundingBox();
        assert(
          rect.y >= 0 && rect.y + rect.height <= h && rect.height >= 44,
          selector + " outside " + w + "x" + h,
        );
      }
    }
    await page.getByText("Explore the sample library").tap();
    await page.locator(".hero").waitFor();
    await check("main,.hero,.dock,header");
    await page.locator(".book-more").first().tap();
    await page.getByRole("menu").waitFor();
    await check(".book-menu");
    await page.keyboard.press("Escape");
    await page.locator(".dock button").last().tap();
    await page.locator("nav.visible").waitFor();
    await page.locator("nav.visible").getByText("Home", { exact: true }).tap();
    await page.getByText("Resume", { exact: true }).first().tap();
    await page.locator("footer .round[aria-label=Pause]").waitFor();
    await page.locator(".expand-player").tap();
    await page.locator(".artwork").waitFor();
    const back = page.locator('header [aria-label="Go back"]');
    assert(await back.isEnabled());
    const bounds = await page.evaluate(() =>
      ["header", ".artwork", ".artwork .cover", "footer", ".dock"].map(
        (sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return [r.top, r.bottom, r.width, r.height];
        },
      ),
    );
    const [bar, art, cover, controls, tabs] = bounds;
    assert(
      art[0] >= bar[1] &&
        art[1] <= tabs[0] &&
        controls[1] <= tabs[0] + 1 &&
        tabs[3] >= 50 &&
        tabs[1] <= height &&
        cover[2] > 85,
      JSON.stringify(bounds),
    );
    const slider = await page.locator("footer .seek input").boundingBox();
    assert(
      slider.y >= controls[0] - 10 && slider.y + slider.height < controls[1],
    );
    await checkSkipIcons(page);
    await check(".artwork,footer,.controls,.extras");
    await page.locator('footer [aria-label="Chapters"]').tap();
    const sheet = page.locator("aside");
    await sheet.waitFor();
    assert(
      await sheet.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        );
      }),
    );
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    const scroll = await page.locator("main").evaluate((el) => {
      el.scrollTop = 245;
      return el.scrollTop;
    });
    await page.locator("footer .meta").tap();
    await back.tap();
    assert.equal(
      await page.locator("main").evaluate((el) => el.scrollTop),
      scroll,
    );
    await page.locator(".hero").waitFor();
    await page.locator("footer .art-toggle").tap();
    await page.locator(".dock button").nth(2).tap();
    await page.locator(".artwork").waitFor({ state: "detached" });
    await page.locator("header [aria-label=Settings]").tap();
    await page.locator(".account-strip").waitFor();
    assert.equal(await page.locator(".shortcut").count(), 0);
    await page.getByLabel("Language").selectOption("de");
    await page.getByRole("button", { name: "Serien", exact: true }).waitFor();
    await page.locator(".updates").waitFor();
    await check(".updates, .account-links, .skips, .preferences .chips");
    await check("main,header,.account-strip,.preferences section,footer");
    await page.close();
    console.log("Passed", width, height);
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
