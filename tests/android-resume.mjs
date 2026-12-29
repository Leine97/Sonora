import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";

// Run the actual Android player bridge against a deterministic fake server and
// native command sink. No server login, playback session or audio is needed.
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ userAgent: "Android SonoraAndroid" });
  await page.route("**/empty", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto(server.resolvedUrls.local[0] + "empty");
  const result = await page.evaluate(async () => {
    window.isTauri = true;
    const commands = [];
    let sessions = 0,
      down = false;
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === "phone_audio") {
          commands.push(args.payload);
          return;
        }
        if (cmd === "api" && args.path.endsWith("/play")) {
          if (down) throw Error("connection failed");
          const id = String(++sessions);
          return {
            id,
            duration: 600,
            currentTime: 0,
            audioTracks: [
              { contentUrl: "/track/" + id, startOffset: 0, duration: 600 },
            ],
          };
        }
        if (cmd === "api" && args.path.endsWith("/close")) return;
        throw Error("Unexpected call " + cmd);
      },
    };
    const { player: p } = await import("/src/player.ts");
    const { downloads } = await import("/src/downloads.ts");
    const settle = () => new Promise((r) => setTimeout(r, 20));
    const emit = (event, time, network = false) =>
      window.dispatchEvent(
        new CustomEvent("sonora-audio", {
          detail: {
            generation: commands.at(-1).generation,
            event,
            time,
            network,
          },
        }),
      );
    const book = {
      key: "demo",
      id: "demo",
      title: "Book",
      author: "Author",
      duration: 600,
      tracks: [{ startOffset: 0 }],
      chapters: [],
    };
    await p.start(book);
    await settle();
    emit("playing", 0);
    emit("pause", 45);
    p.set("speed", 1.25);
    p.chapterEnd = 120;
    p.updateTimer();
    p.toggle();
    await settle();
    const short = commands.at(-1);
    emit("playing", 45);
    emit("pause", 91);
    const now = Date.now();
    Date.now = () => now + 3600000;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    const onReturn = sessions;
    down = true;
    p.toggle();
    await settle();
    const failed = [p.book?.id, p.time, p.playing, p.busy];
    down = false;
    p.toggle();
    await settle();
    const fresh = commands.at(-1);
    emit("playing", 91);
    emit("pause", 94);
    emit("error", 94, true);
    p.toggle();
    await settle();
    const retry = commands.at(-1);
    emit("playing", 94);
    emit("pause", 125);
    downloads.saved.set(book.key, { book, sizes: [1024] });
    window.dispatchEvent(new Event("offline"));
    p.toggle();
    await settle();
    return {
      short,
      onReturn,
      failed,
      fresh,
      retry,
      local: commands.at(-1),
      sessions,
    };
  });
  assert.equal(result.short.action, "play");
  assert.equal(result.short.time, 45);
  assert.equal(result.short.speed, 1.25);
  assert.equal(result.short.boundary, 120000);
  assert.equal(result.short.url, "/track/1");
  assert.equal(result.onReturn, 1);
  assert.deepEqual(result.failed, ["demo", 91, false, false]);
  assert.equal(result.fresh.url, "/track/2");
  assert.equal(result.fresh.time, 91);
  assert.equal(result.retry.url, "/track/3");
  assert.equal(result.retry.time, 94);
  assert.equal(result.local.action, "play");
  assert.equal(result.local.time, 125);
  assert.equal(result.sessions, 3);
  console.log("Android resume checks passed");
} finally {
  await browser.close();
  await server.close();
}
