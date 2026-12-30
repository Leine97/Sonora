import {
  api,
  type Book,
  type Library,
  type Mark,
  type Connection,
} from "./library";

export const defaults = {
  rewind: false,
  short: 3,
  medium: 10,
  long: 30,
  autoNext: false,
  chapterBar: false,
  timer: 30,
  fade: 0,
  night: false,
  bed: 22,
  wake: 6,
  extend: false,
  shake: false,
  boost: 0,
  clarity: false,
  wifi: false,
  charging: false,
  limit: 0,
  retries: 0,
  cleanup: 0,
};
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export const options = {
  ...defaults,
  ...read<Partial<typeof defaults>>("listening", {}),
};
export function rewind(delay: number) {
  return !options.rewind || delay < 30000
    ? 0
    : delay < 300000
      ? options.short
      : delay < 3600000
        ? options.medium
        : options.long;
}
export function atNight(hour: number) {
  return (
    options.night &&
    (options.bed > options.wake
      ? hour >= options.bed || hour < options.wake
      : hour >= options.bed && hour < options.wake)
  );
}
export function seriesNext(d: Library | undefined, b: Book) {
  if (!d || b.episode) return;
  for (const s of b.series) {
    const volumes =
      d.groups.Series?.find((g) => g.name === s.name)?.books ?? [];
    const i = volumes.findIndex((x) => x.key === b.key);
    if (i < 0) continue;
    const next = volumes
      .slice(i + 1)
      .find((x) => x.duration > 0 && !d.progress[x.key]?.isFinished);
    if (next) return next;
  }
}
export function restoreQueue(key: string, d: Library) {
  const index = new Map(d.all.map((x) => [x.key, x]));
  return read<string[]>(key, [])
    .map((id) => index.get(id))
    .filter((b): b is Book => !!b && !d.progress[b.key]?.isFinished);
}
export type Point = {
  time: number;
  at: number;
  reason: string;
  chapter: string;
};
export type LocalMark = Mark & { pending?: "save" | "delete" };
const same = (a: Mark, b: Mark) =>
  a.libraryItemId === b.libraryItemId && a.time === b.time;
export class Bookmarks {
  private key: string;
  private pending: LocalMark[];
  private server: Mark[] = [];
  private chain = Promise.resolve();
  constructor(private c: Connection) {
    this.key = "sonora:marks:" + (c.scope ?? "preview");
    this.pending = c.scope ? read<LocalMark[]>(this.key + ":pending", []) : [];
  }
  merge(d: Library) {
    if (!this.c.scope) return;
    if (!this.c.offline) this.server = [...d.marks];
    if (this.c.offline) d.marks = read<Mark[]>(this.key, []);
    for (const m of this.pending) this.apply(d, m);
    this.persist(d);
  }
  private persist(d: Library) {
    if (this.c.scope) {
      localStorage.setItem(this.key + ":pending", JSON.stringify(this.pending));
      localStorage.setItem(this.key, JSON.stringify(d.marks));
    }
  }
  private apply(d: Library, m: LocalMark) {
    d.marks = d.marks.filter((x) => !same(x, m));
    if (m.pending !== "delete") d.marks.push(m);
  }
  change(d: Library, mark: Mark, remove = false) {
    const m: LocalMark = { ...mark, pending: remove ? "delete" : "save" };
    if (this.c.scope)
      this.pending = [...this.pending.filter((x) => !same(m, x)), m];
    this.apply(d, m);
    this.persist(d);
  }
  sync(d: Library, current: () => boolean) {
    const run = async () => {
      if (!this.c.scope || this.c.offline) return;
      for (const m of [...this.pending]) {
        if (!current() || !this.pending.includes(m)) continue;
        const path = "me/item/" + m.libraryItemId + "/bookmark";
        try {
          const known = this.server.some((x) => same(x, m));
          if (m.pending === "delete") {
            if (known) await api(path + "/" + m.time, "DELETE");
          } else
            await api(path, known ? "PATCH" : "POST", {
              title: m.title,
              time: m.time,
            });
          this.server = this.server.filter((x) => !same(x, m));
          if (m.pending !== "delete") this.server.push(m);
        } catch (e) {
          if (m.pending !== "delete" || !String(e).includes("404")) throw e;
        }
        if (!current()) return;
        this.pending = this.pending.filter((x) => x !== m);
        this.persist(d);
      }
    };
    this.chain = this.chain.then(run, run);
    return this.chain;
  }
}
