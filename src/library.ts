import { createStore, get, set, delMany } from "idb-keyval";
import { android } from "./android";
import { version } from "../package.json";
import { invoke } from "@tauri-apps/api/core";
import durations from "./durations.json";
export type Track = {
  contentUrl: string;
  startOffset: number;
  duration: number;
  title?: string;
  mimeType?: string;
};
export type Connection = {
  initialUser?: any;
  remember?: boolean;
  scope?: string;
  username?: string;
  role?: string;
  download?: boolean;
  offline?: boolean;
  server: string;
  media: string;
  libraries: { id: string; name: string; mediaType: string }[];
};
export type Chapter = { start: number; end: number; title: string };
export type Book = {
  libraryId?: string;
  numTracks?: number;
  isbn?: string;
  asin?: string;
  ebookFormat?: string;
  needsDetails?: boolean;
  language?: string;
  tracks: Track[];
  id: string;
  key: string;
  episode?: string;
  title: string;
  author: string;
  authors: string[];
  narrators: string[];
  genres: string[];
  series: { name: string; sequence: string }[];
  description: string;
  year: string;
  cover: string;
  duration: number;
  chapters: Chapter[];
  added: number;
  episodes?: Book[];
  sample?: string;
};
export type Group = {
  libraryId?: string;
  name: string;
  books: Book[];
  description?: string;
};
export type Progress = {
  ebookLocation?: string;
  ebookProgress?: number;
  id?: string;
  hideFromContinueListening?: boolean;
  currentTime: number;
  isFinished: boolean;
  lastUpdate: number;
  duration: number;
};
export type Mark = { libraryItemId: string; time: number; title: string };
export type Library = {
  incomplete?: boolean;
  ebooks?: Book[];
  books: Book[];
  all: Book[];
  groups: Record<string, Group[]>;
  username: string;
  progress: Record<string, Progress>;
  marks: Mark[];
};
export const deviceInfo = () => ({
  deviceId:
    localStorage.deviceId || (localStorage.deviceId = crypto.randomUUID()),
  clientName: "Sonora",
  clientVersion: version,
  deviceName: android ? "Android" : "Windows",
  osName: android ? "Android" : "Windows",
});
export const api = (path: string, method = "GET", body: unknown = null) =>
  invoke<any>("api", { path: "/api/" + path, method, body });
