import { chromium } from "playwright";
import { createServer } from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const audio = readFileSync("public/0.mp3");
const logs = [];
const uploaded = new Map();
let loseResponse = true;
let holdCatalog = false;
let remoteOne = {
  id: "mp_one",
  libraryItemId: "li_0",
  currentTime: 3,
  duration: 60.974,
  lastUpdate: 2,
};

let role = "admin",
  classic = false,
  redirectLogin = false,
  cookie = false,
  down = false;
const hls = mkdtempSync(join(tmpdir(), "sonora-hls-"));
execFileSync(
  "ffmpeg",
  [
    "-loglevel",
    "error",
    "-i",
    "public/0.mp3",
    "-c:a",
    "aac",
    "-hls_time",
    "6",
    "-hls_list_size",
    "0",
    "-hls_segment_filename",
    join(hls, "output-%d.ts"),
    join(hls, "output.m3u8"),
  ],
  { windowsHide: true },
);
const items = ["One", "Two"].map((title, i) => ({
  id: "li_" + i,
  mediaType: "book",
  media: {
    coverPath: "fixture.png",
    metadata: {
      title,
      authors: [{ name: "Alex" }],
      series: [{ name: "Test series", sequence: String(2 - i) }],
    },
    tracks: Array.from({ length: i ? 8 : 2 }, (_, n) => ({
      contentUrl: "/api/items/li_" + i + "/file/" + n,
      duration: 30.487,
      startOffset: n * 30.487,
    })),
    duration: i ? 243.896 : 60.974,
    chapters: i
      ? Array.from({ length: 8 }, (_, n) => ({
          start: n * 30.487,
          end: (n + 1) * 30.487,
          title: "Chapter " + n,
        }))
      : [
          { start: 0, end: 30.487, title: "First" },
          { start: 30.487, end: 60.974, title: "Second" },
        ],
  },
}));
const podcast = {
  id: "pod",
  mediaType: "podcast",
  media: {
    metadata: { title: "The Show", author: "Host" },
    episodes: [{ id: "ep1", title: "Episode One", duration: 30.487 }],
  },
};
let secondProgress = {
  id: "mp_two",
  libraryItemId: "li_1",
  currentTime: 12,
  duration: 243.896,
  lastUpdate: 1,
};
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0].slice(4);
  let data = "";
  for await (const part of req) data += part;
  logs.push({
    path,
    authorized: req.headers.authorization === "Bearer refreshed",
    body: path === "/login" ? null : JSON.parse(data || "null"),
  });
  const reply = (x) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(x));
  };
  if (down) {
    await delay(350);
    res.writeHead(503);
    return res.end();
  }
  if (path === "/login" && req.method === "GET" && redirectLogin) {
    res.writeHead(301, { Location: "/abs/login/" });
    return res.end("<title>Redirecting</title>");
  }
  if (path === "/login/")
    return res.end("<script src='/audiobookshelf/_nuxt/main.js'></script>");
  if (path === "/config/" || path === "/config/users/") {
    res.setHeader("Content-Type", "text/html");
    return res.end(
      "<script>if(localStorage.getItem('token')==='refreshed')fetch('/abs/classicOK')</script>",
    );
  }
  if (path === "/classicOK") {
    classic = true;
    return res.end("OK");
  }
  if (path === "/login" && req.method === "GET")
    return res.end("<html>/_next/</html>");
  if (path.startsWith("/settings/")) {
    cookie = req.headers.cookie?.includes("access_token=refreshed");
    res.setHeader("Content-Type", "text/html");
    return res.end("<h1>Test admin console</h1>");
  }
  if (path === "/login")
    return reply({ user: { accessToken: "expired", refreshToken: "test" } });
  if (path === "/auth/refresh" && req.headers["x-refresh-token"] === "test")
    return reply({ user: { accessToken: "refreshed", refreshToken: "test2" } });
  if (req.headers.authorization !== "Bearer refreshed") {
    res.writeHead(401);
    return res.end();
  }
  if (path.endsWith("/cover")) {
    res.setHeader("Content-Type", "image/png");
    if (req.url.endsWith("?raw=1")) logs.push({ path: "raw-art" });
    return res.end(readFileSync("src-tauri/icons/128x128.png"));
  }
  if (path === "/api/libraries")
    return reply({
      libraries: [
        { id: "lib", name: "Books", mediaType: "book" },
        { id: "podlib", name: "Podcasts", mediaType: "podcast" },
        { id: "large", name: "Large library", mediaType: "book" },
      ],
    });
  if (path === "/api/users")
    return reply({
      users: [
        { id: "one", username: "Listener", type: "user", isActive: true },
      ],
    });
  if (path === "/api/users/online")
    return reply({ usersOnline: [], openSessions: [] });
  if (path === "/api/backups") return reply({ backups: [] });
  if (path.endsWith("/download")) {
    res.setHeader("Content-Type", "audio/mpeg");
    return res.end(audio);
  }
  if (
    path === "/api/me/progress/mp_two/remove-from-continue-listening" &&
    req.method === "GET"
  ) {
    secondProgress.hideFromContinueListening = true;
    return reply({ mediaProgress: [secondProgress] });
  }
  if (path === "/api/me/progress/li_1" && req.method === "PATCH") {
    Object.assign(secondProgress, JSON.parse(data));
    return res.end("OK");
  }
  if (path === "/api/me/progress/mp_two" && req.method === "DELETE") {
    secondProgress = null;
    return res.end("OK");
  }
  if (path === "/api/session/local-all" && req.method === "POST") {
    const { deviceInfo, sessions } = JSON.parse(data);
    assert.equal(deviceInfo.clientName, "Sonora");
    const results = sessions.map((s) => {
      assert.equal(s.libraryItemId, "li_0");
      assert.equal(s.playMethod, 3);
      assert(s.timeListening > 0 && s.timeListening < 25);
      assert(s.startedAt <= s.updatedAt);
      uploaded.set(s.id, s);
      const progressSynced = s.updatedAt >= remoteOne.lastUpdate;
      if (progressSynced)
        remoteOne = {
          ...remoteOne,
          currentTime: s.currentTime,
          lastUpdate: s.updatedAt,
        };
      return { id: s.id, success: true, progressSynced };
    });
    if (loseResponse) {
      loseResponse = false;
      res.writeHead(503);
      return res.end();
    }
    return reply({ results });
  }
  if (path === "/api/me/listening-stats")
    return reply({
      totalTime: 7200,
      items: { li_0: { timeListening: 7200, mediaMetadata: { title: "One" } } },
      days: {},
    });
  if (path === "/api/me/item/li_0/bookmark") return reply(JSON.parse(data));
  if (path === "/api/me")
    return reply({
      username: "Test",
      type: role,
      permissions: { download: role === "admin" },
      mediaProgress: [remoteOne, ...(secondProgress ? [secondProgress] : [])],
    });
  if (path.endsWith("/filterdata"))
    return reply({
      authors: [{ name: "Alex" }],
      series: [{ name: "Test series" }],
      narrators: ["Smith, Sam", "Jo"],
    });
  if (path === "/api/libraries/large/items") {
    const page = Number(
      new URL(req.url, "http://localhost").searchParams.get("page"),
    );
    await delay(page ? 200 : 40);
    return reply({
      total: 2000,
      results: Array.from({ length: 500 }, (_, i) => ({
        id: "book_" + (page * 500 + i),
        mediaType: "book",
        addedAt: page * 500 + i,
        media: {
          duration: 600,
          metadata: {
            title: "Title " + (page * 500 + i),
            authorName: "Sample Author",
            narratorName: "Smith, Sam, Jo",
            seriesName: "Sample series #" + (page * 500 + i + 1),
            description: "Sample description. ".repeat(45),
          },
        },
      })),
    });
  }
  if (path.endsWith("/items")) {
    if (holdCatalog) await delay(4000);
    const list = path.includes("podlib") ? [podcast] : items;
    return reply({
      total: list.length,
      results: list.map((b) => ({
        ...b,
        media: {
          duration: b.media.duration,
          coverPath: b.media.coverPath,
          metadata: {
            title: b.media.metadata.title,
            authorName: "Alex",
            seriesName: b.media.metadata.series
              ?.map((s) => s.name + " #" + s.sequence)
              .join(", "),
          },
        },
      })),
    });
  }
  if (path.endsWith("batch/get"))
    return reply({
      libraryItems: [...items, podcast].filter((x) =>
        JSON.parse(data).libraryItemIds.includes(x.id),
      ),
    });
  if (
    !path.includes("/lib/") &&
    (path.endsWith("playlists") || path.endsWith("collections"))
  )
    return reply({ results: [] });
  if (path.endsWith("collections"))
    return reply({ results: [{ name: "Test collection", books: items }] });
  if (path.endsWith("playlists"))
    return reply({
      results: [{ name: "Test playlist", items: [{ libraryItemId: "li_0" }] }],
    });
  if (path.endsWith("/play/ep1"))
    return reply({
      id: "pod-session",
      duration: 30.487,
      currentTime: 3,
      audioTracks: [
        {
          startOffset: 0,
          duration: 30.487,
          contentUrl: "/hls/pod-session/output.m3u8",
        },
      ],
    });
  if (/^\/hls\/pod-session\/output(?:-\d+\.ts|\.m3u8)$/.test(path)) {
    res.setHeader(
      "Content-Type",
      path.endsWith("ts") ? "video/mp2t" : "application/vnd.apple.mpegurl",
    );
    return res.end(readFileSync(join(hls, path.split("/").pop())));
  }
  if (path === "/api/items/li_1/play")
    return reply({
      id: "long",
      currentTime: 0,
      duration: items[1].media.duration,
      audioTracks: items[1].media.tracks,
      chapters: items[1].media.chapters,
    });
  if (path.includes("/play"))
    return reply({
      id: "session",
      currentTime: 3,
      duration: 60.974,
      audioTracks: [0, 1].map((i) => ({
        startOffset: i * 30.487,
        duration: 30.487,
        contentUrl: "/api/items/li_0/file/" + i,
      })),
    });
  if (path.includes("/file/")) {
    const start = Number(req.headers.range?.match(/bytes=(\d+)/)?.[1] || 0);
    res.writeHead(206, {
      "Content-Type": "audio/mpeg",
      "Content-Length": audio.length - start,
      "Content-Range":
        "bytes " + start + "-" + (audio.length - 1) + "/" + audio.length,
      "Accept-Ranges": "bytes",
    });
    return res.end(audio.subarray(start));
  }
  res.end("OK");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const debug = createServer();
