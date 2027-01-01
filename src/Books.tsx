import { ReadingStats } from "./ReadingStats";
import React, { useEffect, useState, useRef } from "react";
import {
  BookOpen,
  Check,
  Heart,
  Download,
  Trash2,
  X,
  ChevronRight,
  CloudOff,
  LoaderCircle,
  LayoutGrid,
  List,
} from "lucide-react";
import { get, keys } from "idb-keyval";
import type { Connection as Session, Library } from "./library";
import {
  store,
  art,
  ebook,
  type Saved,
  author,
  series,
  format,
  position,
  download,
  remove,
  scope,
  diskKey,
  savedInfo,
  t,
  type Book,
} from "./bookStore";
import { tr } from "./i18n";
import "./books.css";
const Reader = React.lazy(() => import("./Reader"));
class ReaderBoundary extends React.Component<{
  children: React.ReactNode;
  close: () => void;
  retry: () => void;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <dialog
        className="readerFailure"
        onCancel={this.props.close}
        ref={(node) => {
          if (node && !node.open) node.showModal();
        }}
      >
        <h2>
          {t(
            "Could not display this book",
            "Buch konnte nicht angezeigt werden",
          )}
        </h2>
        <button className="primary" onClick={this.props.retry}>
          {t("Try again", "Erneut versuchen")}
        </button>
        <button className="secondary" onClick={this.props.close}>
          {tr("Close")}
        </button>
      </dialog>
    );
  }
}
function Cover({
  i,
  s,
  offline,
  missing,
  priority,
}: {
  i: Book;
  s: Session;
  offline: boolean;
  missing?: () => void;
  priority?: "high" | "low";
}) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!offline) {
      setUrl("");
      return;
    }
    let alive = true,
      local = "";
    savedInfo(s, i)
      .then((entry) => {
        if (alive && entry?.cover) {
          local = URL.createObjectURL(entry.cover);
          setUrl(local);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (local) URL.revokeObjectURL(local);
    };
  }, [i.Id, offline]);
  return (
    <span className="bookCover">
      <span>{i.Name}</span>
      <img
        src={url || art(s, i)}
        key={url || art(s, i)}
        loading="lazy"
        fetchPriority={priority}
        alt=""
        onError={(e) => {
          e.currentTarget.hidden = true;
          if (!offline || url) missing?.();
        }}
      />
    </span>
  );
}
function VolumeStack({
  books,
  s,
  offline,
}: {
  books: Book[];
  s: Session;
  offline: (b: Book) => boolean;
}) {
  const [failed, mark] = useState<Set<string>>(new Set());
  const covers = books.filter((b) => !failed.has(b.Id)).slice(0, 3);
  return (
    <span className="volumeStack">
      {covers.length ? (
        covers.map((i, n) => (
          <Cover
            key={i.Id}
            i={i}
            s={s}
            offline={offline(i)}
            priority={n ? "low" : "high"}
            missing={() => mark((old) => new Set(old).add(i.Id))}
          />
        ))
      ) : (
        <span className="bookCover">
          <span>{series(books[0])}</span>
        </span>
      )}
    </span>
  );
}
export type ReadingGroup = { label: string; ids?: string[] };
export default function BookLibrary({
  s,
  query,
  data,
  warn,
  page,
  selection,
  navigate,
}: {
  page: string;
  selection?: ReadingGroup;
  navigate: (name: string, selection: ReadingGroup) => void;
  s: Session;
  query: string;
  data?: Library;
  warn: (e: unknown) => void;
}) {
  const [items, show] = useState<Book[]>([]),
    [loading, wait] = useState(true),
    [error, fail] = useState(""),
    [detail, select] = useState<Book>(),
    [reading, open] = useState<Book>(),
    [local, files] = useState<Set<string>>(new Set()),
    [busy, working] = useState(""),
    [sort, order] = useState(
      selection?.ids
        ? "shelf"
        : page === "History"
          ? "recent"
          : page === "Series"
            ? "volume"
            : "title",
    ),
    [, update] = useState(0);
  const cache = "shelf:" + scope(s) + ":combined";
  const [attempt, setAttempt] = useState(0);
  const retryReader = () => setAttempt((n) => n + 1);
  const layoutKey = cache + ":layout";
  const [listView, setListView] = useState(
    () => localStorage.getItem(layoutKey) === "list",
  );
  const [shelves, setShelves] = useState<Record<string, string[]>>(() => {
    const saved = localStorage.getItem(cache + ":groups");
    if (saved) return JSON.parse(saved);
    const groups: Record<string, string[]> = Object.create(null);
    for (const { id } of s.libraries) {
      const previous: Record<string, string[]> = JSON.parse(
        localStorage.getItem("shelf:" + scope(s) + ":" + id + ":groups") ||
          "{}",
      );
      for (const [name, ids] of Object.entries(previous))
        groups[name] = [...new Set([...(groups[name] || []), ...ids])];
    }
    return groups;
  });
  const [newName, nameShelf] = useState("");
  const filter = selection?.label || "";
  const focusList = selection?.ids;
  const isHome = page === "Home" && !focusList;
  function toggleShelf(name: string, id: string) {
    const label = name.trim();
    if (!label || ["__proto__", "constructor", "prototype"].includes(label))
      return;
    const ids = Object.hasOwn(shelves, label) ? shelves[label] : [];
    const next = {
      ...shelves,
      [label]: ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id],
    };
    if (!next[label].length) delete next[label];
    localStorage.setItem(cache + ":groups", JSON.stringify(next));
    setShelves(next);
    nameShelf("");
  }
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let alive = true;
    wait(true);
    fail("");
    async function load() {
      const ids = await keys<string>(store).catch((e) => {
        if (s.offline) throw e;
        return [];
      });
      if (!alive) return;
      files(new Set(ids));
      const books = s.offline
        ? (
            await Promise.all(
              ids
                .filter((k) => k.startsWith(diskKey(s, "")))
                .map((k) => get<Saved>(k, store)),
            )
          ).flatMap((v) => (v ? [v.book] : []))
        : (data?.ebooks || []).map((b) => ebook(b, data?.progress[b.id]));
      if (alive)
        show(
          books.map((b) => ({
            ...b,
            UserData: JSON.parse(
              localStorage.getItem(diskKey(s, b.Id) + ":flags") || "{}",
            ),
          })),
        );
    }
    load()
      .catch((e) => {
        if (alive) fail(String(e));
      })
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, [cache, data, s.offline]);
  useEffect(() => {
    if (detail) dialog.current?.showModal();
  }, [detail?.Id]);
  async function copyNotes() {
    const text = items
      .flatMap((i) => {
        const notes = pos(i).marks || [];
        return notes.length
          ? [
              "## " + i.Name,
              ...notes.map(
                (m) =>
                  "> " +
                  m.label.replaceAll("\n", "\n> ") +
                  (m.note ? "\n\n" + m.note : ""),
              ),
            ]
          : [];
      })
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      warn(t("Notebook copied as Markdown", "Notizbuch als Markdown kopiert"));
    } catch {
      warn(t("Clipboard unavailable", "Zwischenablage nicht verfügbar"));
    }
  }
  const positions = new Map(items.map((i) => [i.Id, position(s, i)]));
  const pos = (i: Book) => positions.get(i.Id) ?? position(s, i),
    offline = (i: Book) => local.has(diskKey(s, i.Id));
  const filtered = items.filter((i) =>
    [i.Name, author(i), series(i), ...(i.Genres || [])]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const recent = filtered
    .filter((i) => pos(i).at)
    .sort((a, b) => pos(b).at - pos(a).at);
  function read(i: Book) {
    select(undefined);
    open(i);
  }
  function tile(i: Book) {
    const p = pos(i);
    return (
      <button
        key={i.Id}
        className="bookTile"
        onClick={() => select(i)}
        onContextMenu={(e) => {
          e.preventDefault();
          select(i);
        }}
      >
        <Cover i={i} s={s} offline={offline(i)} />
        <b>{i.Name}</b>
        <small>
          {(page === "Series" || (listView && (query || page !== "Home"))) &&
            !!i.IndexNumber &&
            t("Vol. ", "Band ") + i.IndexNumber + " · "}
          {author(i) || format(i).toUpperCase()}
        </small>
        <span>
          {offline(i) && <Download size={13} />}
          {i.UserData?.Played ? (
            <Check size={14} />
          ) : (
            p.fraction > 0 && Math.round(p.fraction * 100) + "%"
          )}
          {i.UserData?.IsFavorite && <Heart size={13} fill="currentColor" />}
        </span>
      </button>
    );
  }
  function shelf(label: string, books: Book[]) {
    return (
      !!books.length && (
        <section>
          <button
            className="bookHeading"
            onClick={() =>
              navigate(page, { label, ids: books.map((b) => b.Id) })
            }
          >
            {label}
            <ChevronRight />
          </button>
          <div className="bookStrip">{books.slice(0, 20).map(tile)}</div>
        </section>
      )
    );
  }
  const grouped = ["Authors", "Series", "Genres", "Collections"].includes(page);
  const groupNames = (i: Book) =>
    page === "Genres" ? i.Genres : [page === "Authors" ? author(i) : series(i)];
  const groups =
    !grouped || filter
      ? []
      : page === "Collections"
        ? Object.keys(shelves)
        : [...new Set(filtered.flatMap(groupNames).filter(Boolean))].sort(
            (a, b) => a.localeCompare(b),
          );
  const results = filtered
    .filter((i) => {
      if (focusList) return focusList.includes(i.Id);
      switch (page) {
        case "Collections":
          return shelves[filter]?.includes(i.Id);
        case "Authors":
        case "Series":
        case "Genres":
          return groupNames(i).includes(filter);
        case "Comics":
          return /^(cbz|cbr|cb7|cbt|zip)$/.test(format(i));
        case "Favorites":
          return i.UserData?.IsFavorite;
        case "Downloads":
          return offline(i);
        case "History":
          return !!pos(i).at;
        default:
          return true;
      }
    })
    .sort((a, b) =>
      sort === "volume"
        ? volumeOrder(a, b)
        : sort === "shelf" && focusList
          ? focusList.indexOf(a.Id) - focusList.indexOf(b.Id)
          : sort === "recent"
            ? pos(b).at - pos(a).at
            : sort === "added"
              ? b.DateCreated - a.DateCreated
              : sort === "author"
                ? author(a).localeCompare(author(b))
                : a.Name.localeCompare(b.Name, undefined, { numeric: true }),
    );
  async function action(i: Book, k: "Played" | "IsFavorite" | "file") {
    working(i.Id);
    try {
      if (k === "file") {
        const had = offline(i);
        if (had) {
          await remove(s, i);
          if (s.offline) {
            show(items.filter((b) => b.Id !== i.Id));
            select(undefined);
          }
        } else await download(s, i);
        files((old) => {
          const next = new Set(old);
          const id = diskKey(s, i.Id);
          if (had) next.delete(id);
          else next.add(id);
          return next;
        });
      } else {
        const yes = !i.UserData?.[k];
        const changed = { ...i, UserData: { ...i.UserData, [k]: yes } };
        const next = items.map((v) => (v.Id === i.Id ? changed : v));
        show(next);
        select((prev) => (prev?.Id === i.Id ? changed : prev));
        localStorage.setItem(
          diskKey(s, i.Id) + ":flags",
          JSON.stringify(changed.UserData),
        );
      }
    } catch (e) {
      warn(e);
      select(undefined);
    } finally {
      working("");
    }
  }
  const volumes = new Map<string, Book[]>();
  for (const i of items) {
    const group = series(i);
    if (!group) continue;
    if (!volumes.has(group)) volumes.set(group, []);
    volumes.get(group)!.push(i);
  }
  function volumeOrder(a: Book, b: Book) {
    return (
      (a.IndexNumber || Infinity) - (b.IndexNumber || Infinity) ||
      a.Name.localeCompare(b.Name, undefined, { numeric: true })
    );
  }
  for (const v of volumes.values()) v.sort(volumeOrder);
  function nextBook(i: Book) {
    const v = volumes.get(series(i));
    if (!v) return;
    return v[v.findIndex((b) => b.Id === i.Id) + 1];
  }
  const next = [
    ...new Set(
      recent
        .filter((i) => i.UserData?.Played || pos(i).fraction >= 0.999)
        .map(nextBook)
        .filter((b): b is Book => !!b && !b.UserData?.Played && !pos(b).at),
    ),
  ];
  const active = recent.find((i) => pos(i).fraction > 0 && !i.UserData?.Played);
  const bookGrid = (
    <>
      <div className="bookSort">
        <div
          className="bookLayout"
          role="group"
          aria-label={t("View", "Ansicht")}
        >
          {(
            [
              ["grid", LayoutGrid, t("Grid view", "Rasteransicht")],
              ["list", List, t("List view", "Listenansicht")],
            ] as const
          ).map(([mode, Icon, label]) => (
            <button
              key={mode}
              title={label}
              aria-label={label}
              aria-pressed={listView === (mode === "list")}
              onClick={() => {
                setListView(mode === "list");
                localStorage.setItem(layoutKey, mode);
              }}
            >
              <Icon />
            </button>
          ))}
        </div>
        <select
          value={sort}
          aria-label={t("Sort books", "Bücher sortieren")}
          onChange={(e) => order(e.target.value)}
        >
          {focusList && (
            <option value="shelf">
              {t("Shelf order", "Regalreihenfolge")}
            </option>
          )}
          {page === "Series" && (
            <option value="volume">
              {t("Series order", "Bandreihenfolge")}
            </option>
          )}
          <option value="title">{tr("Title")}</option>
          <option value="recent">{t("Last read", "Zuletzt gelesen")}</option>
          <option value="added">
            {t("Recently added", "Zuletzt hinzugefügt")}
          </option>
          <option value="author">{t("Author", "Autor")}</option>
        </select>
      </div>
      <div className={listView ? "bookGrid bookList" : "bookGrid"}>
        {results.map(tile)}
      </div>
      {!results.length && !loading && (
        <p>{t("No books here yet.", "Hier sind noch keine Bücher.")}</p>
      )}
    </>
  );
  return (
    <div className="bookHub">
      {isHome ? (
        loading && !items.length && <LoaderCircle className="spin" />
      ) : (
        <h1>
          {filter || tr(page === "Library" ? "All books" : page)}{" "}
          {loading && <LoaderCircle className="spin" />}
        </h1>
      )}
      {error && (
        <p>
          <CloudOff />{" "}
          {items.length
            ? t("Showing saved library", "Gespeicherte Bibliothek")
            : error}
        </p>
      )}
      {isHome ? (
        <>
          {active && (
            <button className="resumeBook" onClick={() => read(active)}>
              <Cover i={active} s={s} offline={offline(active)} />
              <div>
                <small>
                  {t("Continue reading", "Weiterlesen")} ·{" "}
                  {Math.round(pos(active).fraction * 100)}%
                </small>
                <h2>{active.Name}</h2>
                <p>{pos(active).chapter || author(active)}</p>
                <progress max={1} value={pos(active).fraction} />
              </div>
              <BookOpen />
            </button>
          )}
          {shelf(
            t("In progress", "Angefangen"),
            recent.filter(
              (i) =>
                i.Id !== active?.Id &&
                !i.UserData?.Played &&
                pos(i).fraction > 0,
            ),
          )}
          {shelf(t("Next in your series", "Weiter in deiner Reihe"), next)}
          {shelf(
            t("Recently added", "Zuletzt hinzugefügt"),
            [...items].sort((a, b) => b.DateCreated - a.DateCreated),
          )}
          {shelf(
            tr("Favorites"),
            items.filter((i) => i.UserData?.IsFavorite),
          )}
          {shelf(
            t("Finished", "Gelesen"),
            recent.filter((i) => i.UserData?.Played),
          )}
          {!items.length && !loading && !error && (
            <p>{t("No ebooks found.", "Keine E-Books gefunden.")}</p>
          )}
        </>
      ) : grouped && !filter ? (
        <div className={page === "Series" ? "seriesGrid" : "bookGroups"}>
          {page === "Series"
            ? groups.map((g) => {
                const books = volumes.get(g)!;
                const finished = books.filter(
                  (b) => b.UserData?.Played || pos(b).fraction >= 0.999,
                ).length;
                return (
                  <button
                    key={g}
                    className="seriesTile"
                    onClick={() => navigate(page, { label: g })}
                  >
                    <VolumeStack books={books} s={s} offline={offline} />
                    <strong>{g}</strong>
                    <small>
                      {books.length}{" "}
                      {books.length === 1
                        ? t("book", "Buch")
                        : t("books", "Bücher")}
                      {finished > 0 &&
                        " · " + finished + " " + t("read", "gelesen")}
                    </small>
                  </button>
                );
              })
            : groups.map((g) => (
                <button key={g} onClick={() => navigate(page, { label: g })}>
                  {g}
                  <ChevronRight />
                </button>
              ))}
          {!groups.length && !loading && (
            <p>
              {page === "Collections"
                ? t(
                    "Open a book to create a collection on this device.",
                    "Öffne ein Buch, um eine lokale Sammlung zu erstellen.",
                  )
                : t(
                    "No matching metadata from Audiobookshelf.",
                    "Keine passenden Metadaten von Audiobookshelf.",
                  )}
            </p>
          )}
        </div>
      ) : page === "Notebook" ? (
        <>
          <button
            className="secondary"
            disabled={!items.some((i) => pos(i).marks?.length)}
            onClick={copyNotes}
          >
            {t("Copy as Markdown", "Als Markdown kopieren")}
          </button>
          <div className="bookGroups">
            {items.flatMap(
              (i) =>
                pos(i).marks?.map((m) => (
                  <button
                    key={i.Id + m.value}
                    onClick={() => open({ ...i, anchor: m.value })}
                  >
                    <div>
                      <small>{i.Name}</small>
                      <p>{m.label}</p>
                      {m.note}
                    </div>
                  </button>
                )) || [],
            )}
            {!items.some((i) => pos(i).marks?.length) && (
              <p>
                {t(
                  "Your bookmarks and highlights will appear here.",
                  "Hier erscheinen deine Lesezeichen und Markierungen.",
                )}
              </p>
            )}
          </div>
        </>
      ) : page === "Reading stats" && !focusList ? (
        <>
          <div className="readingNumbers">
            <div>
              <b>{items.filter((i) => i.UserData?.Played).length}</b>
              <small>{t("Finished", "Gelesen")}</small>
            </div>
            <div>
              <b>
                {Math.floor(
                  items.reduce((a, i) => a + (pos(i).seconds || 0), 0) / 60,
                )}{" "}
                min
              </b>
              <small>{t("On this device", "Auf diesem Gerät")}</small>
            </div>
            <div>
              <b>
                {items.reduce((a, i) => a + (pos(i).marks?.length || 0), 0)}
              </b>
              <small>{t("Passages", "Textstellen")}</small>
            </div>
          </div>
          <ReadingStats
            id={scope(s)}
            total={items.reduce((a, i) => a + (pos(i).seconds || 0), 0)}
            online={!s.offline}
          />
          {shelf(t("Reading history", "Leseverlauf"), recent)}
        </>
      ) : (
        bookGrid
      )}
      {detail && (
        <dialog
          ref={dialog}
          className="bookDetail"
          onCancel={() => select(undefined)}
        >
          <button
            className="icon"
            onClick={() => select(undefined)}
            aria-label={tr("Close")}
          >
            <X />
          </button>
          <Cover i={detail} s={s} offline={offline(detail)} />
          <div>
            <small>
              {[
                format(detail).toUpperCase(),
                detail.ProductionYear,
                series(detail),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
            <h2>{detail.Name}</h2>
            <button
              className="bookAuthor"
              onClick={() => {
                navigate("Authors", { label: author(detail) });
                select(undefined);
              }}
            >
              {author(detail)}
            </button>
            <div className="bookActions">
              <button className="primary" onClick={() => read(detail)}>
                <BookOpen />
                {pos(detail).fraction
                  ? t("Resume", "Weiterlesen")
                  : t("Read", "Lesen")}
              </button>
              <button
                className="icon"
                title={tr("Favorites")}
                disabled={!!busy}
                onClick={() => action(detail, "IsFavorite")}
              >
                <Heart
                  fill={detail.UserData?.IsFavorite ? "currentColor" : "none"}
                />
              </button>
              <button
                className="icon"
                disabled={
                  !!busy ||
                  (!offline(detail) && (s.offline || s.download === false))
                }
                title={
                  offline(detail)
                    ? t("Remove download", "Download entfernen")
                    : tr("Download")
                }
                onClick={() => action(detail, "file")}
              >
                {busy === detail.Id ? (
                  <LoaderCircle className="spin" />
                ) : offline(detail) ? (
                  <Trash2 />
                ) : (
                  <Download />
                )}
              </button>
            </div>
            <button
              className="bookPlayed"
              disabled={!!busy}
              onClick={() => action(detail, "Played")}
            >
              <Check />
              {detail.UserData?.Played
                ? t("Mark unread", "Als ungelesen markieren")
                : t("Mark as read", "Als gelesen markieren")}
            </button>
            <p>{detail.Overview}</p>
            <div className="bookLists">
              <b>
                {t("Collections on this device", "Sammlungen auf diesem Gerät")}
              </b>
              {Object.entries(shelves).map(([name, ids]) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={ids.includes(detail.Id)}
                    onChange={() => toggleShelf(name, detail.Id)}
                  />
                  {name}
                </label>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  toggleShelf(newName, detail.Id);
                }}
              >
                <input
                  placeholder={t("New collection", "Neue Sammlung")}
                  value={newName}
                  maxLength={70}
                  onChange={(e) => nameShelf(e.target.value)}
                />
                <button
                  disabled={
                    !newName.trim() || Object.hasOwn(shelves, newName.trim())
                  }
                >
                  {t("Create", "Erstellen")}
                </button>
              </form>
            </div>
          </div>
        </dialog>
      )}
      {reading && (
        <ReaderBoundary
          key={JSON.stringify([reading.Id, attempt])}
          close={() => open(undefined)}
          retry={retryReader}
        >
          <React.Suspense fallback={<LoaderCircle className="spin" />}>
            <Reader
              retry={retryReader}
              s={s}
              book={reading}
              next={nextBook(reading)}
              read={read}
              close={() => {
                open(undefined);
                update((n) => n + 1);
              }}
            />
          </React.Suspense>
        </ReaderBoundary>
      )}
    </div>
  );
}
