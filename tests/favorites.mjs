import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const server = await createServer({
  server: { host: "127.0.0.1", port: 0, watch: null },
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  const result = await page.evaluate(async () => {
    const { Favorites } = await import("/src/favorites.ts");
    const { languageCode } = await import("/src/language.ts");
    const c = { scope: "one", username: "listener", server: "local" };
    const books = {
      all: [
        { key: "a", id: "a", libraryId: "books" },
        { key: "b", id: "b", libraryId: "books" },
      ],
      groups: {},
    };
    const podcasts = {
      all: [{ key: "ep", episode: "ep", id: "series", libraryId: "podcasts" }],
      groups: {},
    };
    const playlists = {};
    let offline = false;
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, { path, method, body }) => {
        if (offline) throw Error("offline");
        if (cmd !== "api") throw Error(cmd);
        if (method === "GET") {
          const lib = path.split("/")[3];
          return { results: playlists[lib] ? [playlists[lib]] : [] };
        }
        if (path === "/api/playlists") {
          if (playlists[body.libraryId]) throw Error("duplicate");
          return (playlists[body.libraryId] = { ...body, id: body.libraryId });
        }
        const list = playlists[path.split("/")[3]];
        if (path.endsWith("/batch/add")) list.items.push(...body.items);
        else if (path.endsWith("/batch/remove"))
          list.items = list.items.filter(
            (i) =>
              !body.items.some(
                (x) =>
                  x.libraryItemId === i.libraryItemId &&
                  x.episodeId === i.episodeId,
              ),
          );
        else throw Error(path);
        return list;
      },
    };
    localStorage.setItem("favorites:local:listener", '["a"]');
    let f = new Favorites(c);
    const sync = () => f.sync("books", books, () => true);
    await sync();
    const migrated = playlists.books.items[0].libraryItemId;
    playlists.books.items.push({ libraryItemId: "b" });
    await sync();
    const remote = f.has("b");
    offline = true;
    f.toggle(books.all[0]);
    await sync().catch(() => {});
    f = new Favorites(c);
    offline = false;
    await sync();
    const after = playlists.books.items.map((i) => i.libraryItemId);
    f.toggle(books.all[0]);
    await sync();
    f.toggle(podcasts.all[0]);
    await f.sync("podcasts", podcasts, () => true);
    return [
      migrated,
      remote,
      after,
      playlists.books.items.length,
      playlists.podcasts.items,
      f.has("a"),
      new Favorites({ ...c, scope: "two", username: "other" }).has("a"),
      ["de-DE", "German", "eng", "Français", "unknown"].map(languageCode),
    ];
  });
  assert.deepEqual(result, [
    "a",
    true,
    ["b"],
    2,
    [{ libraryItemId: "series", episodeId: "ep" }],
    true,
    false,
    ["DE", "DE", "EN", "FR", ""],
  ]);
  console.log(
    "Favorites migration, server edits, offline retry, account isolation, episodes and language badges passed",
  );
} finally {
  await browser.close();
  await server.close();
}
