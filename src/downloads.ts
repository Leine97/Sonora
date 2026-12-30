import { options } from "./listening";
import { android } from "./android";
import { tr } from "./i18n";
import { Channel, invoke } from "@tauri-apps/api/core";
import { set, del, entries } from "idb-keyval";
import {
  api,
  deviceInfo,
  type Book,
  type Connection,
  type Progress,
  type Track,
} from "./library";
export type Mode = "off" | "next" | "five" | "full";
export type Saved = {
  pinned?: boolean;
  automatic?: boolean;
  book: Book;
  sizes: number[];
  progress?: Progress;
};
export const bytes = (n: number) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + " GB"
    : (n / 1048576).toFixed(1) + " MB";
const path = (t: Track) => t.contentUrl;
const coverPath = (book: Book) => "/api/items/" + book.id + "/cover";
const paths = (book: Book) => book.tracks.map(path);
export function selectTracks(book: Book, time: number, mode: Mode) {
  const tracks = book.tracks;
  if (mode === "off") return [];
  if (mode === "full") return tracks;
  const current = Math.max(
    0,
    tracks.findLastIndex((t) => t.startOffset <= time),
  );
  if (mode === "next") return tracks.slice(current, current + 2);
  const chapters = book.chapters.length
    ? book.chapters
    : tracks.map((t) => ({
        start: t.startOffset,
        end: t.startOffset + t.duration,
      }));
  const i = Math.max(
    0,
    chapters.findLastIndex((c) => c.start <= time),
  );
  const end = chapters[i + 6]?.start ?? book.duration;
  return tracks.slice(current).filter((t) => t.startOffset < end);
}
type Listening = {
  id: string;
  startedAt: number;
  updatedAt: number;
  startTime: number;
  currentTime: number;
  duration: number;
  timeListening: number;
};
type SavedSession = Listening & { libraryItemId: string; episodeId?: string };
type Job = { book: Book; track: Track; failures?: number };
class Downloads {
  c?: Connection;
  saved = new Map<string, Saved>();
  jobs: Job[] = [];
  running = false;
  paused = false;
  waiting = "";
  private retryTimer = 0;
  pause(value: boolean) {
    this.paused = value;
    if (!value && !this.running && this.jobs.length) void this.run();
    this.update();
  }
  pin(b: Book) {
    const row = this.saved.get(b.key);
    if (row) {
      row.pinned = !row.pinned;
      void set(this.prefix + b.key, row);
      this.update();
    }
  }
  async cleanup(current: () => string | undefined) {
    const scope = this.c;
    if (!options.cleanup || scope?.offline) return;
    for (const row of this.saved.values()) {
      if (!options.cleanup || scope !== this.c) return;
      if (
        row.automatic &&
        !row.pinned &&
        row.progress?.isFinished &&
        row.progress.lastUpdate < Date.now() - options.cleanup * 86400000 &&
        current() !== row.book.key &&
        !this.jobs.some((j) => j.book.key === row.book.key) &&
        !localStorage.getItem(this.prefix + "pending:" + row.book.key)
      )
        await this.remove(row.book);
    }
  }
  current = { received: 0, total: 0 };
  mode: Mode = "off";
  queueNext = false;
  cancelled = new Set<string>();
  error = "";
  update = () => {};
  warn = (_message: string) => {};
  private version = 0;
  private get prefix() {
    return "download:" + this.c?.scope + ":";
  }
  get used() {
    return [...this.saved.values()].reduce(
      (s, r) => s + r.sizes.reduce((a, b) => a + b, 0),
      0,
    );
  }
  get enabled() {
    return this.c?.download && !this.c.offline;
  }
  async init(c: Connection) {
    this.version++;
    this.retryAt = this.failures = 0;
    this.c = c;
    clearTimeout(this.retryTimer);
    this.paused = false;
    this.waiting = "";
    this.saved.clear();
    this.cancelled.clear();
    this.jobs = [];
    this.error = "";
    this.mode = (localStorage.getItem(this.prefix + "mode") as Mode) || "off";
    this.queueNext = localStorage.getItem(this.prefix + "queue") === "true";
    if (!c.scope) return;
    const records = (await entries<string, Saved>())
      .filter(([k]) => k.startsWith(this.prefix))
      .map(([, r]) => r);
    const sizes = await invoke<number[]>("cache_files", {
      scope: c.scope,
      paths: records.flatMap((r) => paths(r.book)),
      remove: false,
    });
    let offset = 0;
    for (const r of records) {
      r.sizes = sizes.slice(offset, offset + r.book.tracks.length);
      offset += r.sizes.length;
      if (!r.sizes.some(Boolean)) continue;
      // Stored loopback URLs expire when the app restarts.
      r.book.cover = c.media + coverPath(r.book);
      this.saved.set(r.book.key, r);
    }
    void this.fillCovers();
  }
  async fillCovers() {
    const account = this.c;
    if (!account?.download || account.offline) return;
    const seen = new Set<string>();
    for (const { book } of this.saved.values()) {
      if (account !== this.c) return;
      if (seen.has(book.id)) continue;
      seen.add(book.id);
      await this.saveCover(book);
    }
  }
  private async saveCover(book: Book) {
    if (!this.enabled || !this.saved.has(book.key)) return;
    try {
      // Uses the same account-scoped, atomic file store as audio. Existing
      // files are a local hit, including covers shared by podcast episodes.
      await invoke("download", {
        scope: this.c?.scope,
        path: coverPath(book),
        progress: new Channel(),
      });
    } catch {
      // Optional artwork must never cancel an audio job. Retry on next login.
    }
  }
  configure(mode: Mode, queue: boolean) {
    this.mode = mode;
    this.queueNext = queue;
    this.cancelled.clear();
    localStorage.setItem(this.prefix + "mode", mode);
    localStorage.setItem(this.prefix + "queue", String(queue));
    this.update();
  }
  private dropEmpty(key: string) {
    // A cancelled or failed first file should not leave a phantom "Waiting" row.
    const record = this.saved.get(key);
    if (!record || record.sizes.some(Boolean)) return;
    this.saved.delete(key);
    void del(this.prefix + key).catch((e) => this.warn(String(e)));
  }
  async cancel() {
    this.version++;
    clearTimeout(this.retryTimer);
    this.waiting = "";
    this.paused = false;
    for (const j of this.jobs) {
      this.cancelled.add(j.book.key);
      this.dropEmpty(j.book.key);
    }
    this.jobs = [];
    this.current = { received: 0, total: 0 };
    await invoke("cancel_download");
    this.update();
  }
  async remove(book: Book) {
    if (this.jobs.some((j) => j.book.key === book.key))
      throw Error("Cancel active downloads first.");
    this.cancelled.add(book.key);
    const prefix = this.prefix;
    await invoke("cache_files", {
      scope: this.c?.scope,
      paths: [
        ...paths(book),
        ...([...this.saved.values()].some(
          (r) => r.book.id === book.id && r.book.key !== book.key,
        )
          ? []
          : [coverPath(book)]),
      ],
      remove: true,
    });
    if (this.prefix === prefix) this.saved.delete(book.key);
    await del(prefix + book.key);
    this.update();
  }
  status(book: Book) {
    const sizes = this.saved.get(book.key)?.sizes || [];
    const count = sizes.filter(Boolean).length;
    return count
      ? count === book.tracks.length
        ? "Downloaded"
        : count + " / " + book.tracks.length + " " + tr("files")
      : "";
  }
  enqueue(
    book: Book,
    time: number,
    mode: Mode,
    auto = false,
    progress?: Progress,
    until?: number,
  ) {
    if (!this.enabled || mode === "off" || book.sample || !book.tracks?.length)
      return;
    if (auto && this.cancelled.has(book.key)) return;
    if (!auto) {
      this.cancelled.delete(book.key);
      this.error = "";
    }
    let r = this.saved.get(book.key);
    if (r && paths(r.book).join("|") !== paths(book).join("|")) {
      this.warn("Audio files changed. Remove the old download first.");
      return;
    }
    if (!r)
      r = { book, sizes: book.tracks.map(() => 0), progress, automatic: auto };
    if (!auto && r.automatic) {
      r.automatic = false;
      void set(this.prefix + book.key, r);
    }
    const selection =
      until == null
        ? selectTracks(book, time, mode)
        : book.tracks.filter(
            (t) => t.startOffset + t.duration > time && t.startOffset < until,
          );
    for (const track of selection) {
      const i = book.tracks.indexOf(track);
      if (!r.sizes[i] && !this.jobs.some((j) => path(j.track) === path(track)))
        this.jobs.push({ book, track });
    }
    this.saved.set(book.key, r);
    if (this.jobs.length && !this.running) void this.run();
  }
  private async run() {
    clearTimeout(this.retryTimer);
    this.running = true;
    this.waiting = "";
    while (this.jobs.length && !this.paused) {
      const job = this.jobs[0],
        { book, track } = job,
        version = this.version,
        key = this.prefix + book.key;
      const record = this.saved.get(book.key)!;
      this.current = { received: 0, total: 0 };
      this.update();
      try {
        if (android && (options.wifi || options.charging)) {
          const conditions = await invoke<{ wifi: boolean; charging: boolean }>(
            "download_conditions",
          );
          if (version !== this.version) continue;
          if (
            (options.wifi && !conditions.wifi) ||
            (options.charging && !conditions.charging)
          ) {
            this.waiting =
              options.wifi && !conditions.wifi
                ? "Waiting for Wi-Fi"
                : "Waiting for charging";
            this.retryTimer = window.setTimeout(() => {
              if (!this.running && this.jobs.length) void this.run();
            }, 15000);
            break;
          }
        }
        await set(key, record);
        if (version !== this.version) continue;
        const progress = new Channel<{ received: number; total: number }>();
        progress.onmessage = (value) => {
          if (this.jobs[0] === job) {
            this.current = value;
            this.update();
          }
        };
        const size = await invoke<number>("download", {
          scope: this.c?.scope,
          path: path(track),
          budget: options.limit
            ? Math.max(0, options.limit * 1073741824 - this.used)
            : null,
          progress,
        });
        if (version !== this.version) continue;
        const firstFile = !record.sizes.some(Boolean);
        record.sizes[book.tracks.indexOf(track)] = size;
        if (firstFile && book.cover) void this.saveCover(book);
        await set(key, record);
      } catch (e) {
        if (version === this.version) {
          if (
            (job.failures || 0) < options.retries &&
            !/limit|space|permission/i.test(String(e))
          ) {
            job.failures = (job.failures || 0) + 1;
            this.waiting = "Retrying download…";
            this.update();
            await new Promise((resolve) =>
              setTimeout(resolve, 2000 * job.failures!),
            );
            this.waiting = "";
            continue;
          }
          this.cancelled.add(book.key);
          this.dropEmpty(book.key);
          this.jobs = this.jobs.filter((j) => j.book.key !== book.key);
          this.error = book.title + " · " + String(e);
          this.warn(this.error);
        }
      }
      if (this.jobs[0] === job) this.jobs.shift();
    }
    this.running = false;
    this.update();
  }
  available(b: Book, time: number) {
    const r = this.saved.get(b.key);
    return !!r?.sizes[
      Math.max(
        0,
        b.tracks.findLastIndex((t) => t.startOffset <= time),
      )
    ];
  }
  store(b: Book, progress: Progress | undefined, pending: boolean) {
    if (!this.c?.scope || b.sample) return;
    const r = this.saved.get(b.key);
    if (r) {
      r.progress = progress;
      void set(this.prefix + b.key, r).catch((e) => this.warn(String(e)));
    }
    if (pending && progress)
      localStorage.setItem(
        this.prefix + "pending:" + b.key,
        JSON.stringify({ id: b.id, episode: b.episode, progress }),
      );
  }
  clearPending(b: Pick<Book, "key">, time: number) {
    const key = this.prefix + "pending:" + b.key;
    const item = JSON.parse(localStorage.getItem(key) || "null");
    if (item && item.progress.lastUpdate <= time) localStorage.removeItem(key);
  }
  private uploading?: Promise<void>;
  private retryAt = 0;
  private failures = 0;
  recordListening(b: Book, record: Listening) {
    const session = {
      ...record,
      libraryItemId: b.id,
      episodeId: b.episode,
      mediaType: b.episode ? "podcast" : "book",
      displayTitle: b.title,
      displayAuthor: b.author,
      playMethod: 3,
      mediaPlayer: "html5",
    };
    try {
      localStorage.setItem(
        this.prefix + "listening:" + record.id,
        JSON.stringify(session),
      );
    } catch {
      this.warn("Could not save listening history.");
      return;
    }
    void this.flushListening();
  }
  flushListening(force = false): Promise<void> {
    if (this.uploading) return this.uploading;
    const account = this.c;
    if (
      !account?.scope ||
      account.offline ||
      (!force && Date.now() < this.retryAt)
    )
      return Promise.resolve();
    const prefix = this.prefix + "listening:";
    const records = Object.keys(localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ key, raw: localStorage.getItem(key)! }));
    if (!records.length) return Promise.resolve();
    // Send the newest position first. Older sessions still count toward statistics.
    const queued = records
      .map((r) => ({ ...r, session: JSON.parse(r.raw) as SavedSession }))
      .sort((a, b) => b.session.updatedAt - a.session.updatedAt);
    this.uploading = (async () => {
      let rejected = false;
      for (let offset = 0; offset < queued.length; offset += 25) {
        if (this.c !== account) return;
        const batch = queued.slice(offset, offset + 25);
        const result = await api("session/local-all", "POST", {
          deviceInfo: deviceInfo(),
          sessions: batch.map((r) => r.session),
        });
        if (this.c !== account) return;
        for (const { key, session, raw } of batch) {
          if (
            !result?.results?.some(
              (r: { id: string; success: boolean }) =>
                r.id === session.id && r.success === true,
            )
          ) {
            rejected = true;
            continue;
          }
          // Playback may have advanced while this request was in flight.
          if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
          this.clearPending(
            { key: session.episodeId || session.libraryItemId },
            session.updatedAt,
          );
        }
      }
      if (rejected) throw Error("Session upload rejected");
      this.retryAt = this.failures = 0;
    })()
      .catch(() => {
        if (this.c !== account) return;
        this.retryAt =
          Date.now() + Math.min(60000, 5000 * 2 ** this.failures++);
        if (this.failures === 1)
          this.warn(
            "Listening saved on this device. Sonora will retry automatically.",
          );
      })
      .finally(() => {
        this.uploading = undefined;
      });
    return this.uploading;
  }
  async reconcile(books: Book[], progress: Record<string, Progress>) {
    const account = this.c;
    const start = this.prefix + "pending:";
    const snapshots = new Map<string, Progress>();
    // Only read pending records, not one localStorage entry per library title.
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(start)) continue;
      const id = key.slice(start.length);
      const pending = JSON.parse(localStorage.getItem(key)!)
        .progress as Progress;
      if ((progress[id]?.lastUpdate || 0) >= pending.lastUpdate) {
        this.clearPending({ key: id }, pending.lastUpdate);
      } else {
        snapshots.set(id, pending);
        progress[id] = pending;
      }
    }
    for (const [key, record] of this.saved) {
      const remote = progress[key];
      if (!remote && record.progress && !snapshots.has(key))
        this.store(record.book, undefined, false);
      if (remote && remote.lastUpdate > (record.progress?.lastUpdate || 0))
        this.store(record.book, remote, false);
    }
    await this.flushListening(true);
    if (this.c !== account || !snapshots.size) return;
    // Session uploads carry the position too. Only PATCH standalone positions
    // (e.g. a seek without listening or progress saved by an earlier release).
    const waiting = new Set<string>();
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(this.prefix + "listening:")) continue;
      const session = JSON.parse(localStorage.getItem(key)!) as SavedSession;
      waiting.add(session.episodeId || session.libraryItemId);
    }
    for (const b of books) {
      if (this.c !== account) return;
      const pending = snapshots.get(b.key);
      if (!pending || waiting.has(b.key)) continue;
      const raw = localStorage.getItem(start + b.key);
      if (!raw || JSON.parse(raw).progress.lastUpdate !== pending.lastUpdate)
        continue;
      try {
        await api(
          "me/progress/" + b.id + (b.episode ? "/" + b.episode : ""),
          "PATCH",
          {
            currentTime: pending.currentTime,
            duration: pending.duration,
            isFinished: pending.isFinished,
            progress: pending.currentTime / pending.duration,
          },
        );
        if (this.c === account) this.clearPending(b, pending.lastUpdate);
      } catch {
        this.warn("Offline progress is saved. Refresh to retry syncing.");
      }
    }
  }
}
export const downloads = new Downloads();
