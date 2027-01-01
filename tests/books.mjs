import { preview } from "vite";
import { chromium } from "playwright";
import { zipSync, unzipSync, strToU8 } from "fflate";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
const srv = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
p.setDefaultTimeout(4500);
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.log(String(e).slice(0, 200));
});
p.on("console", (e) => {
  if (e.type() === "error") console.log(e.text().slice(0, 180));
});
const shot = async (n) => {
  if (process.env.SONORA_PREVIEW)
    await p.screenshot({
      path: join(process.env.SONORA_PREVIEW, "books-" + n + ".jpg"),
    });
};
try {
  const epub = Buffer.from(
    zipSync({
      mimetype: strToU8("application/epub+zip"),
      "META-INF/container.xml": strToU8(
        '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      ),
      "package.opf": strToU8(
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>North</dc:title><dc:identifier id="id">north</dc:identifier><dc:language>en</dc:language></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item href="a.xhtml" id="a" media-type="application/xhtml+xml"/><item href="b.xhtml" id="b" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="a"/><itemref idref="b"/></spine></package>',
      ),
      "toc.ncx": strToU8(
        '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><navMap>' +
          '<navPoint id="first"><navLabel><text>The last train</text></navLabel><content src="a.xhtml"/></navPoint>' +
          '<navPoint id="second"><navLabel><text>South</text></navLabel><content src="b.xhtml"/></navPoint>' +
          '</navMap></ncx>',
      ),
      "a.xhtml": strToU8(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>North</title></head><body><h1>The last train</h1>' +
          Array.from(
            { length: 80 },
            (_, n) =>
              "<p>Along the northern shore, the light was changing. The last train slipped into the station and came to a stop by the old footbridge. " +
              n +
              "</p>",
          ).join("") +
          "</body></html>",
      ),
      "b.xhtml": strToU8(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>South</title></head><body><h1>South</h1><p>A lighthouse in the distance.</p></body></html>',
      ),
    }),
  );
  const img = Buffer.from(
    await p.evaluate(
      () =>
        document.createElement("canvas").toDataURL("image/jpeg").split(",")[1],
    ),
    "base64",
  );
  const cbz = Buffer.from(zipSync({ "1.jpg": img, "2.jpg": img }));
  const pdf = await p.pdf();
  const fixtures = { epub, cbz, pdf };
  const mockServer = () => {
    window.isTauri = true;
    window.sent = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      transformCallback: () => 1,
      invoke: async (cmd, args) => {
        if (cmd === "api" && args.path.endsWith("/playlists"))
          return { results: [] };
        if (cmd === "check_update") return null;
        if (cmd === "api" && args.path === "/api/me/listening-stats") {
          const date = (n) => {
            const d = new Date();
            d.setDate(d.getDate() - n);
            return d.toLocaleDateString("sv-SE");
          };
          return {
            totalTime: 7200,
            days: { [date(0)]: 1200, [date(1)]: 2400, [date(4)]: 3600 },
            items: { epub: { timeListening: 7200 } },
            recentSessions: Array.from({ length: 6 }, (_, id) => ({
              id: String(id), libraryItemId: "epub", displayTitle: "North",
              updatedAt: Date.now() - id * 3600000, timeListening: 1200,
            })),
          };
        }
        if (cmd === "api" && args.path.startsWith("/api/me/stats/year/"))
          return { totalListeningTime: 3600, totalListeningSessions: 4, numBooksFinished: 1 };
        if (cmd === "connect" && localStorage.simulateOffline)
          return {
            offline: true,
            scope: "test",
            username: "Alex",
            server: "https://example.invalid",
            media: location.origin,
            libraries: [
              { id: "offline", name: "On this PC", mediaType: "book" },
            ],
          };
        if (cmd === "connect")
          return {
            server: "https://example.invalid",
            media: location.origin,
            scope: "test",
            username: "Alex",
            download: true,
            libraries: [
              { id: "shelf", name: "Books", mediaType: "book" },
              { id: "second", name: "Audiobooks", mediaType: "book" },
              { id: "pod", name: "Shows", mediaType: "podcast" },
            ],
            initialUser: {
              username: "Alex",
              mediaProgress: [
                { libraryItemId: "epub", currentTime: 42, duration: 200 },
              ],
            },
          };
        if (cmd === "catalog" && args.id === "pod")
          return {
            total: 1,
            results: [
              {
                id: "show",
                mediaType: "podcast",
                media: {
                  metadata: { title: "Show" },
                  episodes: [{ id: "ep1", title: "Episode", duration: 20 }],
                },
              },
            ],
          };
        if (cmd === "catalog" && args.id === "second")
          return {
            total: 2,
            results: [
              {
                id: "audio",
                mediaType: "book",
                media: { metadata: { title: "Speech" }, numTracks: 1 },
              },
              {
                id: "pdf",
                mediaType: "book",
                media: { metadata: { title: "Paper" }, ebookFormat: "pdf" },
              },
            ],
          };
        if (cmd === "catalog")
          return {
            total: 2,
            results: ["epub", "cbz"].map((id, n) => ({
              id,
              mediaType: "book",
              media: {
                ebookFormat: id,
                duration: n ? 0 : 200,
                metadata: {
                  title: n && navigator.userAgent.includes("SonoraAndroid")
                    ? "Beyond the Coast — The Lighthouse at the End of the Northern Passage"
                    : ["North", "Beyond"][n],
                  authorName: "Anna Hill",
                  seriesName: "Coast #" + (n + 1),
                },
              },
            })),
          };
        if (cmd === "api" && args.method === "PATCH")
          window.sent.push([args.path, args.body]);
        return [];
      },
    };
  };
  await p.addInitScript(mockServer);
  await p.route("**/api/items/*/cover", (r) =>
    r.fulfill({ body: img, contentType: "image/jpeg" }),
  );
  let requests = 0;
  await p.route("**/api/items/*/ebook", (r) => {
    requests++;
    return r.fulfill({ body: fixtures[r.request().url().split("/").at(-2)] });
  });
  const csp = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")).app
    .security.csp;
  await p.route(srv.resolvedUrls.local[0], async (r) =>
    r.fulfill({
      contentType: "text/html",
      body: readFileSync("dist/index.html"),
      headers: { "Content-Security-Policy": csp },
    }),
  );
  await p.goto(srv.resolvedUrls.local[0]);
  const click = (selector) => p.locator(selector).first().click();
  await click("nav button:has-text('Podcasts')");
  assert.equal(
    await p
      .locator("main .card .meta strong")
      .allTextContents()
      .then((x) => x.join()),
    "Show",
  );
  await click("nav button:has-text('All audiobooks')");
  assert.equal(await p.locator("nav select").count(), 0);
  assert.deepEqual(
    (await p.locator("main .card .meta strong").allTextContents()).sort(),
    ["North", "Speech"],
  );
  await click("nav button:text-is('Books')");
  await p.locator(".bookTile").first().waitFor();
  assert.equal(await p.locator(".bookHub h1").count(), 0);
  await p.waitForTimeout(350);
  assert.equal(await p.locator(".bookTile .lucide-headphones").count(), 0);
  await shot("home");
  await click("nav button:has-text('Statistics')");
  await p.locator(".activity-grid").waitFor();
  assert.deepEqual(await p.locator(".account-totals b").allTextContents(), ["1", "3", "120"]);
  assert.equal(await p.locator(".activity-grid button").count(), 365);
  await click(".recent-sessions button");
  assert.equal(await p.locator(".recent-sessions small").count(), 6);
  await click(".year-review button");
  await p.locator(".review-grid").waitFor();
  await shot("account-stats");
  await click("nav button:has-text('Series')");
  await p.locator(".seriesTile").waitFor();
  assert.equal(await p.locator(".volumeStack img").count(), 2);
  await p.waitForFunction(() =>
    [...document.querySelectorAll(".volumeStack img")].every(
      (i) => i.naturalWidth > 0,
    ),
  );
  await p.locator(".volumeStack img").first().dispatchEvent("error");
  await p.waitForFunction(
    () => document.querySelectorAll(".volumeStack img").length === 1,
  );
  assert.match(await p.locator(".volumeStack img").getAttribute("src"), /cbz/);
  await click(".seriesTile");
  await p.locator(".bookGrid .bookTile").first().waitFor();
  assert.deepEqual(await p.locator(".bookGrid .bookTile b").allTextContents(), [
    "North",
    "Beyond",
  ]);
  assert.equal(
    await p.locator("nav button:has-text('Narrators'),.bookTabs").count(),
    0,
  );
  await click("nav button:has-text('Authors')");
  await click(".bookGroups button:has-text('Anna Hill')");
  await p.locator(".bookGrid .bookTile").first().waitFor();
  assert.equal(await p.locator(".bookGrid .bookTile").count(), 2);
  await click("header [aria-label='Go back']");
  await p.locator(".bookGroups").waitFor();
  await p.locator("header input").fill("Speech");
  await p.locator(".bookHub h1:has-text('Search')").waitFor();
  assert.equal(await p.locator(".bookTile,.card").count(), 0);
  await click(".media-switch button:has-text('Audiobooks')");
  await p.locator("nav button:has-text('Narrators')").waitFor();
  assert.equal(await p.locator(".bookHub").count(), 0);
  assert.equal(await p.locator("header input").inputValue(), "");
  await click(".media-switch button:text-is('Books')");
  await click(".bookTile:has-text('North')");
  await p.locator(".bookLists input").fill("Road trip");
  await p.locator(".bookLists input").press("Enter");
  await p
    .locator(".bookLists label")
    .getByText("Road trip")
    .or(p.locator(".bookLists label:has-text('Road trip')"))
    .first()
    .waitFor();
  await click(".bookActions [title='Download']");
  await p.locator(".bookActions [title='Remove download']").waitFor();
  await click(".bookActions .primary");
  await p.locator(".bookFooter").waitFor();
  assert.equal(
    await p.evaluate(() =>
      document
        .querySelector("foliate-view")
        .renderer.getContents()[0]
        .doc.defaultView.frameElement.sandbox.contains("allow-scripts"),
    ),
    false,
  );
  const pos = () =>
    p.evaluate(() =>
      JSON.parse(
        localStorage[
          Object.keys(localStorage).find((k) => k.startsWith("reading:"))
        ],
      ),
    );
  const first = await pos();
  assert.equal(await p.evaluate(() =>
    document.querySelector("foliate-view").book.toc[0].subitems), null);
  const indicator = p.locator(".bookFooter span").first();
  await p.waitForFunction(() =>
    document.querySelector(".bookFooter span").textContent.startsWith("9 min"),
  );
  assert.match(await indicator.innerText(), /in chapter/);
  const footer = p.locator(".bookFooter");
  const footerStyle = () => footer.evaluate((el) => {
    const { color, backgroundColor, transform } = getComputedStyle(el);
    return { color, backgroundColor, transform };
  });
  const resting = await footerStyle();
  await footer.hover();
  await p.mouse.down();
  await p.waitForTimeout(200);
  assert.deepEqual(await footerStyle(), resting);
  await p.mouse.up();
  assert.deepEqual(await footerStyle(), resting);
  assert.match(await indicator.innerText(), /in book/);
  await click(".bookFooter");
  assert.match(await indicator.innerText(), /Page ≈ 1 \/ 9/);
  for (let i = 0; i < 3; i++) await click(".bookFooter");
  assert.match(await indicator.innerText(), /in chapter/);
  assert.equal(first.cfi, (await pos()).cfi);

  await p.keyboard.press("ArrowRight");
  await p.waitForFunction(
    (cfi) =>
      JSON.parse(
        localStorage[
          Object.keys(localStorage).find((k) => k.startsWith("reading:"))
        ],
      ).cfi !== cfi,
    first.cfi,
  );
  await shot("reading");
  await p.waitForTimeout(300);
  await p.mouse.click(640, 380);
  await click(".readerTop [title='Bookmark']");
  await p.evaluate(() => {
    const doc = document
      .querySelector("foliate-view")
      .renderer.getContents()[0].doc;
    const range = doc.createRange();
    range.selectNodeContents(doc.querySelectorAll("p")[13]);
    const selection = doc.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });

  await click('.readerSelection button[title="Look up"]');
  await click('.wordActions button:has-text("Vocabulary")');
  await p.locator(".readerPanel input[type=file]").setInputFiles({
    name: "words.tsv",
    mimeType: "text/plain",
    buffer: Buffer.from("train\trail vehicle"),
  });
  await p.getByText("1 entry", { exact: true }).waitFor();
  await click(".readerPanel button[aria-label=Close]");
  await p.evaluate(() => {
    const doc = document
      .querySelector("foliate-view")
      .renderer.getContents()[0].doc;
    const r = doc.createRange();
    r.selectNodeContents(doc.querySelectorAll("p")[13]);
    doc.getSelection().removeAllRanges();
    doc.getSelection().addRange(r);
  });
  await click(".readerSelection button");
  await p.evaluate(() =>
    document
      .querySelector("foliate-view")
      .renderer.getContents()[0]
      .doc.getSelection()
      .removeAllRanges(),
  );
  assert.equal((await pos()).marks.length, 2);
  await click(".readerTop [title='Appearance']");
  await click(".paperSample:nth-child(2)");
  await p.locator(".readerPanel input[type=range]").first().press("ArrowRight");
  await p.waitForTimeout(300);
  assert.equal(await p.locator(".readerLoad").count(), 0);

  await click(".paperSample[aria-label=Sage]");
  await p.waitForTimeout(300);
  await shot("settings");
  await click('.readingOptions button:has-text("Page colors")');
  await p.waitForTimeout(180);
  await shot("palette");
  await click(".subBack");
  await click('.readingOptions button:has-text("Reading profiles")');
  await p.locator(".readerPanel form input").fill("Evening");
  await p.locator(".readerPanel form input").press("Enter");
  await click('.readerPanel button:has-text("Compact")');
  await click('.readingOptions button:has-text("Reading profiles")');
  await click('.readerPanel button:has-text("Evening")');
  assert.equal(
    await p
      .locator(".paperSample[aria-label=Sage]")
      .getAttribute("aria-pressed"),
    "true",
  );

  await click(".readingTabs button:has-text('Layout')");
  const justify = p.getByRole("switch", { name: "Justify text" });
  await justify.check();
  assert.equal(
    await p.evaluate(() => JSON.parse(localStorage["reader:test"]).justify),
    true,
  );
  await click(".readingTabs button:has-text('Controls')");
  await p.getByRole("switch", { name: "Right to left" }).waitFor();
  await click(".readingTabs button:has-text('Layout')");
  assert(await justify.isChecked());
  await justify.uncheck();
  await click(".readerPanel button");

  await click('.readerTop [title="Reading tools"]');
  assert.equal(await p.locator(".readerPanel").getByRole("button", { name: /^(Back|Forward)$/ }).count(), 0);
  await click('.readerPanel button:has-text("Page overview")');
  await p.locator(".pageGrid foliate-view").first().waitFor();
  await p.waitForTimeout(650);
  await shot("preview");
  await click(".readerPanel button");
  await click(".readerTop [title='Search in book']");

  await p.locator(".readerPanel form input").fill("lighthouse");
  await p.getByRole("switch", { name: "Only up to this page" }).check();
  await p.getByText("No results", { exact: true }).waitFor();
  await p.getByRole("switch", { name: "Only up to this page" }).uncheck();
  await click(".readerRow");
  await p.waitForFunction(
    () =>
      document.querySelector("foliate-view").lastLocation.section.current === 1,
  );
  await p.keyboard.press("Escape");
  await p.locator(".bookReader").waitFor({ state: "detached" });
  assert.equal((await pos()).marks.length, 2);
  assert.ok(
    (await p.evaluate(() => window.sent)).some(
      (x) =>
        x[0] === "/api/me/progress/epub" &&
        x[1].ebookLocation &&
        Object.keys(x[1]).sort().join() === "ebookLocation,ebookProgress",
    ),
  );
  await p.setViewportSize({ width: 390, height: 820 });
  await p.context().setOffline(true);
  await click(".resumeBook");
  await p.locator(".bookFooter").waitFor();
  assert.equal(
    await p.evaluate(
      () => document.querySelector("foliate-view").lastLocation.section.current,
    ),
    1,
  );
  assert.equal(requests, 1);
  await p.keyboard.press("Escape");
  await p.locator(".bookReader").waitFor({ state: "detached" });
  assert.equal((await pos()).dirty, true);
  await p.context().setOffline(false);
  await p.waitForFunction(
    () =>
      !JSON.parse(
        localStorage[
          Object.keys(localStorage).find((k) => k.startsWith("reading:"))
        ],
      ).dirty,
  );
  await shot("phone");
  // Exercise an unresponsive book download without waiting 45 seconds.
  await p.evaluate(() => {
    const schedule = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay === 45000) {
        window.setTimeout = schedule;
        return schedule(fn, 200, ...args);
      }
      return schedule(fn, delay, ...args);
    };
  });
  await p.route("**/api/items/cbz/ebook", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.abort().catch(() => {});
  }, { times: 1 });
  for (const name of ["Beyond", "Paper"]) {
    await click(".bookTile:has-text('" + name + "')");
    await click(".bookActions .primary");
    if (name === "Beyond") await click('.readerLoad button:has-text("Try again")');
    await p.locator(".bookFooter").waitFor();
    if (name === "Beyond") {
      await p.locator(".comicFrame img").first().waitFor();
      await p.mouse.click(195, 380);
      await click(".readerTop [title='Appearance']");
      await click(".readingTabs button:has-text('Layout')");
      await p.getByRole("switch", { name: "Vertical strip" }).check();
      await p.locator(".comicViewport [data-i='1']").waitFor();
      await p.getByRole("switch", { name: "Vertical strip" }).uncheck();
      await click(".readerPanel button");
    }
    await p.keyboard.press("Escape");
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  // The last successfully opened book survives a reload without a manual download.
  await p.reload();
  await click("nav button:text-is('Books')");
  await click(".bookTile:has-text('Paper')");
  await p.locator(".bookActions [title='Download']").waitFor();
  await click(".bookActions .primary");
  await p.locator(".bookFooter").waitFor();
  assert.equal(requests, 3);
  await p.keyboard.press("Escape");
  await p.locator(".bookReader").waitFor({ state: "detached" });
  await p.evaluate(() => localStorage.setItem("language", "de"));
  await p.reload();
  await click("nav button:text-is('Bücher')");
  await click("nav button:has-text('Sammlungen')");
  await click(".bookGroups button:has-text('Road trip')");
  await p.locator(".bookGrid .bookTile").first().waitFor();
  assert.equal(await p.locator(".bookGrid .bookTile").count(), 1);
  await p.evaluate(() => {
    localStorage.simulateOffline = "1";
    localStorage.language = "en";
  });
  await p.reload();
  await click("nav button:has-text('Home')");
  await click(".resumeBook");
  await p.locator(".bookFooter").waitFor();
  assert.equal(
    await p.evaluate(
      () => document.querySelector("foliate-view").lastLocation.section.current,
    ),
    1,
  );
  assert.equal(requests, 3);
  await p.evaluate(() => {
    localStorage.removeItem("simulateOffline");
  });
  await p.setViewportSize({ width: 390, height: 820 });
  await p.addInitScript(() =>
    Object.defineProperty(navigator, "userAgent", {
      value: "Android SonoraAndroid",
    }),
  );
  await p.reload();
  await p.locator(".bookTile").first().waitFor();
  assert.equal(await p.locator(".bookHub h1").count(), 0);
  const picker = p.locator("header .mode-picker");
  assert.equal(await picker.locator("[aria-pressed=true]").getAttribute("aria-label"), "Books");
  await picker.getByRole("button", { name: "Audiobooks" }).click();
  await p.locator("main .hero").waitFor();
  assert.equal(await p.locator("main .hero").getByText("Read").count(), 0);
  assert.equal(await p.locator(".card .meta strong svg").count(), 0);
  for (const width of [320, 360, 390]) {
    await p.setViewportSize({ width, height: 820 });
    const resume = p.locator(".hero .actions .primary");
    assert.equal(await resume.innerText(), "Resume");
    assert.ok(await resume.evaluate((b) => b.scrollWidth <= b.clientWidth &&
      b.getBoundingClientRect().right <= innerWidth));
    assert.ok(await picker.isVisible());
    assert.ok(await p.locator("header .search input").evaluate((e) => e.clientWidth >= 54));
    if (width === 360 && process.env.SONORA_PREVIEW) {
      await p.mouse.move(0, 0);
      await p.waitForTimeout(350);
      await shot("resume");
    }
  }
  assert.equal(await picker.locator("[aria-pressed=true]").getAttribute("aria-label"), "Audiobooks");
  await p.setViewportSize({ width: 360, height: 820 });
  await picker.getByRole("button", { name: "Books", exact: true }).click();
  await click(".dock button:has-text('More')");
  await click("nav button:has-text('Statistics')");
  await p.locator(".activity-grid").waitFor();
  assert.ok(await p.locator(".stats").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await shot("account-stats-mobile");
  await click(".dock button:has-text('Home')");
  if (process.env.SONORA_PREVIEW) {
    await p.mouse.move(0, 0);
    await p.waitForTimeout(300);
    await p.locator("header").screenshot({
      path: join(process.env.SONORA_PREVIEW, "books-ebook-switch.jpg"),
    });
  }
  await p.setViewportSize({ width: 390, height: 820 });
  await p.locator(".bookTile").first().waitFor();
  assert.equal(await picker.locator("[aria-pressed=true]").getAttribute("aria-label"), "Books");
  await p.locator("header input").fill("Coast");
  await click('.bookLayout [aria-label="List view"]');
  await p.locator(".bookList .bookTile").first().waitFor();
  await p.locator(".bookSort select").selectOption("author");
  for (const width of [320, 360, 390]) {
    await p.setViewportSize({ width, height: 820 });
    const title = p.locator(".bookList b:has-text('Northern Passage')");
    await title.waitFor();
    assert.ok(await title.evaluate((el) =>
      el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight &&
      el.getBoundingClientRect().right <= innerWidth && el.clientHeight > 30));
    assert.ok(await p.locator(".bookSort").evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (width === 360 && process.env.SONORA_PREVIEW) {
      await p.mouse.move(0, 0);
      await p.waitForTimeout(300);
      await shot("list");
    }
  }
  await click(".bookList .bookTile:has-text('Northern Passage')");
  const detail = p.locator(".bookDetail[open]");
  for (const width of [320, 360, 390]) {
    await p.setViewportSize({ width, height: 760 });
    await detail.waitFor();
    assert.ok(await detail.evaluate((d) => d.scrollWidth <= d.clientWidth &&
      d.querySelector("form button").getBoundingClientRect().right <= d.getBoundingClientRect().right));
    if (width === 360) await shot("detail");
  }
  await click('.bookDetail [aria-label="Close"]');
  await click('.bookLayout [aria-label="Grid view"]');
  assert.equal(await p.locator(".bookList").count(), 0);
  assert.equal(await p.locator(".bookSort select").inputValue(), "author");
  await click('.bookLayout [aria-label="List view"]');
  await click('header [aria-label="Clear search"]');
  await click(".dock button:has-text('Downloads')");
  await p.locator(".bookList .bookTile:has-text('North')").waitFor();
  assert.equal(await p.locator(".bookGrid .bookTile").count(), 1);
  await click(".bookTile:has-text('North')");
  await click(".bookActions .primary");
  await p.locator(".bookFooter").waitFor();
  await p.mouse.click(195, 385);
  await click(".readerTop [title='Contents']");
  await p.locator(".readerPanel .readerRow:has-text('The last train')").waitFor();
  await shot("chapters");
  await click(".readerPanel button");
  await click(".readerTop [title='Appearance']");
  const tabs = p.locator(".readingTabs");
  const y = (await tabs.boundingBox()).y;
  for (const name of ["Layout", "Controls", "Text"]) {
    await tabs.getByRole("button", { name }).click();
    await p.waitForTimeout(250);
    await shot("android-" + name);
    if (name === "Controls") {
      await p.getByLabel("Status bar").selectOption("1");
      const beside = p.getByRole("switch", { name: "Clock beside camera" });
      assert.ok(await beside.isChecked());
      await beside.uncheck();
      assert.equal(await p.locator(".bookReader").getAttribute("data-clock-below"), "true");
      await beside.check();
    }

    assert(Math.abs((await tabs.boundingBox()).y - y) < 1);
    assert(
      await p
        .locator(".readerPanel")
        .evaluate((el) => el.clientHeight === el.scrollHeight),
    );
  }

  await click(".readerPanel button");
  await p.mouse.click(195, 380);
  await p.locator(".readerClock").waitFor();
  await p.keyboard.press("ArrowLeft");
  await p.waitForTimeout(700);
  await shot("clock");
  await click(".bookFooter");
  await shot("bookTime");
  await click(".bookFooter");
  await shot("pageNumber");
  assert.match(await indicator.innerText(), /Page ≈/);

  // Keep the bulk of a large EPUB unavailable until the first page is readable.
  const large = Buffer.from(zipSync({
    ...unzipSync(epub),
    "illustrations.bin": [new Uint8Array(14_500_000), { level: 0 }],
  }));
  const cold = await browser.newPage();
  cold.setDefaultTimeout(5000);
  await cold.addInitScript(mockServer);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let bytes = 0;
  await cold.route("**/api/items/*/ebook", async (route) => {
    const header = route.request().headers().range || "";
    const match = /^bytes=(\d+)-(\d+)$/.exec(header);
    if (!match) return route.abort();
    const from = Number(match[1]), to = Number(match[2]);
    if (from && to < large.length - 1) await gate;
    else await new Promise((resolve) => setTimeout(resolve, 160));
    bytes += to - from + 1;
    await route.fulfill({
      status: 206,
      headers: { "Content-Range": `bytes ${from}-${to}/${large.length}` },
      body: large.subarray(from, to + 1),
    }).catch(() => {});
  });
  await cold.goto(srv.resolvedUrls.local[0]);
  await cold.locator("nav button:text-is('Books')").click();
  await cold.locator(".bookTile:has-text('North')").first().click();
  const before = Date.now();
  await cold.locator(".bookActions .primary").click();
  try {
    await cold.locator(".bookFooter").waitFor();
    assert.ok(bytes > 0 && bytes < 512 * 1024);
    console.log("EPUB first page:", bytes, "bytes in", Date.now() - before, "ms");
    release();
    await cold.evaluate(async (size) => {
      const db = await new Promise((resolve) => {
        const request = indexedDB.open("sonora-reader-v1");
        request.onsuccess = () => resolve(request.result);
      });
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          const cached = await new Promise((resolve, reject) => {
            const request = db.transaction("books").objectStore("books").get("recent-reader-file");
            request.onsuccess = () => resolve(request.result?.blob.size);
            request.onerror = () => reject(request.error);
          });
          if (cached === size) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        throw Error("Background EPUB cache did not complete");
      } finally {
        db.close();
      }
    }, large.length);
    assert.equal(bytes, large.length);
    await cold.reload();
    await cold.locator("nav button:text-is('Books')").click();
    await cold.locator(".resumeBook").click();
    await cold.locator(".bookFooter").waitFor();
    assert.equal(bytes, large.length);
  } finally {
    release();
    await cold.close();
  }
  const phone = await browser.newPage({
    hasTouch: true,
    isMobile: true,
    userAgent: "Android SonoraAndroid",
    viewport: { width: 360, height: 780 },
  });
  phone.setDefaultTimeout(4500);
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.addInitScript(mockServer);
  // A long linked contents section immediately before a chapter.
  const phoneFiles = unzipSync(epub);
  const links = Array.from({ length: 282 }, (_, i) =>
    `<p><a href="b.xhtml">Chapter ${i + 1}</a></p>`).join("");
  phoneFiles["b.xhtml"] = phoneFiles["a.xhtml"];
  phoneFiles["a.xhtml"] = strToU8(
    new TextDecoder().decode(phoneFiles["a.xhtml"]).replace("</body>", links + "</body>"),
  );
  const phoneBook = Buffer.from(zipSync(phoneFiles));
  await phone.route("**/api/items/*/ebook", (route) => route.fulfill({ body: phoneBook }));
  await phone.goto(srv.resolvedUrls.local[0]);
  await phone.locator(".mode-picker [aria-label=Books]").tap();
  await phone.locator(".bookTile:has-text('North')").first().tap();
  await phone.locator(".bookActions .primary").tap();
  await phone.locator(".bookFooter").waitFor();
  await phone.waitForTimeout(450);
  const pageNumber = () => phone.evaluate(() => document.querySelector("foliate-view").renderer.page);
  const start = await pageNumber();
  const tap = async (x) => {
    await phone.touchscreen.tap(x, 370);
    await phone.waitForTimeout(300);
  };
  // A plain tap used to start a second section load in the swipe handler,
  // leaving the paginator locked for the rest of the session.
  await phone.evaluate(async () => {
    const view = document.querySelector("foliate-view");
    await view.goTo(1);
    const contents = view.book.sections[0];
    const load = contents.load.bind(contents);
    window.contentsLoads = 0;
    contents.load = async (...args) => {
      window.contentsLoads++;
      await new Promise(resolve => setTimeout(resolve, 60));
      return load(...args);
    };
  });
  const section = () => phone.evaluate(() =>
    document.querySelector("foliate-view").lastLocation.section.current);
  await phone.waitForTimeout(300);
  await tap(5);
  assert.equal(await section(), 0);
  assert.equal(await phone.evaluate(() => window.contentsLoads), 1, "one contents load per tap");
  await tap(355);
  assert.equal(await section(), 1);
  await tap(355);
  assert.equal(await pageNumber(), start + 1);
  await tap(5);
  await tap(5);
  assert.equal(await section(), 0);
  assert.equal(await phone.evaluate(() => window.contentsLoads), 2);
  // Follow a real contents link and make sure page turns still work afterwards.
  const linkPoint = await phone.evaluate(() => {
    const { doc } = document.querySelector("foliate-view").renderer.getContents()[0];
    const frame = doc.defaultView.frameElement.getBoundingClientRect();
    for (const link of doc.links) {
      const rect = link.getBoundingClientRect();
      const x = frame.left + rect.x + rect.width / 2;
      const y = frame.top + rect.y + rect.height / 2;
      if (x > 12 && x < innerWidth - 12 && y > 80 && y < innerHeight - 80)
        return { x, y };
    }
  });
  assert.ok(linkPoint, "last contents page has a visible link");
  await phone.touchscreen.tap(linkPoint.x, linkPoint.y);
  await phone.waitForFunction(() =>
    document.querySelector("foliate-view").lastLocation.section.current === 1);
  await phone.waitForTimeout(300);
  await tap(355);
  assert.equal(await pageNumber(), start + 1);
  await phone.evaluate(() => document.querySelector("foliate-view").goTo(0));
  await phone.waitForTimeout(300);
  if (process.env.SONORA_PREVIEW)
    await phone.screenshot({path: join(process.env.SONORA_PREVIEW, "default.png")});
  // Repeated taps next to the bezel can land on the outer document after
  // pagination, even though elementFromPoint still returns the reader.
  for (const [x, offset] of [[355, 1], [355, 2], [355, 3], [1, 2], [1, 1], [1, 0]]) {
    await tap(x);
    assert.equal(await pageNumber(), start + offset, `edge tap at ${x}`);
  }
  await tap(250);
  assert.equal(await pageNumber(), start + 1);
  await tap(105);
  assert.equal(await pageNumber(), start);
  // A full-page illustration must obey the same tap zones as text.
  await phone.evaluate(() => {
    const doc = document.querySelector("foliate-view").renderer.getContents()[0].doc;
    const cover = doc.createElement("img");
    cover.id = "test-cover";
    cover.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='600'/%3E";
    cover.style.cssText = "position:absolute;inset:0;width:300px;height:600px;z-index:10";
    doc.body.append(cover);
  });
  await tap(180);
  await phone.locator(".readerTop").waitFor();
  assert.equal(await phone.locator(".readerImage").count(), 0);
  assert.equal(await pageNumber(), start);
  await tap(180);
  await tap(290);
  assert.equal(await pageNumber(), start + 1);
  await tap(180);
  await phone.locator(".readerTop [title='Appearance']").tap();
  await phone.getByText("Reading profiles", {exact:true}).tap();
  await phone.getByText("Classic", {exact:true}).tap();
  await phone.locator(".readerPanel button").first().tap();
  await tap(180);
  await phone.locator(".readerClock").waitFor();
  await phone.waitForTimeout(500);
  if (process.env.SONORA_PREVIEW)
    await phone.screenshot({path: join(process.env.SONORA_PREVIEW, "classic.png")});
  await phone.evaluate(() => document.documentElement.style.setProperty("--camera-top", "36px"));
  const top = async (selector) => (await phone.locator(selector).boundingBox()).y;
  assert.equal(await top(".bookReader"), 0);
  assert.ok(await top(".readerClock") < 36);
  assert.ok(await top(".bookPage") >= 36);
  await phone.evaluate(() => document.documentElement.style.setProperty("--clock-offset", "36px"));
  assert.ok(await top(".readerClock") >= 36);
  assert.ok(await top(".bookPage") > await top(".readerClock"));
  const phoneFooter = phone.locator(".bookFooter");
  const ink = await phoneFooter.evaluate((el) => getComputedStyle(el).color);
  await phoneFooter.tap();
  await phone.waitForTimeout(200);
  assert.equal(await phoneFooter.evaluate((el) => getComputedStyle(el).color), ink);
  await phone.close();
  assert.deepEqual(errors, []);
  console.log(
    "Books passed: EPUB paging, sandbox, search, paper theme, bookmark, offline resume, progress, phone, CBZ and PDF",
  );
} catch (e) {
  await shot("error");
  console.log((await p.locator("body").innerText()).slice(-400));
  throw e;
} finally {
  await browser.close();
  await srv.close();
}
