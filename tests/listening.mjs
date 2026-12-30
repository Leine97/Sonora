import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, watch: null },
});
await server.listen();
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--mute-audio"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(server.resolvedUrls.local[0]);
  const enter = async () => {
    await page.getByText("Explore the sample library").click();
    await page.locator(".hero").waitFor();
  };
  await enter();
  const state = await page.evaluate(async () => {
    const { options, rewind, atNight, Bookmarks, restoreQueue, seriesNext } =
      await import("/src/listening.ts");
    const { player: p } = await import("/src/player.ts");
    const { downloads: cache } = await import("/src/downloads.ts");
    const defaults = [
      rewind(86400000),
      options.cleanup,
      options.autoNext,
      options.boost,
      options.limit,
      options.wifi,
      options.charging,
      options.retries,
    ];
    Object.assign(options, { rewind: true, medium: 14, night: true });
    const delays = [29000, 30000, 300000, 3600000].map(rewind);
    const night = [21, 22, 0, 6].map(atNight);
    Object.assign(options, { rewind: false, night: false });
    const books = ["a", "b", "c"].map((key) => ({
      key,
      id: key,
      duration: 3600,
      series: [{ name: "Saga" }],
      tracks: [0, 1, 2].map((n) => ({
        startOffset: n * 1200,
        duration: 1200,
        contentUrl: "/api/items/" + key + "/file/" + n,
      })),
    }));
    const d = {
      all: books,
      groups: { Series: [{ name: "Saga", books }] },
      progress: {
        b: { isFinished: true },
        c: { currentTime: 1490, lastUpdate: 25 },
      },
      marks: [],
    };
    const key = p.queueKey;
    p.queueKey = "temp-test";
    p.queue = [books[1], books[2]];
    p.saveQueue();
    const restored = restoreQueue(p.queueKey, d).map((b) => [
      b.key,
      d.progress[b.key].currentTime,
    ]);
    const auto = seriesNext(d, books[0]).key;
    p.offlineKeys = new Set(["c"]);
    p.queue = [];
    p.saveQueue();
    const preserved = JSON.parse(localStorage.getItem(p.queueKey));
    p.offlineKeys = undefined;
    p.queueKey = key;
    const offline = new Bookmarks({ scope: "test", offline: true });
    const a = { libraryItemId: "a", time: 5, title: "note" };
    const b = { libraryItemId: "b", time: 42, title: "before" };
    const c = { libraryItemId: "c", time: 10, title: "remove" };
    const calls = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        calls.push([cmd, args.method, args.path]);
      },
    };
    d.marks = [b, c];
    new Bookmarks({ scope: "test" }).merge(d);
    offline.merge(d);
    offline.change(d, a);
    offline.change(d, { ...b, title: "after" });
    offline.change(d, c, true);
    await offline.sync(d, () => true);
    const before = calls.length;
    const fresh = new Bookmarks({ scope: "test", offline: true });
    d.marks = [];
    fresh.merge(d);
    const local = d.marks.map((m) => m.title);
    const online = new Bookmarks({ scope: "test" });
    d.marks = [b, c];
    online.merge(d);
    await online.sync(d, () => true);
    await new Bookmarks({ scope: "test" }).sync(d, () => true);
    const original = cache.c;
    cache.c = { scope: "mock", download: true };
    cache.pause(true);
    cache.enqueue(books[0], 1300, "full", false, undefined, 2200);
    const travel = cache.jobs.map((j) => j.track.startOffset);
    cache.jobs = [];
    cache.saved.clear();
    cache.pause(false);
    cache.c = original;
    delete window.__TAURI_INTERNALS__;
    return {
      defaults,
      delays,
      night,
      restored,
      auto,
      preserved,
      before,
      local,
      calls,
      travel,
    };
  });
  assert.deepEqual(state, {
    defaults: [0, 0, false, 0, 0, false, false, 0],
    delays: [0, 3, 14, 30],
    night: [false, true, true, false],
    restored: [["c", 1490]],
    auto: "c",
    preserved: ["b"],
    before: 0,
    local: ["note", "after"],
    calls: [
      ["api", "POST", "/api/me/item/a/bookmark"],
      ["api", "PATCH", "/api/me/item/b/bookmark"],
      ["api", "DELETE", "/api/me/item/c/bookmark/10"],
    ],
    travel: [1200],
  });
  const text = (s) => page.getByText(s, { exact: true });
  const footer = (s) => page.locator('footer [aria-label="' + s + '"]');
  const nav = (s) => page.locator("nav").getByText(s, { exact: true });
  await nav("Series").click();
  await text("The Silent Earth").click();

  await page.locator('[aria-label="Add all to queue"]').click();
  await page.reload();
  await enter();
  await footer("Queue").click();
  await page.locator("aside").getByText("After the Signal").waitFor();
  await text("Clear queue").click();
  await text("Undo").click();
  await page.locator("aside").getByText("After the Signal").waitFor();
  await page.locator("aside [aria-label=Close]").click();
  await page.locator("header [aria-label=Settings]").click();
  await text("Show chapter progress").click();
  await text("Audio enhancements").click();
  await text("Voice clarity").click();
  await nav("Series").click();
  await text("The Silent Earth").click();
  await text("Continue series").click();
  await footer("Pause").click();
  await page.locator(".chapter-seek").waitFor();
  await footer("Sleep timer").click();
  await page
    .locator("aside")
    .getByText(/After 2 chapters/)
    .click();
  await footer("Chapters").click();
  await text("Position history").click();
  await page
    .locator("aside")
    .getByText(/Timer started/)
    .waitFor();
  await page.locator("aside [aria-label=Close]").click();
  await footer("Bookmarks").click();
  await page.getByPlaceholder("Bookmark name").fill("A note");
  await page.locator("aside form button").click();
  await page.locator("aside [aria-label='Rename bookmark']").first().click();
  await page.getByPlaceholder("Bookmark name").fill("New note");
  await page.locator("aside form button").click();
  await nav("Bookmarks").click();
  await page.getByPlaceholder("Search bookmarks").fill("New note");
  await page.locator("main").getByText("New note").waitFor();
  await nav("Statistics").click();
  await page.locator(".stats select").selectOption("30");
  assert.equal(await page.locator(".week i").count(), 30);
  await page.locator(".week button").last().click();
  await page.locator(".stats [aria-live]").waitFor();
  const playback = await page.evaluate(async () => {
    const { player: p } = await import("/src/player.ts");
    const { options } = await import("/src/listening.ts");
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    p.queue = [];
    p.saveQueue();
    p.timer(0);
    options.autoNext = options.rewind = true;
    await p.seek(16, false);
    p.pausedAt = Date.now() - 40000;
    p.play();
    await wait(300);
    const at = p.time;
    p.timer(0.002);
    await wait(1300);
    const slept =
      !p.playing &&
      !p.sleep &&
      p.points.some((m) => m.reason === "Timer ended");
    await p.seek(p.duration - 0.35, true);
    for (let i = 0; i < 60 && p.book.key === "0"; i++) await wait(100);
    return { at, slept, next: p.book.key };
  });
  assert(playback.at >= 13 && playback.at < 15, JSON.stringify(playback));
  assert.equal(playback.slept, true);
  assert.equal(playback.next, "3");
  assert.deepEqual(errors, []);
  console.log(
    "Listening preferences, offline bookmarks, queue recovery, series, travel, timers, positions, statistics and audio UI passed",
  );
} finally {
  await browser.close();
  await server.close();
}
