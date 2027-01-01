import { get, set, del, setMany, delMany, createStore } from "idb-keyval";
import { EpubSource, recentLimit } from "./epubSource";
import {
  api,
  type Connection as Session,
  type Book as Title,
  type Progress,
} from "./library";
export const store = createStore("sonora-reader-v1", "books");
import { german } from "./i18n";
export const t = (en: string, de: string) => (german() ? de : en);
export type Book = {
  Id: string;
  Name: string;
  author: string;
  series?: string;
  IndexNumber?: number;
  Genres: string[];
  Overview: string;
  ProductionYear: string;
  DateCreated: number;
  updatedAt?: number;
  format: string;
  anchor?: string;
  UserData?: { Played?: boolean; IsFavorite?: boolean };
  progress?: Progress;
};
export function ebook(b: Title, progress?: Progress): Book {
  return {
    Id: b.id,
    Name: b.title,
    author: b.author,
    series: b.series[0]?.name,
    IndexNumber: Number(b.series[0]?.sequence) || 0,
    Genres: b.genres,
    Overview: b.description,
    ProductionYear: b.year,
    DateCreated: b.added || 0,
    updatedAt: b.updatedAt,
    format: b.ebookFormat || "",
    progress,
  };
}
export const art = (s: Session, b: Book) =>
  s.offline
    ? undefined
    : s.media + "/api/items/" + encodeURIComponent(b.Id) + "/cover";
export type Mark = {
  value: string;
  label: string;
  color?: string;
  note?: string;
  index: number;
  fraction?: number;
};
export type Position = {
  fraction: number;
  cfi?: string;
  at: number;
  chapter?: string;
  dirty?: boolean;
  marks?: Mark[];
  pace?: number;
};
export const scope = (s: Session) =>
  s.scope || JSON.stringify([s.server, s.username]);
export const key = (s: Session, id: string) => "reading:" + scope(s) + ":" + id;
export const author = (i: Book) => i.author;
export const series = (i: Book) => i.series || "";
export const format = (i: Book) => i.format;
export function position(s: Session, b: Book): Position {
  const p = JSON.parse(
    localStorage.getItem(key(s, b.Id)) || "null",
  ) as Position | null;
  const u = b.progress,
    cfi = u?.ebookLocation;
  if (p && (p.dirty || !cfi || cfi === p.cfi || p.at >= (u?.lastUpdate || 0)))
    return p;
  return {
    ...p,
    at: cfi || u?.ebookProgress ? u?.lastUpdate || 0 : 0,
    cfi: cfi?.startsWith("epubcfi(") ? cfi : undefined,
    chapter: undefined,
    fraction: Math.max(0, Math.min(1, u?.ebookProgress || 0)),
  };
}
const syncing = new Set<string>();
export async function sync(s: Session, id: string) {
  const k = key(s, id);
  if (s.offline || syncing.has(k) || !navigator.onLine) return;
  syncing.add(k);
  try {
    while (true) {
      const p: Position = JSON.parse(localStorage.getItem(k) || "null");
      if (!p?.dirty) return;
      await api("me/progress/" + id, "PATCH", {
        ebookLocation: p.cfi,
        ebookProgress: p.fraction,
      });
      const latest: Position = JSON.parse(localStorage.getItem(k) || "null");
      if (latest?.at === p.at) {
        localStorage.setItem(k, JSON.stringify({ ...latest, dirty: false }));
        return;
      }
    }
  } finally {
    syncing.delete(k);
  }
}
export type Saved = { book: Book; cover?: Blob };
export const diskKey = (s: Session, id: string) =>
  "ebook:" + scope(s) + ":" + id;
export const savedInfo = (s: Session, b: Book) =>
  get<Saved>(diskKey(s, b.Id), store);
// A single replaceable slot, separate from explicit offline downloads.
const recentKey = "recent-reader-file";
type Recent = { id: string; expires: number; blob: Blob };
export const forgetRecentBook = () => del(recentKey, store);
const recentId = (s: Session, b: Book) =>
  JSON.stringify([scope(s), b.Id, b.format, b.updatedAt ?? b.DateCreated]);
const canCache = (s: Session) =>
  !s.offline && !!s.scope && s.remember !== false && s.download;

export async function saved(s: Session, b: Book, retry = false) {
  const file = await get<Blob>("file:" + diskKey(s, b.Id), store);
  if (file || retry || !canCache(s)) return file;
  const recent = await get<Recent>(recentKey, store);
  if (recent && recent.expires > Date.now() && recent.id === recentId(s, b))
    return recent.blob;
}
export async function cacheOpenedBook(s: Session, b: Book, source: Blob | EpubSource) {
  if (!canCache(s) || source.size > recentLimit) return;
  const blob = source instanceof EpubSource ? await source.complete() : source;
  await set(recentKey, {
    id: recentId(s, b),
    expires: Date.now() + 24 * 3600 * 1000,
    blob,
  }, store);
}
export const remove = (s: Session, b: Book) =>
  delMany([diskKey(s, b.Id), "file:" + diskKey(s, b.Id)], store);
export const bookUrl = (s: Session, b: Book) =>
  s.media + "/api/items/" + encodeURIComponent(b.Id) + "/ebook";
export async function fetchBook(s: Session, b: Book, signal?: AbortSignal) {
  if (s.offline)
    throw Error(
      t(
        "Download this book before going offline.",
        "Lade dieses Buch zuerst herunter.",
      ),
    );
  const response = await fetch(
    bookUrl(s, b),
    { signal, priority: "high" },
  );
  if (!response.ok)
    throw Error(
      response.status === 403
        ? t(
            "Audiobookshelf denied the download. Check your account permissions.",
            "Audiobookshelf hat den Download abgelehnt. Prüfe deine Berechtigungen.",
          )
        : t("Book unavailable", "Buch nicht verfügbar") +
            " (" +
            response.status +
            ")",
    );
  const blob = await response.blob();
  if (!blob.size) throw Error(t("Empty book file", "Leere Buchdatei"));
  return blob;
}
export async function download(s: Session, b: Book) {
  const blob = await fetchBook(s, b);
  const cover = await fetch(art(s, b)!)
    .then((r) => (r.ok ? r.blob() : undefined))
    .catch(() => undefined);
  const id = diskKey(s, b.Id);
  await setMany(
    [
      [id, { book: b, cover }],
      ["file:" + id, blob],
    ],
    store,
  );
}