export const clock = (secs: number) => {
  let n = Math.max(0, Math.floor(secs || 0));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .slice(n >= 3600 ? 0 : 1)
    .map((v, i) => (i ? String(v).padStart(2, "0") : v))
    .join(":");
};
export const lengthOf = (n: number) =>
  n < 60
    ? clock(n)
    : [
        n >= 3600 ? Math.floor(n / 3600) + "h" : "",
        (Math.floor(n / 60) % 60) + "m",
      ]
        .join(" ")
        .trim();
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
export const byName = collator.compare;
// The compact API joins names with ", ". Match the longest known name first
// so a comma inside an author or series name does not create a new group.
function names(values: (string | { name: string })[] = []) {
  const dictionary = new Set(
    values.map((v) => (typeof v === "string" ? v : v.name)),
  );
  return (text: string) => {
    const result: string[] = [];
    const parts = text ? text.split(", ") : [];
    while (parts.length) {
      let length = parts.length;
      for (; length > 1; length--) {
        const name = parts.slice(0, length).join(", ");
        if (
          dictionary.has(name) ||
          dictionary.has(name.replace(/ #([^#]+)$/, ""))
        )
          break;
      }
      result.push(parts.splice(0, length).join(", "));
    }
    return result;
  };
}
function resolver(filters: any = {}) {
  return {
    authors: names(filters.authors),
    series: names(filters.series),
    narrators: names(filters.narrators),
  };
}
function normalize(item: any, media: string, split = resolver()): Book {
  const m = item.media,
    d = m.metadata;
  const authors: string[] =
    d.authors?.map((a: any) => a.name) ??
    (d.author ? [d.author] : split.authors(d.authorName || "Unknown author"));
  const book: Book = {
    numTracks: m.numTracks,
    isbn: d.isbn,
    asin: d.asin,
    ebookFormat: (m.ebookFormat || m.ebookFile?.ebookFormat)?.toLowerCase(),
    needsDetails: item.mediaType !== "podcast" && !Array.isArray(m.tracks),
    id: item.id,
    key: item.id,
    title: d.title,
    language: typeof d.language === "string" ? d.language.trim() : undefined,
    author: authors.join(", "),
    authors,
    narrators: d.narrators ?? split.narrators(d.narratorName),
    series: Array.isArray(d.series)
      ? d.series
      : split.series(d.seriesName).map((value) => {
          const i = value.lastIndexOf(" #");
          return i < 0
            ? { name: value, sequence: "" }
            : { name: value.slice(0, i), sequence: value.slice(i + 2) };
        }),
    genres: d.genres || [],
    description: (d.description || "")
      .replace(/<[^>]*>/g, " ")
      .replaceAll("&amp;", "&"),
    year: d.publishedYear,
    cover: m.coverPath ? media + "/api/items/" + item.id + "/cover" : "",
    tracks: m.tracks || [],
    duration: m.duration || 0,
    chapters: m.chapters || [],
    added: item.addedAt,
  };
  if (item.mediaType === "podcast" || m.episodes) {
    book.episodes = (m.episodes || [])
      .map((e: any) => ({
        ...book,
        key: e.id,
        episode: e.id,
        tracks: e.audioTrack ? [e.audioTrack] : [],
        title: e.title,
        author: d.title,
        duration: e.duration || e.audioFile?.duration || 0,
        description: (e.description || "").replace(/<[^>]*>/g, " "),
        added: e.pubDate || e.addedAt,
        chapters: e.chapters || [],
      }))
      .sort((a: Book, b: Book) => b.added - a.added);
  }
  return book;
}
export function group(
  books: Book[],
  names: (b: Book) => string[],
  series = false,
): Group[] {
  const result = new Map<string, Book[]>();
  for (const b of books)
    for (const name of names(b)) {
      if (!result.has(name)) result.set(name, []);
      result.get(name)!.push(b);
    }
  return [...result]
    .sort(([a], [b]) => byName(a, b))
    .map(([name, books]) => {
      if (series) {
        const num = (b: Book) =>
          Number.parseFloat(
            b.series.find((s) => s.name === name)?.sequence || "",
          ) || 0;
        books.sort((a, b) => num(a) - num(b) || byName(a.title, b.title));
      }
      return { name, books };
    });
}
const pendingDetails = new WeakMap<Book, Promise<void>>();
export function ensureDetails(book: Book): Promise<void> {
  if (!book.needsDetails) return Promise.resolve();
  const existing = pendingDetails.get(book);
  if (existing) return existing;
  const pending = invoke<any>("item_details", { id: book.id })
    .then((item) => {
      if (item.id !== book.id) throw Error("Server returned a different title");
      const detail = normalize(item, "");
      Object.assign(book, {
        tracks: detail.tracks,
        chapters: detail.chapters,
        language: detail.language || book.language,
        description: detail.description || book.description,
        needsDetails: false,
      });
    })
    .finally(() => pendingDetails.delete(book));
  pendingDetails.set(book, pending);
  return pending;
}
function asGroups(rows: any[], index: Map<string, Book>, key: string): Group[] {
  return rows.map((g) => ({
    name: g.name,
    description: g.description,
    books: (key === "Collections" ? g.books : g.items)
      .map((b: any) => index.get(b.episodeId || b.libraryItemId || b.id))
      .filter(Boolean),
  }));
}
export async function loadLists(
  kind: "Collections" | "Playlists",
  library: Library,
) {
  const ids = [...new Set(library.all.map((b) => b.libraryId).filter(Boolean))];
  const index = new Map(library.all.map((b) => [b.key, b]));
  library.groups[kind] = (
    await Promise.all(
      ids.map(async (libraryId) => {
        const lists = await api(
          "libraries/" + libraryId + "/" + kind.toLowerCase(),
        );
        return asGroups(lists.results, index, kind).map((group) => ({
          ...group,
          libraryId,
        }));
      }),
    )
  ).flat();
}
function build(books: Book[], user: any): Library {
  const ebooks = books.filter((b) => b.ebookFormat);
  books = books.filter(
    (b) =>
      b.duration > 0 ||
      b.tracks.length ||
      b.episodes ||
      Number(b.numTracks) > 0 ||
      !!b.sample,
  );
  const all = books.flatMap((b) => b.episodes || [b]);
  return {
    ebooks,
    books,
    all,
    username: user.username,
    marks: user.bookmarks || [],
    progress: Object.fromEntries(
      (user.mediaProgress || []).map((p: any) => [
        p.episodeId || p.libraryItemId,
        p,
      ]),
    ),
    groups: {
      Series: group(books, (b) => b.series.map((s) => s.name), true),
      Authors: group(books, (b) => b.authors),
      Narrators: group(books, (b) => b.narrators),
      Genres: group(books, (b) => b.genres),
    },
  };
}
// Keep the catalog separate from the download database. Startup enumerates
// that database to verify saved files, so a catalog there would delay login.
let store: ReturnType<typeof createStore> | undefined;
const catalogs = () => (store ??= createStore("sonora-catalog-v1", "books"));
const catalogKey = (c: Connection, id: string) => c.scope + ":" + id;
export async function forgetCatalogs(c: Connection) {
  if (c.scope)
    await delMany(
      c.libraries.map((l) => catalogKey(c, l.id)),
      catalogs(),
    );
}
// The loopback port and secret change on every launch. Only cache cover paths.
function withCovers(books: Book[], prefix: string): Book[] {
  return books.map((b) => ({
    ...b,
    cover: b.cover ? prefix + "/api/items/" + b.id + "/cover" : "",
    episodes: b.episodes && withCovers(b.episodes, prefix),
  }));
}
export async function library(
  c: Connection,
  partial: (lib: Library, cached?: boolean) => void,
  current: () => boolean,
): Promise<Library> {
  if (!c.media) {
    const [books, user, collections, playlists] = preview();
    const result = build(books, user);
    const index = new Map(books.map((b) => [b.key, b]));
    result.groups.Collections = asGroups(
      collections.results,
      index,
      "Collections",
    );
    result.groups.Playlists = asGroups(playlists.results, index, "Playlists");
    return result;
  }
  const initial = c.initialUser;
  c.initialUser = undefined;
  const account = initial ? Promise.resolve(initial) : api("me");
  const snapshots = new Map<string, Book[]>();
  let shared: Library | undefined;
  let queued = false;
  let complete = false;
  function combine(user: any) {
    const unique = new Map<string, Book>();
    for (const { id } of c.libraries)
      for (const b of snapshots.get(id) || [])
        if (!unique.has(b.id)) unique.set(b.id, b);
    const result = build([...unique.values()], user);
    if (shared) {
      result.progress = shared.progress;
      result.marks = shared.marks;
    }
    shared = result;
    return result;
  }
  async function source({ id }: Connection["libraries"][number]) {
    const page = (page: number) =>
      invoke<{ total: number; results: any[] }>("catalog", { id, page });
    const key = catalogKey(c, id);
    const cacheable = !!c.scope && c.remember !== false;
    function publish(books: Book[], user: any, cached = false) {
      if (!current()) return;
      for (const b of books) {
        b.libraryId = id;
        for (const episode of b.episodes || []) episode.libraryId = id;
      }
      snapshots.set(id, books);
      if (
        !queued &&
        (cached || c.libraries.length > 1 || books.length < total)
      ) {
        queued = true;
        setTimeout(() => {
          queued = false;
          if (!complete && current()) partial(combine(user), cached);
        }, 16);
      }
    }
    let pending = true,
      total = 0;
    if (cacheable && initial)
      void Promise.resolve()
        .then(() => get<Book[]>(key, catalogs()))
        .then((saved) => {
          if (pending && saved?.length)
            publish(withCovers(saved, c.media), initial, true);
        })
        .catch(() => {});
    const firstPage = page(0);
    const filters = api("libraries/" + id + "/filterdata").catch(() => ({}));
    const [first, user] = await Promise.all([firstPage, account]);
    const split = resolver(
      (await Promise.race([
        filters,
        new Promise((resolve) => setTimeout(() => resolve({}), 150)),
      ])) || {},
    );
    const convert = (r: any) => normalize(r, c.media, split);
    pending = false;
    total = first.total;
    const books = first.results.map(convert);
    if (books.length && books.length < total && !snapshots.has(id))
      publish(books, user);
    for (let n = 1; current() && books.length < total; n++) {
      const next = await page(n);
      if (!next.results.length) throw Error("Incomplete library");
      books.push(...next.results.map(convert));
    }
    publish(books, user);
    if (cacheable && current())
      setTimeout(() => {
        if (current())
          void set(key, withCovers(books, ""), catalogs()).catch(() => {});
      }, 0);
  }
  const done = await Promise.allSettled(c.libraries.map(source));
  complete = true;
  const failed = done.find((r) => r.status === "rejected");
  if (failed && !snapshots.size) throw failed.reason;
  const result = combine(await account);
  result.incomplete = !!failed;
  return result;
}
export const sampleConnection: Connection = {
  server: "Local preview",
  media: "",
  libraries: [{ id: "sample", name: "Sample library", mediaType: "book" }],
};
function preview(): [Book[], any, any, any] {
  const titles = [
    ["The Quiet Orbit", "Lena West"],
    ["A Sea of Glass", "Tomas Vale"],
    ["Bellweather", "June Harlow"],
    ["After the Signal", "Lena West"],
    ["The Last Orchard", "Ellis May"],
    ["Stone & Sky", "Ada Hart"],
    ["Low Water", "Tomas Vale"],
    ["Sunday in Kyoto", "Iris Fox"],
    ["A Field Guide to Night", "Ada Hart"],
  ];
  const books: Book[] = titles.map(([title, author], i) => ({
    id: "" + i,
    key: "" + i,
    title,
    author,
    authors: [author],
    language: "English",
    narrators: ["CMU SLT · Synthetic narration"],
    series: [0, 1, 3, 6].includes(i)
      ? [
          {
            name: i === 0 || i === 3 ? "The Silent Earth" : "Tidal Worlds",
            sequence: i < 2 ? "1" : "2",
          },
        ]
      : [],
    genres: [
      [
        "Science Fiction",
        "Fantasy",
        "Mystery",
        "Science Fiction",
        "Fiction",
        "Travel",
        "Fantasy",
        "Travel",
        "Nature",
      ][i],
    ],
    year: String(2025 - i),
    cover: "",
    description:
      "An original short listening sample for Sonora. Try the chapter controls, change the speed, or save your place with a bookmark.",
    duration: durations[i],
    added: 100 - i,
    chapters: [
      { start: 0, end: 10, title: "Opening" },
      { start: 10, end: durations[i], title: "Part two" },
    ],
    tracks: [],
    sample: "/" + i + ".mp3",
  }));
  return [
    books,
    {
      username: "Preview",
      mediaProgress: [0, 2, 4].map((i) => ({
        libraryItemId: "" + i,
        currentTime: 8 + i,
        duration: durations[i],
        lastUpdate: 200 - i,
      })),
    },
    {
      results: [
        { name: "Beyond the horizon", books: books.slice(0, 4) },
        { name: "Quiet escapes", books: books.slice(4) },
      ],
    },
    {
      results: [
        {
          name: "Evening listening",
          items: [1, 3, 5].map((i) => ({ libraryItemId: String(i) })),
        },
      ],
    },
  ];
}