await new Promise((r) => debug.listen(0, "127.0.0.1", r));
const d = debug.address().port;
await new Promise((r) => debug.close(r));
const app = spawn("src-tauri/target/release/examples/fixture.exe", [], {
  windowsHide: true,
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: mkdtempSync(join(tmpdir(), "sonora-")),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=" + d + " --mute-audio",
  },
});
let page, browser;
try {
  for (let i = 0; i < 60 && !browser; i++) {
    await delay(200);
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + d);
    } catch {}
  }
  assert(browser, "WebView not found");
  const ctx = browser.contexts()[0];
  page = ctx.pages()[0] || (await ctx.waitForEvent("page", { timeout: 5000 }));
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.log(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().split("http")[0]);
  });
  const click = (t) => page.getByText(t, { exact: true }).first().click();
  const button = (t) =>
    page.getByRole("button", { name: t, exact: true }).last().click();
  await click("Explore the sample library");
  // The fixture uses a real WASAPI output at zero gain. No audio should be
  // submitted to WebView2, even for the built-in sample library.
  const nativeAudio = (payload) =>
    page.evaluate(
      (payload) =>
        window.__TAURI_INTERNALS__.invoke("windows_audio", { payload }),
      payload,
    );
  assert((await nativeAudio({ action: "outputs" })).length > 0);
  await button("Mini player");
  await button("Full player");
  await page.waitForFunction(() => window.innerWidth >= 940);
  await click("Resume");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 8.3,
  );
  assert.equal((await nativeAudio({ action: "status" })).state, "playing");
  await page.locator(".round").click();
  await button("Chapters");
  await page.locator("aside").getByText("Part two").click();
  await button("Bookmarks");
  await page.getByPlaceholder("Bookmark name").fill("Test mark");
  await page.locator("aside .primary").click();
  await page.getByText("Test mark").first().waitFor();
  await button("Close");
  await click("Series");
  await click("The Silent Earth");
  await click("Play all");
  await button("Queue");
  await page.locator("aside").getByText("After the Signal").waitFor();
  await click("Exit preview");
  console.log("Local preview, seek, bookmarks and queue passed");
  await page.locator("[type=url]").fill("http://127.0.0.1:" + port + "/abs");
  await page.locator("[name=username]").fill("test");
  await page.locator("[name=password]").fill("fake");
  await page.locator("[type=checkbox]").check();
  await click("Sign in");
  await page.locator("main .hero").waitFor();
  assert(!logs.some((l) => /collections/.test(l.path)));
  assert.equal(
    logs.filter((l) => l.path === "/api/me" && l.authorized).length,
    1,
  );
  const shelf = page
    .locator("main section")
    .filter({ has: page.getByText("In progress", { exact: false }) })
    .first();
  const second = shelf.locator(".card").filter({ hasText: "Two" });
  const menuClick = (name) =>
    page.getByRole("menuitem", { name, exact: true }).click();
  await second.click({ button: "right" });
  await menuClick("Remove from In Progress");
  await click("Undo");
  await second.waitFor();
  assert.equal(secondProgress.currentTime, 12);
  assert.equal(secondProgress.hideFromContinueListening, false);
  await second.click({ button: "right" });
  await menuClick("Remove from In Progress");
  await second.waitFor({ state: "detached" });
  assert.equal(secondProgress.currentTime, 12);
  assert(secondProgress.hideFromContinueListening);
  await button("Refresh library");
  await page.waitForFunction(
    () => !document.querySelector('[aria-label="Refresh library"]').disabled,
  );
  assert.equal(await second.count(), 0);
  await click("Statistics");
  await page.locator(".stats .rank").getByText("One").waitFor();
  assert.equal(await page.locator(".stats .rank b").textContent(), "2h 0m");
  await click("History");
  const historyTwo = page.locator(".card").filter({ hasText: "Two" });
  await historyTwo.click({ button: "right" });
  await menuClick("Reset progress");
  await page.locator("dialog").getByText("Cancel").click();
  assert.equal(secondProgress.currentTime, 12);
  await historyTwo.click({ button: "right" });
  await menuClick("Mark as listened");
  await historyTwo.getByText("Finished", { exact: true }).waitFor();
  assert(secondProgress.isFinished);
  await historyTwo.click({ button: "right" });
  await menuClick("Mark as unplayed");
  await page
    .locator("dialog")
    .getByRole("button", { name: "Reset progress" })
    .click();
  await historyTwo.waitFor({ state: "detached" });
  assert.equal(secondProgress, null);
  await click("Home");
  console.log(
    "Hide, refresh, preserved position, cancel, finish and clear progress passed",
  );
  // A slow first catalog request must not block a returning user.
  await delay(150);
  holdCatalog = true;
  remoteOne = { ...remoteOne, currentTime: 17, lastUpdate: Date.now() };
  const restarted = performance.now();
  await page.reload();
  await page.locator("main .hero").waitFor({ timeout: 3000 });
  assert(await page.locator("header .spin").count());
  const pct = await page
    .locator("main .hero .meter i")
    .evaluate((el) => parseFloat(el.style.width));
  assert(Math.abs(pct - 1700 / remoteOne.duration) < 0.1);
  console.log(
    "Warm shelf with updated progress while catalog delayed 4 seconds",
    Math.round(performance.now() - restarted),
    "ms",
  );
  holdCatalog = false;
  remoteOne = { ...remoteOne, currentTime: 3 };
  await page
    .locator("header .spin")
    .waitFor({ state: "detached", timeout: 6500 });
  assert.equal(await page.locator("nav select").count(), 0);
  assert(
    logs.filter((l) => l.path === "/api/libraries/large/items").length >= 4,
  );
  await click("All audiobooks");
  assert.match(await page.locator(".result-title").innerText(), /200[1-9]/);
  await click("Narrators");
  await page.getByText("Smith, Sam", { exact: true }).first().waitFor();
  await click("Home");
  await click("Resume");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 3.3,
  );
  await button("Expand artwork");
  await page.waitForFunction(
    () => document.querySelector(".original")?.naturalWidth === 128,
  );
  assert(logs.some((l) => l.path === "raw-art"));
  await button("Close artwork");
  await button("Next chapter or title");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 31,
  );
  await page.locator(".round").click();
  await click("Collections");
  await click("Test collection");
  await click("Playlists");
  await click("Test playlist");
  await click("Series");
  await click("Test series");
  assert.equal(
    await page.locator(".card .meta strong").first().innerText(),
    "Two",
  );
  await page.locator("header [aria-label=Settings]").click();
  await click("Server management");
  await click("Listener");
  await page.getByText("Scan library", { exact: true }).first().click();
  await page.getByText(/Scan requested/).waitFor();
  await click("Create backup");
  await page.getByText(/Backup requested/).waitFor();
  await page.locator(".tiles").getByText("Users", { exact: true }).click();
  for (let n = 0; n < 40 && !cookie; n++) await delay(100);
  assert(cookie, "Admin console did not receive access cookie");
  role = "user";
  await page
    .locator(".management")
    .getByText("Refresh", { exact: true })
    .click();
  await page.getByText(/no longer has administrator/).waitFor();
  role = "admin";
  redirectLogin = true;
  await page.locator(".tiles").getByText("General", { exact: true }).click();
  for (let n = 0; n < 40 && !classic; n++) await delay(100);
  assert(
    classic &&
      logs.some((l) => l.path === "/login/") &&
      logs.some((l) => l.path === "/config/"),
    "Redirected login should open classic General",
  );
  assert(!logs.some((l) => l.path === "/settings/general"));
  classic = false;
  await page.getByLabel("Web client version").selectOption("classic");
  await page.locator(".tiles").getByText("Users", { exact: true }).click();
  for (let n = 0; n < 40 && !classic; n++) await delay(100);
  assert(classic, "Classic client authentication failed");
  console.log(
    "Admin gate, scan, backup, modern and classic web consoles and revocation passed",
  );
  await click("All audiobooks");
  const plays = () => logs.filter((l) => /\/play(?:\/|$)/.test(l.path)).length;
  const priorPlays = plays();
  await button("Change layout");
  await page
    .locator(".row")
    .getByText("Two", { exact: true })
    .click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Download next 5 chapters" })
    .click();
  await button("Change layout");
  await page
    .locator("nav")
    .getByText(/Downloads/)
    .click();
  await page.getByText(/6 \/ 8 files/).waitFor();
  await click("Finish download");
  await page.getByText(/Downloaded/).waitFor();
  await button("Remove Two");
  await click("Remove files");
  await click("All audiobooks");
  await page.locator("header [aria-label=Settings]").click();
  await page.getByLabel("Language").selectOption("de");
  await page.getByRole("heading", { name: "Einstellungen" }).waitFor();
  await page.keyboard.press("Escape");
  const queryInput = page.locator(".search input");
  await queryInput.fill("One");
  await page
    .locator(".card .meta")
    .getByText("One", { exact: true })
    .click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "Ganzes Hörbuch herunterladen" })
    .click();
  assert.equal(await queryInput.inputValue(), "One");
  await page
    .locator("nav")
    .getByText(/Downloads/)
    .click();
  await page.getByText(/Heruntergeladen/).waitFor();
  assert.equal(plays(), priorPlays);
  console.log(
    "Right-click downloads from rows and search passed without playback",
  );
  await page.locator("header [aria-label=Einstellungen]").click();
  await page.getByLabel("Sprache").selectOption("en");
  await click("Change folder");
  await page
    .locator(".folder")
    .filter({ hasText: "Sonora Downloads" })
    .waitFor();
  await click("Use this folder");
  await page.getByText("Download folder updated.").waitFor();
  await button("Go back");
  const filecount = () =>
    logs.filter(
      (l) => l.path.includes("/file/") && !l.path.endsWith("download"),
    ).length;
  const streamed = filecount();
  await button("Play saved One");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 3.5,
  );
  assert.equal(streamed, filecount());
  console.log(
    "Five chapters, finish, remove, full book and local playback passed",
  );
  await page.locator("footer .round").click();
  down = true;
  await page.reload();
  await page.locator(".startup").waitFor();
  assert.equal(await page.locator(".welcome").count(), 0);
  await page.getByText("Offline · Reconnect").waitFor();
  // A failed retry used to erase the active folder until the next launch.
  const retries = logs.filter((l) => l.path === "/api/libraries").length;
  await button("Offline · Reconnect");
  await delay(850);
  assert(logs.filter((l) => l.path === "/api/libraries").length > retries);
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".saved-cover")).some(
      (img) => img.naturalWidth > 0,
    ),
  );
  const localArt = await page
    .locator(".saved-cover")
    .first()
    .evaluate(async (img) => {
      const enlarged = new Image();
      enlarged.src = img.src + "?raw=1";
      await enlarged.decode();
      return enlarged.naturalWidth === 128;
    });
  assert(localArt);
  console.log("Startup, offline artwork and failed reconnect passed");
  await button("Play saved One");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 4,
  );
  await button("Next chapter or title");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 31,
  );
  await delay(1100);
  await page.locator("footer .round").click();
  await button("Bookmarks");
  await page.getByPlaceholder("Bookmark name").fill("Offline place");
  await page.locator("aside .primary").click();
  await page.locator("aside").getByText("Offline place").waitFor();
  await button("Close");
  assert(!logs.some((l) => l.path.endsWith("/bookmark")));
  const queuedCount = () =>
    Object.keys(localStorage).filter((k) => k.includes(":listening:")).length;
  await page.waitForFunction(queuedCount);
  await page.reload();
  await page.getByText("Offline · Reconnect").waitFor();
  assert.equal(await page.evaluate(queuedCount), 1);
  await button("Play saved One");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 32,
  );
  const before = plays();
  down = false;
  await page
    .getByText("Offline · Reconnect")
    .waitFor({ state: "detached", timeout: 14000 });
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 34,
  );
  await page.locator("footer .round[aria-label=Pause]").click();
  assert.equal(plays(), before);
  assert.equal(filecount(), streamed);
  await page.waitForFunction(
    () => !Object.keys(localStorage).some((k) => k.includes(":listening:")),
    undefined,
    { timeout: 16000 },
  );
  assert.equal(uploaded.size, 2);
  assert(remoteOne.currentTime > 34);
  assert(
    logs.some(
      (l) =>
        l.path === "/api/me/item/li_0/bookmark" &&
        l.body?.title === "Offline place",
    ),
  );
  console.log("Offline bookmark synced on reconnect");
  assert(
    logs.filter((l) => l.path === "/api/session/local-all" && l.authorized)
      .length >= 2,
  );
  assert(
    !logs.some(
      (l) => l.path === "/api/me/progress/li_0" && l.body?.currentTime > 30,
    ),
  );
  console.log(
    "Offline history survived reload, automatic reconnect during playback and lost-response retry passed",
  );
  // A phone advanced this book while the PC was offline. The older session
  // should still count, but its position must not replace the phone's.
  down = true;
  await page.reload();
  await page.getByText("Offline · Reconnect").waitFor();
  await button("Play saved One");
  await delay(1700);
  await page.locator("footer .round[aria-label=Pause]").click();
  await page.waitForFunction(queuedCount);
  remoteOne = { ...remoteOne, currentTime: 51, lastUpdate: Date.now() + 1000 };
  down = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByText("Offline · Reconnect").waitFor({ state: "detached" });
  await page.waitForFunction(
    () =>
      !Object.keys(localStorage).some(
        (k) => k.includes(":listening:") || k.includes(":pending:li_0"),
      ),
  );
  assert.equal(uploaded.size, 3);
  assert.equal(remoteOne.currentTime, 51);
  assert(
    !logs.some(
      (l) => l.path === "/api/me/progress/li_0" && l.body?.currentTime > 30,
    ),
  );
  console.log(
    "Newer phone position preserved while offline listening time synced",
  );
  await page.locator("header [aria-label=Settings]").click();
  await page
    .locator(".folder")
    .filter({ hasText: "Sonora Downloads" })
    .waitFor();
  await click("Restore default");
  await click("Use this folder");
  await page.getByText("Download folder updated.").waitFor();
  console.log(
    "Custom download folder, migration, persistence and reset passed",
  );
  await page.getByLabel("Automatic downloads").selectOption("five");
  await page.getByLabel("Preload the next queued title").check();
  await button("Go back");
  await click("All audiobooks");
  await page.locator(".card .meta").getByText("Two", { exact: true }).click();
  await button("Add to queue");
  await page
    .locator("nav")
    .getByText(/Downloads/)
    .click();
  await button("Play saved One");
  await page.getByText(/6 \/ 8 files/).waitFor();
  await button("Play saved Two");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value < 1,
  );
  await button("Next chapter or title");
  await page.getByText(/7 \/ 8 files/).waitFor();
  console.log("Automatic queue preload and rolling five-chapter window passed");
  await click("Podcasts");
  await page.locator("main .card .item").first().click();
  await page.locator("main .card .item").first().click();
  await click("Play");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Seek]").value > 3.3,
  );
  await page.locator("header [aria-label=Settings]").click();
  await click("Sign out");
  await page.getByText("Sign in", { exact: true }).waitFor();
  assert(logs.some((l) => l.path.endsWith("/sync") && l.body.currentTime > 30));
  assert(logs.some((l) => l.path.endsWith("/play/ep1")));
  assert(logs.some((l) => l.path.endsWith("/close")));
  assert(logs.some((l) => l.path.endsWith(".ts")));
  assert.equal(logs.filter((l) => l.path === "/auth/refresh").length, 1);
  role = "user";
  await page.locator("[name=username]").fill("test");
  await page.locator("[name=password]").fill("fake");
  await page.locator("[type=checkbox]").uncheck();
  await click("Sign in");
  await page.locator("header [aria-label=Settings]").click();
  assert.equal(await page.getByText("Server management").count(), 0);
  assert.equal(await page.getByText("Automatic downloads").count(), 0);
  await click("Sign out");
  await page.getByText("Sign in", { exact: true }).waitFor();
  console.log("Non-admin controls hidden");
  console.log(
    "Login, refresh, series order, collections, playlists, multi-file seek, HLS podcast, progress and sign out passed",
  );
} catch (e) {
  console.log(
    (await page?.locator("body").innerText()).slice(0, 600),
    logs.map((l) => l.path),
  );
  throw e;
} finally {
  await browser?.close();
  app.kill();
  server.closeAllConnections();
  server.close();
}
