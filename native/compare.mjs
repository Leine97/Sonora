// Render the existing desktop UI with the same local catalog as the Slint test.
// Every HTTP request is intercepted. No server, audio files or session are used.
import { chromium } from "playwright";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
const file = process.env.SONORA_UI_CATALOG;
const out = join(process.env.SONORA_UI_TEST, "web");
mkdirSync(out, { recursive: true });
const { items, names, lists, username, role } = JSON.parse(
  readFileSync(file, "utf8"),
);
const media = "https://fixture.invalid";
const root = resolve("dist");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage({
    viewport: { width: 1380, height: 840 },
    serviceWorkers: "block",
  });
  p.setDefaultTimeout(3000);
  await p.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== media) return route.abort();
    const cover = u.pathname.match(/^\/api\/items\/([\w-]+)\/cover$/);
    if (cover) {
      const path = join(dirname(file), "covers", cover[1] + ".jpg");
      return existsSync(path)
        ? route.fulfill({ path })
        : route.fulfill({ status: 404 });
    }
    const path = resolve(root, u.pathname.slice(1) || "index.html");
    if (
      !path.startsWith(root + sep) ||
      !existsSync(path) ||
      /\.(mp3|m4b|mp4|ogg)$/i.test(path)
    )
      return route.abort();
    return route.fulfill({ path });
  });
  await p.addInitScript(
    ({ items, names, lists, username, role, media }) => {
      localStorage.language = "en";
      const user = {
        username,
        bookmarks: [],
        mediaProgress: items
          .filter((i) => i.last || i.progress)
          .map((i) => ({
            libraryItemId: i.id,
            progress: i.progress,
            currentTime: i.progress * i.duration,
            duration: i.duration,
            lastUpdate: i.last,
            isFinished: i.progress >= 1,
            hideFromContinueListening: i.hidden,
            ...i.reading,
          })),
      };
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, a) => {
          if (cmd === "connect")
            return {
              media,
              server: media,
              username,
              scope: "fixture",
              role,
              download: true,
              initialUser: user,
              libraries: names.map(([name, id]) => ({
                name,
                id,
                mediaType: "book",
              })),
            };
          if (cmd === "catalog") {
            const results = items
              .filter((i) => i.library === a.id)
              .map((i) => ({
                id: i.id,
                mediaType: "book",
                addedAt: i.added,
                media: {
                  duration: i.duration,
                  ebookFormat: i.format,
                  coverPath: i.cover ? "cached" : "",
                  metadata: {
                    title: i.title,
                    authorName: i.author,
                    narratorName: i.narrator,
                    seriesName: i.series,
                    genres: i.genres,
                    language: i.language,
                    publishedYear: i.year,
                    description: i.description,
                  },
                },
              }));
            return { results, total: results.length };
          }
          if (cmd === "api") {
            if (a.path === "/api/me/listening-stats")
              return {
                totalTime: 4656,
                items: {},
                days: { [new Date().toLocaleDateString("sv-SE")]: 456 },
                recentSessions: [
                  {
                    id: "fixture",
                    displayTitle: "Test title",
                    timeListening: 555,
                    updatedAt: 1700000000000,
                  },
                ],
              };
            for (const kind of ["Collections", "Playlists"])
              if (a.path.endsWith("/" + kind.toLowerCase()))
                return {
                  results: a.path.includes(names[0][1])
                    ? (lists[kind] || []).map(([name, ids]) => ({
                        name,
                        [kind === "Collections" ? "books" : "items"]: ids.map(
                          (i) => ({ id: items[i].id }),
                        ),
                      }))
                    : [],
                };
            return a.path === "/api/me" ? user : {};
          }
          if (cmd === "storage") return { path: "Downloads", free: 100000000 };
          if (cmd === "windows_audio" || cmd === "cache_files") return [];
          if (cmd === "manage")
            return { users: [], online: 0, sessions: [], backups: [] };
          return null;
        },
      };
    },
    { items, names, lists, username, role, media },
  );
  await p.goto(media);
  const nav = p.locator("nav");
  await nav.waitFor();
  await p.locator(".hero").waitFor();
  async function capture(key) {
    await p.mouse.move(1, 1);
    await p.waitForTimeout(210);
    await p.screenshot({ path: join(out, key + ".png") });
    const boxes = await p.evaluate(() =>
      Object.fromEntries(
        [
          ".stack",
          ".group",
          ".group:nth-child(7)",
          ".card",
          ".card:nth-child(7)",
          ".seriesTile",
          ".bookTile",
          ".listen-card",
          ".bookHeading",
          ".bookStrip",
          "footer .controls",
          "footer .extras",
          ".art-toggle",
          "nav button.selected",
          "nav .profile",
          "nav small",
          "nav button:nth-of-type(3)",
        ].map((s) => {
          const el = document.querySelector(s);
          if (!el) return [s, null];
          const { x, y, width, height } = el.getBoundingClientRect();
          return [s, [x, y, width, height].map(Math.round)];
        }),
      ),
    );
    writeFileSync(join(out, key + ".json"), JSON.stringify(boxes));
    console.log(key);
  }
  for (const [mode, button] of ["Audiobooks", "Books"].entries()) {
    await nav.getByRole("button", { name: button, exact: true }).click();
    const pages = await nav.locator("button:not(.profile)").allTextContents();
    for (const name of pages
      .map((s) => s.trim())
      .filter((s) => !["Books", "Audiobooks"].includes(s))) {
      const btn = nav.getByRole("button", { name, exact: true });
      await btn.click();
      await capture("cached-" + mode + "-" + name);
      const card = p.locator(".group,.seriesTile,.bookGroups button").first();
      if (
        [
          "Series",
          "Collections",
          "Authors",
          "Narrators",
          "Genres",
          "Playlists",
        ].includes(name) &&
        (await card.isVisible())
      ) {
        await card.click();
        await capture("cached-" + mode + "-" + name + "-inside");
      }
    }
  }
  await nav.getByRole("button", { name: "Audiobooks", exact: true }).click();
  await nav.locator(".profile").click();
  await capture("cached-settings");
} finally {
  await browser.close();
}
