import { api, type Book, type Connection, type Library } from "./library";

type Entry = { libraryItemId: string; episodeId?: string };
type Playlist = { id: string; name: string; items: Entry[] };
type Snapshot = { saved: string[]; pending: [string, boolean][] };
const keyOf = (item: Entry) => item.episodeId || item.libraryItemId;

// One cache per account across all libraries, including the combined offline view.
// Only explicitly changed entries are sent. Other devices own the rest of the list.
export class Favorites {
  private key: string;
  private saved: Set<string>;
  private pending: Map<string, boolean>;
  private queue = Promise.resolve();

  constructor(c: Connection) {
    this.key = "sonora.favorites:" + (c.scope || "preview");
    const old = "favorites:" + c.server + ":" + (c.username || "Preview");
    const state: Snapshot | null = JSON.parse(
      localStorage.getItem(this.key) || "null",
    );
    const legacy: string[] = JSON.parse(localStorage.getItem(old) || "[]");
    this.saved = new Set(state?.saved ?? legacy);
    this.pending = new Map(
      state?.pending ?? legacy.map((id) => [id, true] as const),
    );
  }

  private persist() {
    localStorage.setItem(
      this.key,
      JSON.stringify({ saved: [...this.saved], pending: [...this.pending] }),
    );
  }

  has(id: string) {
    return this.saved.has(id);
  }

  toggle(book: Book) {
    const id = book.key;
    if (this.saved.has(id)) this.saved.delete(id);
    else this.saved.add(id);
    this.pending.set(id, this.saved.has(id));
    this.persist();
  }

  sync(libraryId: string, library: Library, current: () => boolean) {
    const task = this.queue.then(async () => {
      if (!current()) return;
      const titles = library.all.filter((b) => b.libraryId === libraryId);
      const response = await api("libraries/" + libraryId + "/playlists");
      if (!current()) return;
      const lists: Playlist[] = response.results;
      if (!Array.isArray(lists) || response.total > lists.length)
        throw Error("Incomplete playlists");
      const matches = lists.filter((p) => p.name === "Fav");
      if (matches.length > 1) throw Error("Multiple Fav playlists");
      const playlist = matches[0];
      if (playlist && (!playlist.id || !Array.isArray(playlist.items)))
        throw Error("Incomplete Fav playlist");
      const remote = new Set(playlist?.items.map(keyOf));
      const changes = new Map<string, boolean>();
      const add: Entry[] = [],
        remove: Entry[] = [];
      for (const book of titles) {
        const wanted = this.pending.get(book.key);
        if (wanted === undefined) continue;
        changes.set(book.key, wanted);
        if (wanted !== remote.has(book.key)) {
          (wanted ? add : remove).push({
            libraryItemId: book.id,
            episodeId: book.episode,
          });
        }
      }
      let result = playlist;
      if (add.length) {
        result = playlist
          ? await api("playlists/" + playlist.id + "/batch/add", "POST", {
              items: add,
            })
          : await api("playlists", "POST", {
              libraryId,
              name: "Fav",
              items: add,
            });
      }
      if (!current()) return;
      if (remove.length) {
        result = await api(
          "playlists/" + playlist.id + "/batch/remove",
          "POST",
          { items: remove },
        );
      }
      if (!current()) return;
      const confirmed = new Set(result?.items.map(keyOf));
      for (const [id, wanted] of changes) {
        if (confirmed.has(id) !== wanted)
          throw Error("Playlist change not confirmed");
        if (this.pending.get(id) === wanted) this.pending.delete(id);
      }
      for (const { key } of titles) {
        if (this.pending.has(key)) continue;
        if (confirmed.has(key)) this.saved.add(key);
        else this.saved.delete(key);
      }
      this.persist();
      // Keep the playlist view coherent without replacing unrelated server lists.
      if (library.groups.Playlists) {
        const group = library.groups.Playlists.find(
          (g) => g.libraryId === libraryId && g.name === "Fav",
        );
        const index = new Map(titles.map((b) => [b.key, b]));
        const books = (result?.items || []).flatMap(
          (item) => index.get(keyOf(item)) || [],
        );
        if (group) group.books = books;
        else if (result)
          library.groups.Playlists.push({ name: "Fav", books, libraryId });
      }
    });
    this.queue = task.catch(() => {});
    return task;
  }
}
