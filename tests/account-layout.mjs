import { preview } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const srv = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const [width, height, language, offline] of [
    [320, 568, "de", false],
    [320, 520, "de", true],
    [412, 892, "en", false],
    [360, 740, "en", false],
    [390, 844, "de", true],
    [940, 620, "de", false],
    [740, 360, "de", false],
  ]) {
    const mobile = width < 900;
    const page = await browser.newPage({
      viewport: { width, height },
      userAgent: mobile ? "Android" : "Windows",
      hasTouch: mobile,
      isMobile: mobile,
    });
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(
      async ({ language, offline }) => {
        localStorage.language = language;
        const book = {
          id: "a",
          key: "a",
          author: "Annabelle Van Leeuwen",
          title: "A rather long title with a subtitle and an appendix",
          language: "Deutsch",
          tracks: [
            {
              contentUrl: "/api/items/a/file/1",
              startOffset: 0,
              duration: 3200,
            },
            {
              contentUrl: "/api/items/a/file/2",
              startOffset: 3200,
              duration: 3200,
            },
          ],
          duration: 6400,
          chapters: [],
          authors: [],
          narrators: [],
          series: [],
          genres: [],
          description: "An excerpt.",
          cover: "",
        };
        const db = new Promise((resolve) => {
          const req = indexedDB.open("keyval-store", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("keyval");
          req.onsuccess = () => {
            const t = req.result.transaction("keyval", "readwrite");
            t.objectStore("keyval").put(
              { book, sizes: [555555, 0] },
              "download:me:a",
            );
            t.oncomplete = resolve;
          };
        });
        window.isTauri = true;
        window.__TAURI_INTERNALS__ = {
          metadata: { currentWindow: { label: "main" } },
          transformCallback: () => 1,
          invoke: async (cmd, args) => {
            if (cmd === "connect") {
              await db;
              return {
                media: "http://127.0.0.1:1",
                server: "https://audiobooks.example.org/my-server",
                username: "LongUsernameForTesting",
                scope: "me",
                role: "admin",
                download: true,
                offline,
                libraries: [
                  {
                    name: "Audiobooks and long titles",
                    id: offline ? "offline" : "lib",
                    mediaType: "book",
                  },
                ],
              };
            }
            if (cmd === "cache_files") return [555555, 0];
            if (cmd === "api")
              return {
                username: "LongUsernameForTesting",
                results: [],
                mediaProgress: [
                  { libraryItemId: "a", currentTime: 418, duration: 6400 },
                ],
              };
            if (cmd === "catalog")
              return {
                total: 1,
                results: [
                  {
                    id: "a",
                    mediaType: "book",
                    media: {
                      metadata: { ...book, authors: [{ name: book.author }] },
                      duration: 6400,
                      tracks: book.tracks,
                    },
                  },
                ],
              };
            if (cmd === "storage")
              return {
                path: "/storage/emulated/0/Android/data/app.sonora.abs/files/Downloads",
                custom: true,
                free: 999999,
              };
            if (cmd === "manage")
              return {
                users: [
                  {
                    id: "A",
                    type: "user",
                    username: "LongUsernameForTesting",
                    active: true,
                  },
                ],
                online: 21,
                backups: 4,
                sessions: 203,
              };
            return null;
          },
        };
      },
      { language, offline },
    );
    await page.goto(srv.resolvedUrls.local[0]);
    await page.locator("header").waitFor();
    const check = async (name) => {
      await page.waitForTimeout(140);
      const issues = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            "header,.search,main,main h2,main section:not(:has(.rail)), main label,main button,header button,.dock button,.operation,.actions,.chips,.hero, .account-actions",
          ),
        ].flatMap((e) => {
          let b = e.getBoundingClientRect();
          if (!b.width) return [];
          const msg = [
            e.scrollWidth - e.clientWidth > 3
              ? "overflow " + (e.scrollWidth - e.clientWidth)
              : "",
            e.scrollHeight - e.clientHeight > 3 && e.tagName === "BUTTON"
              ? "tall"
              : "",
            b.x < -1 || b.right > innerWidth + 1 ? "offscreen" : "",
          ].filter(Boolean);
          return msg.length
            ? [
                e.tagName +
                  "." +
                  e.className +
                  ":" +
                  e.textContent.trim().slice(0, 20) +
                  " " +
                  msg.join(","),
              ]
            : [];
        }),
      );
      assert.deepEqual(
        issues,
        [],
        width + " " + name + " " + issues.join(", "),
      );
      if (mobile && (name === "home" || name === "settings")) {
        assert((await page.locator("header input").boundingBox()).width >= 50);
        assert.equal(await page.locator(".mode-picker button:visible").count(), 2);
      }
      if (name === "confirm")
        assert.equal(await page.locator(".saved .secondary").count(), 2);
      if (name === "storage") {
        const rects = await page
          .locator(".storage .chips button")
          .evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
        assert.equal(rects.length, 2);
        assert(
          rects[0].right <= rects[1].left || rects[0].bottom <= rects[1].top,
        );
      }
      if (name === "detail")
        assert.equal(
          await page
            .locator(".detail .heroCover")
            .evaluate((el) => getComputedStyle(el).opacity),
          "1",
        );
    };
    await check("home");
    await page.locator("header input").fill("title");
    await page.locator(".result-tools").waitFor();
    await check("search");
    if (mobile) {
      const tools = page.locator(".result-tools button");
      const bounds = await tools.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect()),
      );
      assert.equal(bounds.length, 4);
      assert(bounds.every((b) => b.height === 44 && b.top === bounds[0].top));
      assert((await page.locator("header input").boundingBox()).width > 90);
      await tools.nth(2).click();
      const sheet = page.locator(".result-options");
      await sheet.waitFor();
      const [reset, done] = await sheet
        .locator("button")
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
      assert.equal(reset.top, done.top);
      assert.equal(reset.width, done.width);
      await sheet.locator("select").first().selectOption("Unplayed");
      await sheet.locator(".primary").click();
      await page.locator(".result-tools .active").click();
      await sheet.locator(".secondary").click();
      await sheet.locator(".primary").click();
      await page.locator(".result-tools .primary").waitFor();
    }
    await page.locator("header .search button").click();
    if (!offline) {
      await page.locator(".heroCover").click();
      await page.locator(".detail").waitFor();
      await check("detail");
      await page.locator("header > button").first().click();
    }
    await page.locator("header button").last().click();
    await page.locator(".account-strip").waitFor();
    await check("settings");
    await page.locator(".storage").scrollIntoViewIfNeeded();
    await check("storage");
    if (!offline) {
      await page.locator(".preferences .manage").click();
      await page.locator(".metrics").waitFor();
      await check("admin");
      await page.locator(".operation").last().scrollIntoViewIfNeeded();
      await check("accounts");
    }
    await page
      .locator(mobile ? ".dock button:nth-child(4)" : "nav button")
      .filter({ hasText: "Downloads" })
      .first()
      .click();
    await page.locator(".saved").first().waitFor();
    await check("downloads");
    await page.locator(".saved button.icon").click();
    await check("confirm");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width, language, "passed");
  }
} finally {
  await browser.close();
  srv.httpServer.close();
}
