import { checkSkipIcons } from "./skip-icons.mjs";
import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  for (const [width, height] of [
    [940, 620],
    [1031, 680],
    [1152, 720],
    [1181, 780],
    [1380, 890],
    [1280, 800],
    [1600, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(server.resolvedUrls.local[0]);
    const click = (t) => page.getByText(t, { exact: true }).first().click();
    const check = async (selectors) => {
      const problems = await page.evaluate(
        (s) =>
          [...document.querySelectorAll(s)]
            .filter(
              (el) =>
                el.clientWidth > 0 &&
                (el.scrollWidth > el.clientWidth + 2 ||
                  el.getBoundingClientRect().right > innerWidth + 1),
            )
            .map((el) => el.className || el.textContent || el.tagName),
        selectors,
      );
      assert.deepEqual(problems, [], width + "px " + problems);
    };
    await check("form, .welcome");
    await click("Explore the sample library");
    await page.locator(".hero").waitFor();
    await check("main,footer,.extras,.transport,header,.hero,.card,nav");
    const bar = await page.locator("footer").boundingBox();
    assert.equal(bar.height, 64);
    assert.equal(bar.y, height - 64);
    assert.equal(
      (await page.locator("main").boundingBox()).height +
        (await page.locator("main").boundingBox()).y,
      bar.y,
    );
    await page.locator(".card .item").first().click({ button: "right" });
    const menu = page.getByRole("menu");
    await menu.waitFor();
    assert(
      await menu.evaluate((el) => {
        const buttons = [...el.querySelectorAll("button")];
        return (
          document.activeElement === el &&
          buttons.length >= 5 &&
          new Set(
            buttons.map(
              (b) => b.querySelector("svg").getBoundingClientRect().left,
            ),
          ).size === 1
        );
      }),
    );
    await page.keyboard.press("ArrowDown");
    assert(
      await menu
        .getByRole("menuitem")
        .first()
        .evaluate((el) => el === document.activeElement),
    );
    await page.keyboard.press("Escape");
    await click("All audiobooks");
    await check("main,.tools,.grid");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("quiet orbit");
    await page.locator(".card").first().waitFor();
    assert.equal(await page.locator(".card").count(), 1);
    await page.locator("header [aria-label=Settings]").click();
    await page.locator("main .preferences").waitFor();
    assert.equal(await page.locator("aside").count(), 0);
    await check("main,.pref-grid,.preferences section,.skips");
    const checkAccount = async () => {
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await check(".account-actions,.language,.language select");
      assert(
        await page.locator(".account-actions").evaluate((el) => {
          const buttons = [...el.querySelectorAll(".secondary")];
          const top = buttons[0].getBoundingClientRect().top;
          return buttons.every(
            (b) =>
              b.offsetHeight === 40 &&
              Math.abs(b.getBoundingClientRect().top - top) < 1 &&
              getComputedStyle(b).borderRadius ===
                getComputedStyle(buttons[1]).borderRadius,
          );
        }),
        "Account controls at " + width,
      );
    };
    await checkAccount();
    await page.getByLabel("Language").selectOption("de");
    await page.getByText("Serien", { exact: true }).first().waitFor();
    await page.getByPlaceholder("Titel, Autoren, Serien suchen…").waitFor();
    await checkAccount();
    await page.getByRole("heading", { name: "Einstellungen" }).waitFor();
    await check("main,.pref-grid,.preferences section,.skips,nav button");
    await click("Über Sonora");
    await page.locator(".about").waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await check("main,.about,.about section,.about-heading");
    await click("GNU General Public License v3.0");
    await page
      .locator(".about pre")
      .filter({ hasText: "Version 3, 29 June 2007" })
      .waitFor();
    await click("Lizenzen Dritter");
    await page
      .locator(".about pre")
      .filter({ hasText: "Dailymotion" })
      .waitFor();
    await page.keyboard.press("Escape");
    await page.getByLabel("Sprache").selectOption("en");
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator(".search input").inputValue(),
      "quiet orbit",
    );
    await page.locator(".card .item").click();
    await page.getByText("Chapters", { exact: true }).first().waitFor();
    await check("main,.hero,.line");
    await click("Resume");
    await page.locator("footer .round[aria-label=Pause]").waitFor();
    await checkSkipIcons(page);
    const seek = await page.locator("footer .seek input").boundingBox();
    assert.equal(seek.width, width);
    await page.mouse.click(width * 0.6, seek.y + seek.height / 2);
    await page.waitForFunction(
      () => Number(document.querySelector(".seek input").value) > 17,
    );
    assert(
      await page.evaluate(() => {
        const times = [...document.querySelectorAll("footer time")];
        times.forEach((t) => (t.textContent = "123:45:56"));
        const bounds = [
          ".now-playing",
          ".seek time:first-child",
          ".controls",
          ".seek time:last-child",
          ".extras",
        ].map((sel) => document.querySelector(sel).getBoundingClientRect());
        return bounds.every(
          (b, i) =>
            b.top >= innerHeight - 64 &&
            b.bottom <= innerHeight &&
            (!i || bounds[i - 1].right <= b.left),
        );
      }),
      "time or controls overlap at " + width,
    );
    await page.locator("footer [aria-label='Expand artwork']").click();
    const art = await page.locator(".artwork .cover").boundingBox();
    assert(art.width > 350 && art.height === art.width);
    await check(".artwork,footer,.now-playing");
    await page.keyboard.press("Escape");
    await page.locator(".artwork").waitFor({ state: "detached" });
    await page.locator("footer .meta").click();
    await page.locator(".detail").waitFor();
    await page.locator("nav .profile").click();
    await page
      .getByRole("heading", { name: "Settings", exact: true })
      .waitFor();
    await page.locator("[aria-label='Go back']").click();
    await page.locator(".detail").waitFor();
    if (width === 1600) {
      await page.locator("nav .profile").click();
      await page.getByLabel("Language").selectOption("de");
      await page.reload();
      await click("Beispielbibliothek ansehen");
      await page.locator(".hero").waitFor();
      await page.locator(".card .item").first().click({ button: "right" });
      assert.equal(
        await page.getByRole("menuitem", { name: /herunterladen/i }).count(),
        0,
      );
      await page.keyboard.press("Escape");
      await page.locator("nav .profile").click();
      assert.equal(await page.getByLabel("Sprache").inputValue(), "de");
    }
    console.log(width, height, "passed");
  }
} finally {
  await browser.close();
  await server.close();
}
