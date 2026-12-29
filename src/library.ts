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
export type Group = { name: string; books: Book[]; description?: string };
export type Progress = {
  id?: string;
  hideFromContinueListening?: boolean;
  currentTime: number;
  isFinished: boolean;
  lastUpdate: number;
  duration: number;
};
export type Mark = { libraryItemId: string; time: number; title: string };
export type Library = {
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
function group(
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
  id: string,
  kind: "Collections" | "Playlists",
  library: Library,
) {
  const lists = await api("libraries/" + id + "/" + kind.toLowerCase());
  library.groups[kind] = asGroups(
    lists.results,
    new Map(library.all.map((b) => [b.key, b])),
    kind,
  );
}
function build(books: Book[], user: any): Library {
  const all = books.flatMap((b) => b.episodes || [b]);
  return {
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
export async function library(
  c: Connection,
  id: string,
  partial: (lib: Library) => void,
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
  const page = (page: number) =>
    invoke<{ total: number; results: any[] }>("catalog", { id, page });
  const userInfo = c.initialUser;
  c.initialUser = undefined;
  const filterRequest = api("libraries/" + id + "/filterdata").catch(
    () => ({}),
  );
  const [first, user] = await Promise.all([page(0), userInfo || api("me")]);
  const filters = await Promise.race([
    filterRequest,
    new Promise((resolve) => setTimeout(() => resolve({}), 150)),
  ]);
  const split = resolver(filters || {});
  const convert = (r: any) => normalize(r, c.media, split);
  const books = first.results.map(convert);
  const initial = build(books, user);
  if (!books.length || books.length >= first.total) return initial;
  // Keep the first render independent of subsequent pages. Preserve any
  // bookmarks or listening updates made while those pages are arriving.
  partial(initial);
  const complete = books.slice();
  for (let n = 1; current() && complete.length < first.total; n++) {
    const next = await page(n);
    if (!next.results.length) break;
    complete.push(...next.results.map(convert));
  }
  return {
    ...build(complete, user),
    marks: initial.marks,
    progress: initial.progress,
  };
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
