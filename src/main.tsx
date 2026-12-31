import { languageCode } from "./language";
import { Favorites } from "./favorites";
import { UpdateProvider } from "./Updates";
import { tr, german, useLanguage } from "./i18n";
import { About } from "./About";
import { Admin } from "./Admin";
import { DownloadView, DownloadActions } from "./DownloadView";
import { downloads as cache } from "./downloads";
import { Settings, SpeedControl } from "./Settings";
import BookLibrary, { type ReadingGroup } from "./Books";
import {
  editions,
  ebook,
  sync as syncReading,
  type Book as Ebook,
} from "./bookStore";
import { BookOpen, ArrowDownToLine, Info } from "lucide-react";
import React, {
  useMemo,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  NotebookPen,
  PanelsTopLeft,
  Podcast,
  House,
  LibraryBig,
  Layers3,
  Users,
  Mic,
  Tags,
  GalleryVerticalEnd,
  ListMusic,
  Search,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Play,
  Pause,
  Plus,
  Check,
  SkipBack,
  SkipForward,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  Timer,
  Bookmark,
  ListOrdered,
  ListEnd,
  X,
  Headphones,
  EyeOff,
  CircleCheck,
  ArrowRight,
  ArrowUp,
  Trash2,
  AudioLines,
  Heart,
  LayoutGrid,
  Rows3,
  History,
  LoaderCircle,
  Minimize2,
  Maximize2,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./style.css";
import "./listening.css";
import { ChartColumn, Pencil } from "lucide-react";
import { group } from "./library";
import { Bookmarks, options, restoreQueue, seriesNext } from "./listening";
import {
  Sleep,
  Positions,
  Travel,
  SeriesOverview,
  Statistics,
  finish,
} from "./ListeningViews";
import mobileStyles from "./mobile.css?inline";
import { android, compact as phoneLayout } from "./android";
import { Menu, Ellipsis, ChevronUp } from "lucide-react";
const Reader = React.lazy(() => import("./Reader"));
// Keep phone styles out of the small, resizable Windows mini player.
if (android || !isTauri()) {
  const style = document.createElement("style");
  style.textContent = mobileStyles;
  document.head.append(style);
}

declare global {
  interface Window {
    sonoraTransport?: (id: number) => void;
    sonoraBack?: () => boolean;
  }
}
import {
  api,
  library,
  forgetCatalogs,
  ensureDetails,
  loadLists,
  sampleConnection,
  clock,
  lengthOf,
  byName,
  type Book,
  type Library,
  type Connection,
  type Group,
} from "./library";
import { player as p } from "./player";

function Logo() {
  return (
    <div className="logo">
      <img src="/sonora.svg" />
      Sonora
    </div>
  );
}
function Icon({
  label,
  click,
  children,
  active = false,
  disabled = false,
}: {
  label: string;
  click: () => void;
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon " + (active ? "active" : "")}
      aria-label={label}
      title={label}
      onClick={click}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function LanguageTag({ language }: { language?: string }) {
  if (!language) return null;
  const code = languageCode(language);
  if (!code) return null;
  return (
    <span className="book-language" title={language}>
      {code}
    </span>
  );
}
function Cover({ b, badge }: { b: Book; badge?: boolean }) {
  const [broken, set] = useState(false);
  const seed = Number(
    b.sample
      ? b.key
      : b.title.split("").reduce((n, c) => n + c.charCodeAt(0), 0),
  );
  return (
    <div className={"cover art" + (seed % 9)}>
      {b.cover && !broken ? (
        <img loading="lazy" src={b.cover} alt="" onError={() => set(true)} />
      ) : (
        <>
          <small>{b.author}</small>
          <strong>{b.title}</strong>
          <i />
          <em />
        </>
      )}
      {badge && <LanguageTag language={b.language} />}
    </div>
  );
}
function Artwork({ book, close }: { book: Book; close?: () => void }) {
  const [fallback, set] = useState(false);
  return (
    <div
      className="artwork"
      role={close ? "dialog" : "region"}
      aria-label={tr(close ? "Now playing artwork" : "Now playing")}
      onClick={close}
    >
      {close && (
        <button
          autoFocus
          className="icon"
          aria-label={tr("Close artwork")}
          onClick={(e) => {
            e.stopPropagation();
            close();
          }}
        >
          <X />
        </button>
      )}
      {book.cover && !fallback ? (
        <img
          className="original"
          src={book.cover + "?raw=1"}
          alt={book.title + " " + tr("cover")}
          onError={() => set(true)}
        />
      ) : (
        <Cover b={book} />
      )}
      <div>
        <strong>{book.title}</strong>
        <p>
          {book.author} · {finish(p.duration - p.time)}
        </p>
      </div>
    </div>
  );
}
function App() {
  useLanguage();
  const [connection, set] = useState<Connection>(),
    [restoring, setRestoring] = useState(isTauri()),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [server, setServer] = useState(
      localStorage.server === "Local preview" ? "" : localStorage.server || "",
    );
  async function enter(c: Connection) {
    await cache.init(c);
    if (c.media) localStorage.server = c.server;
    p.media = c.media;
    set(c);
  }
  async function connect(
    server: string,
    username = "",
    password = "",
    remember = true,
  ) {
    wait(true);
    warn("");
    try {
      const c = await invoke<Connection | null>("connect", {
        server,
        username,
        password,
        remember,
      });
      if (c) await enter({ ...c, remember });
    } catch (e) {
      if (
        !server &&
        /sending request|timed out|connect|50[0234]/i.test(String(e))
      ) {
        try {
          await enter(await invoke<Connection>("offline"));
          return;
        } catch {}
      }
      warn(String(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (isTauri()) {
      const restore = async () => {
        if (!navigator.onLine) {
          try {
            await enter(await invoke<Connection>("offline"));
            return;
          } catch {
            // No saved offline account. Continue through normal sign-in.
          }
        }
        await connect("");
      };
      void restore().finally(() => setRestoring(false));
      if (android) return;
      const w = getCurrentWindow();
      w.onCloseRequested(async (e) => {
        e.preventDefault();
        await Promise.race([p.stop(), new Promise((r) => setTimeout(r, 4000))]);
        await w.destroy();
      });
    }
  }, []);
  const reconnectNow = useRef(() => {});
  const signingOut = useRef(false);
  useEffect(() => {
    const current = connection;
    if (!current?.scope) return;
    signingOut.current = false;
    let cancelled = false,
      running = false,
      delay = 5000,
      timer: number;
    async function retry(manual = false) {
      if (cancelled || running || signingOut.current || !current) return;
      if (!current.offline) {
        await cache.flushListening(manual);
        return;
      }
      clearTimeout(timer);
      running = true;
      try {
        const next = await invoke<Connection | null>("connect", {
          server: "",
          username: "",
          password: "",
          remember: true,
          reconnectScope: current.scope,
        });
        if (!next || next.scope !== current.scope)
          throw Error("Account changed");
        if (cancelled || signingOut.current || cache.c !== current) return;
        // Keep the audio element, queue and download records alive across reconnection.
        if (p.session?.id === "offline") await p.sync();
        if (cancelled || signingOut.current || cache.c !== current) return;
        cache.c = next;
        void cache.fillCovers();
        p.media = next.media;
        set(next);
      } catch (e) {
        if (cancelled || signingOut.current) return;
        if (manual || /sign in|401|403/i.test(String(e))) p.warn(String(e));
        delay = Math.min(60000, delay * 2);
        timer = window.setTimeout(() => void retry(), delay);
      } finally {
        running = false;
      }
    }
    const online = () => void retry(true);
    const resume = () => {
      if (document.visibilityState === "visible" && current.offline)
        void retry();
    };
    if (android) document.addEventListener("visibilitychange", resume);
    reconnectNow.current = online;
    window.addEventListener("online", online);
    if (current.offline) timer = window.setTimeout(() => void retry(), delay);
    else timer = window.setInterval(() => void retry(), 5000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", resume);
      reconnectNow.current = () => {};
    };
  }, [connection]);
  if (restoring)
    return (
      <div className="startup" role="status">
        <Logo />
        <p>
          <LoaderCircle className="spin" />
          {tr("Connecting…")}
        </p>
      </div>
    );
  if (connection)
    return (
      <Shell
        c={connection}
        reconnect={() => reconnectNow.current()}
        logout={async () => {
          signingOut.current = true;
          await p.stop();
          p.queue = [];
          p.queueKey = "";
          p.offlineKeys = undefined;
          p.sleep = 0;
          if (connection.media) {
            await cache.cancel();
            await invoke("disconnect");
            await forgetCatalogs(connection).catch(() => {});
            cache.saved.clear();
            cache.c = undefined;
          }
          set(undefined);
        }}
      />
    );
  return (
    <div className="welcome">
      <article>
        <Logo />
        <div className="intro">
          <small>{tr("YOUR AUDIOBOOKSHELF PLAYER")}</small>
          <h1>
            {tr("Find your place.")}
            <br />
            <span>{tr("Press play.")}</span>
          </h1>
          <p>{tr("Books, podcasts and playlists, all in one place.")}</p>
        </div>
        <div className="poster">
          {Array.from({ length: 37 }, (_, i) => (
            <i
              key={i}
              style={{
                height:
                  15 + Math.abs(Math.cos(i * 0.32) * Math.sin(i * 0.86)) * 155,
              }}
            />
          ))}
        </div>
      </article>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          connect(
            server.trim(),
            String(f.get("username")).trim(),
            String(f.get("password")),
            !!f.get("remember"),
          );
        }}
      >
        <h2>{tr("Connect to your server")}</h2>
        <p>{tr("Sign in with your Audiobookshelf account.")}</p>
        <label>
          {tr("Server URL")}
          <input
            type="url"
            required
            placeholder="https://books.example.com"
            value={server}
            onChange={(e) => setServer(e.target.value)}
          />
        </label>
        {server.startsWith("http:") && (
          <div className="warning">
            {tr(
              "HTTP sends your password unencrypted. Use HTTPS outside a trusted local network.",
            )}
          </div>
        )}
        <label>
          {tr("Username")}
          <input name="username" required autoComplete="username" />
        </label>
        <label>
          {tr("Password")}
          <input
            type="password"
            name="password"
            autoComplete="current-password"
          />
        </label>
        <label className="check">
          <input type="checkbox" name="remember" defaultChecked />{" "}
          {tr("Remember me on this device")}
        </label>
        {error && <div className="warning">{tr(error)}</div>}
        <button className="primary" disabled={busy}>
          {busy ? tr("Connecting…") : tr("Sign in")}
          <ArrowRight />
        </button>
        <button
          type="button"
          className="preview"
          disabled={busy}
          onClick={() => enter(sampleConnection)}
        >
          {tr("Explore the sample library")}
        </button>
      </form>
    </div>
  );
}
type View = {
  selection?: ReadingGroup;
  name: string;
  group?: Group;
  book?: Book;
  saved?: {
    query: string;
    sort: string;
    filter: string;
    count: number;
    scroll: number;
  };
};
const ebookNav = {
  Home: House,
  Library: BookOpen,
  Series: Layers3,
  Collections: GalleryVerticalEnd,
  Authors: Users,
  Genres: Tags,
  Comics: PanelsTopLeft,
  Favorites: Heart,
  History,
  "Reading stats": ChartColumn,
  Notebook: NotebookPen,
};
const nav = {
  Home: House,
  Library: LibraryBig,
  Series: Layers3,
  Collections: GalleryVerticalEnd,
  Playlists: ListMusic,
  Authors: Users,
  Narrators: Mic,
  Genres: Tags,
  Favorites: Heart,
  History: History,
  Statistics: ChartColumn,
  Bookmarks: Bookmark,
};
function Shell({
  c,
  logout,
  reconnect,
}: {
  c: Connection;
  logout: () => Promise<void>;
  reconnect: () => void;
}) {
  const admin =
    !!c.media && !c.offline && (c.role === "admin" || c.role === "root");

  const [browse, setBrowse] = useState(false);
  const [artwork, expand] = useState(false);
  const [menu, setMenu] = useState<{
    book: Book;
    x: number;
    y: number;
    keyboard: boolean;
    target: HTMLElement;
  } | null>(null);
  const [resetBook, askReset] = useState<Book>();
  const edits = useRef(new Set<string>());
  const menuRef = useRef<HTMLDivElement>(null);
  function context(e: React.MouseEvent<HTMLElement>, book: Book) {
    if (book.episodes || mini) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({
      book,
      x: e.clientX || rect.left + 10,
      y: e.clientY || rect.top + 10,
      keyboard: !e.clientX && !e.clientY,
      target: e.currentTarget,
    });
  }
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
    (menu.keyboard ? el.querySelector("button") : el)?.focus({
      preventScroll: true,
    });
    const close = () => setMenu(null);
    const anchor = menu.target.getBoundingClientRect();
    const outside = (e: Event) => {
      if (e.type === "scroll") {
        const rect = menu.target.getBoundingClientRect();
        if (rect.top === anchor.top && rect.left === anchor.left) return;
      }
      if (!el.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menu]);
  const artButton = useRef<HTMLButtonElement>(null);
  const restoreScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (restoreScroll.current != null) {
      main.current?.scrollTo(0, restoreScroll.current);
      restoreScroll.current = null;
    }
  });
  const [mini, compact] = useState(false);
  const restore = useRef({ width: 1380, height: 890, max: false });
  async function miniPlayer() {
    const w = getCurrentWindow();
    try {
      if (!mini) {
        restore.current = {
          width: window.innerWidth,
          height: window.innerHeight,
          max: await w.isMaximized(),
        };
        if (restore.current.max) await w.unmaximize();
        await w.setMinSize(new LogicalSize(380, 164));
        await w.setSize(new LogicalSize(450, 164));
        await w.setAlwaysOnTop(true);
        show("");
        compact(true);
      } else {
        await w.setAlwaysOnTop(false);
        await w.setMinSize(new LogicalSize(940, 620));
        await w.setSize(
          new LogicalSize(restore.current.width, restore.current.height),
        );
        if (restore.current.max) await w.maximize();
        compact(false);
      }
    } catch (e) {
      warn(String(e));
    }
  }
  const hasLibraries = c.libraries.length > 0;
  const [reading, read] = useState<Ebook>();
  const [data, setData] = useState<Library>(),
    [loading, load] = useState(false),
    [slow, setSlow] = useState(false),
    [error, warn] = useState(""),
    [notice, message] = useState("");
  const paired = useMemo(
    () =>
      editions(
        data?.books || [],
        (data?.ebooks || []).map((x) => ebook(x, data?.progress[x.id])),
      ),
    [data],
  );
  const companion = (x: Book) =>
    paired.text.get(x.id) ??
    (x.ebookFormat ? ebook(x, data?.progress[x.id]) : undefined);
  const [undo, setUndo] = useState<(() => void) | undefined>();
  function tell(text: string, action?: () => void) {
    message(text);
    setUndo(() => action);
  }
  const bookmarks = useMemo(() => new Bookmarks(c), [c]);
  const [editingBook, setEditingBook] = useState<Book>();
  const [editing, editMark] = useState<number>();
  const [markQuery, findMark] = useState("");
  useEffect(() => {
    if (!isTauri() || android || (!data && !p.book)) return;
    window.sonoraTransport = (id) => {
      if (!p.book || p.busy) return;
      if (id === 502) p.toggle();
      if (id === 501) p.seek(p.time - p.back);
      if (id === 503) p.seek(p.time + p.forward);
    };
    void invoke("thumbnail", {
      active: !!p.book && !p.busy,
      playing: p.playing,
      german: german(),
    }).catch(() => {});
    return () => {
      delete window.sonoraTransport;
    };
  }, [!!data, p.book, p.playing, p.busy, german()]);
  const modeKey = "sonora.mode:" + (c.scope || "preview");
  const [mode, setMode] = useState(() => localStorage.getItem(modeKey));
  const ebooks =
    !!c.media &&
    (mode === "ebooks" ||
      (!mode && !!data?.ebooks?.length && !data.books.length));
  const [history, path] = useState<View[]>([
      { name: c.offline ? "Downloads" : "Home" },
    ]),
    [query, search] = useState(""),
    [sort, order] = useState("Default"),
    [filter, limit] = useState("All"),
    [rows, list] = useState(false);
  const [panel, show] = useState(""),
    [title, note] = useState(""),
    [, render] = useState(0),
    [count, more] = useState(60);
  const input = useRef<HTMLInputElement>(null),
    main = useRef<HTMLElement>(null),
    version = useRef(0);
  const [favorites] = useState(() => new Favorites(c));
  function syncFavorites(d: Library, token: number) {
    if (!c.media || c.offline) return;
    const current = () => version.current === token;
    void Promise.all(
      [...new Set(d.all.map((x) => x.libraryId))].map(
        (id) => id && favorites.sync(id, d, current),
      ),
    )
      .then(() => {
        if (current()) draw();
      })
      .catch(() => {
        if (current()) tell("Favorites could not sync. Refresh to retry.");
      });
  }
  const refresh = async () => {
    if (!hasLibraries) return;
    const token = ++version.current;
    p.scope = c.scope || "preview";
    const queueKey = "queue:" + p.scope + ":combined";
    if (localStorage.getItem(queueKey) === null) {
      const last =
        localStorage.getItem("last-library:" + p.scope) ||
        localStorage.library ||
        c.libraries[0]?.id;
      const previous = localStorage.getItem("queue:" + p.scope + ":" + last);
      if (previous) localStorage.setItem(queueKey, previous);
    }
    if (p.queueKey !== queueKey) {
      p.queueKey = queueKey;
      p.offlineKeys = undefined;
      p.queue = [];
    }
    load(true);
    setSlow(false);
    const slowTimer = setTimeout(() => {
      if (token === version.current) setSlow(true);
    }, 4000);
    warn("");
    try {
      const saved = [...cache.saved.values()].filter((r) =>
        r.sizes.some(Boolean),
      );
      const offlineBooks = saved.map((r) => r.book);
      const d: Library = c.offline
        ? {
            username: c.username!,
            books: offlineBooks,
            all: offlineBooks,
            marks: [],
            groups: {
              Series: group(
                offlineBooks,
                (x) => x.series.map((s) => s.name),
                true,
              ),
              Authors: [],
              Genres: [],
              Collections: [],
              Playlists: [],
              Narrators: [],
            },
            progress: Object.fromEntries(
              saved
                .filter((r) => r.progress)
                .map((r) => [r.book.key, r.progress!]),
            ),
          }
        : await library(
            c,
            (partial, cached) => {
              if (token !== version.current || data) return;
              bookmarks.merge(partial);
              if (cached) {
                p.offlineKeys = undefined;
                p.queue = restoreQueue(queueKey, partial);
              }
              setData(partial);
            },
            () => token === version.current,
          );

      if (token === version.current) {
        bookmarks.merge(d);
        void bookmarks
          .sync(d, () => token === version.current)
          .catch(() => {
            if (token === version.current)
              tell("Bookmarks saved locally. Refresh to retry.");
          });
        setData(d);
        if (d.incomplete)
          warn(
            german()
              ? "Einige Bibliotheken konnten nicht geladen werden."
              : "Some libraries could not be loaded. Refresh to retry.",
          );
        if (!d.incomplete && !c.offline && c.media)
          void cache
            .reconcile(d.all, d.progress)
            .then(() => {
              if (version.current === token) {
                render((n) => n + 1);
                void cache
                  .cleanup(() => p.book?.key)
                  .catch((e) => warn(String(e)));
              }
            })
            .catch((e) => warn(String(e)));
        p.offlineKeys = c.offline
          ? new Set(d.all.map((b) => b.key))
          : undefined;
        p.queue = restoreQueue(queueKey, d);
        syncFavorites(d, token);
      }
    } catch (e) {
      if (token === version.current) warn(String(e));
    } finally {
      clearTimeout(slowTimer);
      if (token === version.current) {
        load(false);
        setSlow(false);
      }
    }
  };
  const wasOffline = useRef(c.offline);
  useEffect(() => {
    if (wasOffline.current && !c.offline) tell("Back online");
    wasOffline.current = c.offline;
  }, [c.offline]);
  useEffect(() => {
    refresh();
    return () => {
      version.current++;
    };
  }, [c]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => tell(""), undo ? 8000 : 2600);
      return () => clearTimeout(t);
    }
  }, [notice, undo]);
  const draw = () => render((x) => x + 1);
  cache.warn = warn;
  cache.update = draw;
  p.update = draw;
  p.nextVolume = (b) => seriesNext(data, b);
  p.warn = warn;
  p.progress = (b, v) => {
    if (data) {
      data.progress[b.key] = v;
      draw();
    }
  };
  p.resume = (b) => (prog(b)?.isFinished ? 0 : prog(b)?.currentTime || 0);
  useEffect(() => {
    if (!p.book && artwork) expand(false);
  }, [artwork, p.book]);
  useEffect(() => {
    if (c.offline || !data?.ebooks?.length) return;
    const retry = () => {
      for (const x of data.ebooks || [])
        void syncReading(c, x.id).catch(() => {});
    };
    retry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [c, data]);
  const v = history.at(-1)!,
    view = query ? "Search" : v.name,
    b = query ? undefined : v.book,
    g = query ? undefined : v.group;
  const [detailError, detailFail] = useState(false);
  const [listError, listFail] = useState(false);
  const [retry, again] = useState(0);
  useEffect(() => {
    detailFail(false);
    if (!b?.needsDetails || c.offline) return;
    let cancelled = false;
    ensureDetails(b)
      .then(() => {
        if (!cancelled) draw();
      })
      .catch(() => {
        if (!cancelled) detailFail(true);
      });
    return () => {
      cancelled = true;
    };
  }, [b, retry]);
  useEffect(() => {
    listFail(false);
    if (
      !data ||
      !hasLibraries ||
      ebooks ||
      loading ||
      data.groups[view] ||
      !(view === "Collections" || view === "Playlists")
    )
      return;
    let cancelled = false;
    loadLists(view, data)
      .then(() => {
        if (!cancelled) draw();
      })
      .catch(() => {
        if (!cancelled) listFail(true);
      });
    return () => {
      cancelled = true;
    };
  }, [data, hasLibraries, ebooks, view, loading, retry]);

  function reset() {
    expand(false);
    setBrowse(false);
    search("");
    order("Default");
    limit("All");
    more(60);
    main.current?.scrollTo(0, 0);
  }
  function switchMode(next: boolean) {
    if (next === ebooks) {
      setBrowse(false);
      return;
    }
    const value = next ? "ebooks" : "audio";
    localStorage.setItem(modeKey, value);
    setMode(value);
    reset();
    show("");
    setMenu(null);
    path([{ name: c.offline ? "Downloads" : "Home" }]);
  }
  function browseBooks(name: string, selection: ReadingGroup) {
    reset();
    path((h) => [...h.slice(-40), { name, selection }]);
  }
  function go(name: string, group?: Group, book?: Book) {
    reset();
    if (
      v.name === name &&
      !group &&
      !book &&
      !v.group &&
      !v.book &&
      !v.selection
    )
      return;
    path((h) => [...h.slice(-40), { name, group, book }]);
  }
  function settings() {
    expand(false);
    setBrowse(false);
    show("");
    if (view === "Settings") {
      main.current?.scrollTo(0, 0);
      return;
    }
    const saved = {
      query,
      sort,
      filter,
      count,
      scroll: main.current?.scrollTop || 0,
    };
    reset();
    path((h) => [...h.slice(-40), { name: "Settings", saved }]);
  }
  const back = () => {
    if (!query && v.saved) {
      search(v.saved.query);
      order(v.saved.sort);
      limit(v.saved.filter);
      more(v.saved.count);
      restoreScroll.current = v.saved.scroll;
      path((h) => h.slice(0, -1));
      return;
    }
    reset();
    if (!query) path((h) => (h.length > 1 ? h.slice(0, -1) : h));
  };
  const open = (b: Book) =>
    b.episodes
      ? go("Podcast", {
          name: b.title,
          books: b.episodes,
          description: b.description,
        })
      : go("Details", undefined, b);
  function closeArt() {
    expand(false);
    artButton.current?.focus();
  }
  const drawer = (s: string) => {
    if (!phoneLayout()) expand(false);
    editMark(undefined);
    note("");
    show(panel === s ? "" : s);
  };
  useEffect(() => {
    p.updateTimer();
    window.sonoraBack = () => {
      const dialog = document.querySelector(
        ".bookReader[open],.bookDetail[open]",
      );
      if (dialog) {
        dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
        return true;
      }
      if (resetBook) askReset(undefined);
      else if (menu) setMenu(null);
      else if (panel) show("");
      else if (browse) setBrowse(false);
      else if (artwork) closeArt();
      else if (query || history.length > 1) back();
      else return false;
      return true;
    };
    return () => {
      delete window.sonoraBack;
    };
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.querySelector(".bookReader[open],.bookDetail[open]")
      )
        return;
      if (e.key === "Escape" && phoneLayout() && !resetBook) {
        window.sonoraBack?.();
        return;
      }
      if (resetBook) return;
      if (menu) {
        if (e.key === "Escape" || e.key === "Tab") {
          setMenu(null);
          menu.target.querySelector("button")?.focus({ preventScroll: true });
        }
        return;
      }
      if (artwork && e.key === "Escape") {
        closeArt();
        return;
      }
      if (mini && e.key === "Escape") {
        miniPlayer();
        return;
      }
      if (e.ctrlKey && e.key === "k") {
        e.preventDefault();
        if (artwork) {
          expand(false);
          requestAnimationFrame(() => input.current?.focus());
          return;
        }
        input.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (panel) show("");
        else back();
        return;
      }
      if (
        (e.target as HTMLElement).closest(
          "input,select,textarea,[contenteditable=true]",
        )
      )
        return;
      if (
        e.code === "Space" &&
        (e.target as HTMLElement).closest("button,summary,a")
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        p.toggle();
      }
      if (e.key === "ArrowRight") p.seek(p.time + p.forward);
      if (e.key === "ArrowLeft") p.seek(p.time - p.back);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const prog = (x: Book) =>
      data?.progress[x.key] ?? cache.saved.get(x.key)?.progress,
    finished = (x: Book) => prog(x)?.isFinished;
  const pos = (x: Book) =>
    p.book?.key === x.key ? p.time : prog(x)?.currentTime || 0;
  const percent = (x: Book) =>
    finished(x) ? 100 : Math.min(100, (pos(x) / (x.duration || 1)) * 100);
  const playable = (x: Book) => !x.episodes && x.duration > 0;
  const play = (x: Book, at?: number) => {
    if (x.key === p.book?.key) {
      if (at != null) p.seek(at, true);
      else p.toggle();
    } else p.start(x, at);
  };
  const add = (...items: Book[]) => {
    const books = items.filter(playable);
    p.queue.push(...books);
    p.saveQueue();
    tell(
      german()
        ? books.length + " Titel zur Warteschlange hinzugefügt"
        : "Added " + books.length + " to queue",
    );
    draw();
  };
  const playAll = (items: Book[]) => {
    const books = items.filter(playable);
    if (books.length) {
      p.queue = books.slice(1);
      p.saveQueue();
      p.start(books[0]);
    }
  };
  const favorite = (x: Book) => {
    favorites.toggle(x);
    draw();
    if (data && !loading) syncFavorites(data, version.current);
  };
  const inProgress = (x: Book) =>
    !finished(x) && pos(x) > 0 && !prog(x)?.hideFromContinueListening;
  async function changeProgress(x: Book, action: "hide" | "finish" | "reset") {
    if (!data || c.offline || edits.current.has(x.key)) return;
    edits.current.add(x.key);
    warn("");
    try {
      if (p.book?.key === x.key) {
        if (action === "hide") await p.sync();
        else await p.stop();
      }
      const path = "me/progress/" + x.id + (x.episode ? "/" + x.episode : "");
      const previous = prog(x);
      const token = version.current;
      if (c.media) {
        if (action === "finish") {
          await api(path, "PATCH", {
            isFinished: true,
            currentTime: x.duration,
            duration: x.duration,
            progress: 1,
          });
        } else {
          // Audiobookshelf uses the progress record ID for these two actions.
          const id = previous?.id ?? (await api(path))?.id;
          if (!id) throw tr("Refresh the library and try again.");
          if (action === "hide")
            await api("me/progress/" + id + "/remove-from-continue-listening");
          else await api("me/progress/" + id, "DELETE");
        }
      }
      if (cache.c !== c && c.media) return;
      const updated =
        action === "reset"
          ? undefined
          : action === "finish"
            ? {
                id: previous?.id,
                currentTime: x.duration,
                isFinished: true,
                lastUpdate: Date.now(),
                duration: x.duration,
              }
            : previous && { ...previous, hideFromContinueListening: true };
      if (updated) data.progress[x.key] = updated;
      else delete data.progress[x.key];
      cache.store(x, updated, false);
      if (action !== "hide") cache.clearPending(x, Date.now());
      draw();
      tell(
        action === "hide"
          ? "Removed from In Progress. Your place is saved."
          : action === "finish"
            ? "Marked as listened"
            : "Progress reset",
        async () => {
          if (
            token !== version.current ||
            data.progress[x.key] !== updated ||
            edits.current.has(x.key)
          )
            return;
          edits.current.add(x.key);
          try {
            const prior = previous && {
              ...previous,
              id: action === "reset" ? undefined : previous.id,
              lastUpdate: Date.now(),
            };
            if (c.media) {
              if (prior)
                await api(path, "PATCH", {
                  currentTime: prior.currentTime,
                  duration: x.duration,
                  progress: prior.currentTime / (x.duration || 1),
                  isFinished: prior.isFinished,
                  hideFromContinueListening: !!prior.hideFromContinueListening,
                });
              else {
                const id = (await api(path))?.id;
                if (id && token === version.current)
                  await api("me/progress/" + id, "DELETE");
              }
            }
            if (token !== version.current || data.progress[x.key] !== updated)
              return;
            if (prior) data.progress[x.key] = prior;
            else delete data.progress[x.key];
            cache.store(x, prior, false);
            draw();
          } catch (e) {
            warn(String(e));
          } finally {
            edits.current.delete(x.key);
          }
        },
      );
    } catch (e) {
      warn(String(e));
    } finally {
      edits.current.delete(x.key);
    }
  }
  function bookmark(x: Book, time: number, remove = false) {
    if (!data) return;
    const mark = {
      libraryItemId: x.id,
      time: Math.floor(time),
      title: title.trim() || clock(time),
    };
    const old = data.marks.find(
      (m) => m.libraryItemId === x.id && m.time === mark.time,
    );
    const token = version.current;
    const sync = () =>
      bookmarks
        .sync(data, () => version.current === token)
        .catch(() => tell("Bookmarks saved locally. Refresh to retry."));
    bookmarks.change(data, mark, remove);
    note("");
    editMark(undefined);
    draw();
    tell(
      remove ? "Bookmark removed" : "Bookmark saved",
      old
        ? () => {
            if (version.current !== token) return;
            bookmarks.change(data, old);
            draw();
            void sync();
          }
        : undefined,
    );
    void sync();
  }
  const marks = (x: Book) =>
    data?.marks
      .filter(
        (m) =>
          m.libraryItemId === x.id &&
          (view !== "Bookmarks" ||
            panel === "Bookmarks" ||
            (x.title + " " + m.title + " " + clock(m.time))
              .toLowerCase()
              .includes(markQuery.trim().toLowerCase())),
      )
      .sort((a, b) => a.time - b.time)
      .map((m) => (
        <div className="line" key={m.time}>
          <button onClick={() => play(x, m.time)}>
            <Bookmark />
            {m.title}
            <time>{clock(m.time)}</time>
          </button>
          <Icon
            label={tr("Rename bookmark")}
            click={() => {
              editMark(m.time);
              note(m.title);
              show("Edit bookmark");
              setEditingBook(x);
            }}
          >
            <Pencil />
          </Icon>
          <Icon
            label={tr("Delete bookmark")}
            click={() => bookmark(x, m.time, true)}
          >
            <Trash2 />
          </Icon>
        </div>
      ));
  const playButton = (x: Book) => {
    const on = p.book?.key === x.key && p.playing;
    return (
      <button
        className="primary"
        disabled={!playable(x) || p.busy}
        onClick={() => play(x)}
      >
        {on ? <Pause /> : <Play />}
        {on
          ? tr("Pause")
          : !playable(x)
            ? tr("No audio")
            : finished(x)
              ? tr("Play again")
              : pos(x)
                ? tr("Resume")
                : tr("Play")}
      </button>
    );
  };
  const like = (x: Book) => (
    <Icon
      label={
        favorites.has(x.key)
          ? tr("Remove from favorites")
          : tr("Add to favorites")
      }
      active={favorites.has(x.key)}
      click={() => favorite(x)}
    >
      <Heart fill={favorites.has(x.key) ? "currentColor" : "none"} />
    </Icon>
  );
  async function quickDownload(x: Book, mode: "full" | "five") {
    warn("");
    tell("Preparing download…");
    try {
      await ensureDetails(x);
      if (cache.c !== c || !cache.enabled) return;
      if (!x.tracks.length) {
        tell("No audio");
        return;
      }
      const before = cache.jobs.length;
      cache.enqueue(x, finished(x) ? 0 : pos(x), mode, false, prog(x));
      tell(
        cache.jobs.length > before
          ? "Download queued"
          : "Files already saved or queued",
      );
    } catch (e) {
      tell("");
      warn(String(e));
    }
  }
  function bookMenu(x: Book) {
    const saved = cache.saved.get(x.key);
    const complete = saved?.sizes.length && saved.sizes.every(Boolean);
    const busy = cache.jobs.some((j) => j.book.key === x.key);
    function action(icon: React.ReactNode, label: string, run: () => void) {
      return (
        <button
          role="menuitem"
          onClick={() => {
            setMenu(null);
            run();
          }}
        >
          {icon}
          {tr(label)}
        </button>
      );
    }
    return (
      <div
        role="menu"
        tabIndex={-1}
        className="book-menu"
        ref={menuRef}
        aria-label={x.title}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const buttons = Array.from(
            e.currentTarget.querySelectorAll("button"),
          );
          const i = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          buttons[
            ((i < 0 && e.key === "ArrowUp" ? 0 : i) +
              (e.key === "ArrowDown" ? 1 : -1) +
              buttons.length) %
              buttons.length
          ].focus();
        }}
      >
        <strong>{x.title}</strong>
        {companion(x) && action(<BookOpen />, "Read", () => read(companion(x)))}
        {complete || busy
          ? action(
              complete ? <Check /> : <ArrowDownToLine />,
              complete ? "Downloaded" : "Downloading…",
              () => go("Downloads"),
            )
          : cache.enabled &&
            playable(x) &&
            !x.sample && (
              <>
                {action(
                  <ArrowDownToLine />,
                  x.episode ? "Download full episode" : "Download full book",
                  () => quickDownload(x, "full"),
                )}
                {!x.episode &&
                  action(<ListOrdered />, "Download next 5 chapters", () =>
                    quickDownload(x, "five"),
                  )}
              </>
            )}
        {!c.offline && playable(x) && (
          <div
            className="progress-actions"
            role="group"
            aria-label={tr("Progress")}
          >
            {inProgress(x) &&
              action(<EyeOff />, "Remove from In Progress", () =>
                changeProgress(x, "hide"),
              )}
            {!finished(x) &&
              action(<CircleCheck />, "Mark as listened", () =>
                changeProgress(x, "finish"),
              )}
            {(finished(x) || pos(x) > 0) &&
              action(
                <RotateCcw />,
                finished(x) ? "Mark as unplayed" : "Reset progress",
                () => askReset(x),
              )}
          </div>
        )}
        {playable(x) && action(<ListEnd />, "Add to queue", () => add(x))}
        {action(
          <Heart />,
          favorites.has(x.key) ? "Remove from favorites" : "Add to favorites",
          () => favorite(x),
        )}
        {action(<Info />, "Details", () => open(x))}
      </div>
    );
  }
  function card(x: Book, i: number) {
    const number =
      view === "Series"
        ? x.series.find((s) => s.name === g?.name)?.sequence
        : undefined;
    return (
      <div
        onContextMenu={(e) => context(e, x)}
        className="card"
        key={x.key + ":" + i}
      >
        <button className="item" onClick={() => open(x)}>
          <Cover b={x} badge />
          <div className="meta">
            <strong>
              {companion(x) && <BookOpen size={13} />}
              {x.title}
            </strong>
            <span>
              {number && (german() ? "Band " : "Vol. ") + number + " · "}
              {x.author}
            </span>
          </div>
        </button>
        {!x.episodes && (
          <button
            className="mobile-only book-more"
            aria-label={tr("More") + " · " + x.title}
            onClick={(e) => context(e, x)}
          >
            <Ellipsis />
          </button>
        )}
        {x.episodes ? (
          <small>
            {x.episodes.length} {tr("episodes")}
          </small>
        ) : (
          <>
            <div className="sub">
              {finished(x)
                ? tr("Finished")
                : !x.duration
                  ? tr("No audio")
                  : pos(x)
                    ? lengthOf(Math.max(0, x.duration - pos(x))) +
                      " " +
                      tr("left")
                    : lengthOf(x.duration)}
            </div>
            {percent(x) > 0 && (
              <div className="meter">
                <i style={{ width: percent(x) + "%" }} />
              </div>
            )}
          </>
        )}
        {playable(x) && (
          <button
            className="quick"
            disabled={p.busy}
            aria-label={
              tr(x.key === p.book?.key && p.playing ? "Pause" : "Play") +
              " " +
              x.title
            }
            onClick={() => play(x)}
          >
            {x.key === p.book?.key && p.playing ? <Pause /> : <Play />}
          </button>
        )}
      </div>
    );
  }
  function row(x: Book, i: number) {
    return (
      <div
        onContextMenu={(e) => context(e, x)}
        className="row"
        key={x.key + ":" + i}
      >
        <span>
          {(view === "Series" &&
            x.series.find((s) => s.name === g?.name)?.sequence) ||
            i + 1}
        </span>
        <button className="item" onClick={() => open(x)}>
          <Cover b={x} />
          <div className="meta">
            <strong>{x.title}</strong>
            <span>{x.author}</span>
          </div>
          <LanguageTag language={x.language} />
        </button>
        <time>
          {x.episodes
            ? x.episodes.length + " " + tr("episodes")
            : finished(x)
              ? tr("Finished")
              : lengthOf(x.duration)}
        </time>
        {playable(x) && (
          <>
            <Icon label={tr("Add to queue")} click={() => add(x)}>
              <Plus />
            </Icon>
            <Icon label={tr("Play or pause")} click={() => play(x)}>
              {p.book?.key === x.key && p.playing ? <Pause /> : <Play />}
            </Icon>
          </>
        )}
      </div>
    );
  }
  const all = data?.all || [],
    books = data?.books || [],
    recent = all
      .filter((x) => prog(x))
      .sort((a, b) => prog(b)!.lastUpdate - prog(a)!.lastUpdate);
  const ongoing = recent.filter(inProgress);
  const added = useMemo(
    () => [...all].sort((a, b) => b.added - a.added),
    [all],
  );
  const alphabetical = useMemo(
    () => books.slice().sort((a, b) => byName(a.title, b.title)),
    [books],
  );
  const hero =
    b ||
    ongoing[0] ||
    added.find(
      (x) => playable(x) && !prog(x)?.hideFromContinueListening && !finished(x),
    );
  function banner(x: Book) {
    const chapter = x.chapters.findLast((ch) => ch.start <= pos(x));
    return (
      <div
        onContextMenu={(e) => context(e, x)}
        className={"hero " + (b ? "detail" : "")}
      >
        {b ? (
          <div className="heroCover">
            <Cover key={x.key} b={x} badge />
          </div>
        ) : (
          <button
            className="heroCover"
            aria-label={x.title}
            onClick={() => open(x)}
          >
            <Cover key={x.key} b={x} badge />
          </button>
        )}
        <div className="copy">
          <small>
            <AudioLines />
            {b
              ? x.episode
                ? tr("PODCAST EPISODE")
                : tr("AUDIOBOOK")
              : pos(x) && !finished(x)
                ? tr("CONTINUE LISTENING")
                : tr("RECENTLY ADDED")}
          </small>
          <h1 onClick={() => !b && open(x)}>{x.title}</h1>
          <p>
            {x.author}
            {x.year ? "  ·  " + x.year : ""}
            {x.narrators.length
              ? "  /  " + tr("Read by") + " " + x.narrators.join(", ")
              : ""}
          </p>
          {x.duration > 0 && (
            <>
              <div className="reading">
                {chapter?.title || lengthOf(x.duration)}
                <span>
                  {finished(x)
                    ? tr("Finished")
                    : lengthOf((x.duration - pos(x)) / p.speed) +
                      " " +
                      tr("left") +
                      " · " +
                      finish(x.duration - pos(x))}
                </span>
              </div>
              <div className="meter">
                <i style={{ width: percent(x) + "%" }} />
              </div>
            </>
          )}
          <div className="actions">
            {playButton(x)}
            {companion(x) && (
              <button className="secondary" onClick={() => read(companion(x))}>
                <BookOpen />
                {tr("Read")}
              </button>
            )}
            <button
              className="mobile-only icon"
              aria-label={tr("More")}
              onClick={(e) => context(e, x)}
            >
              <Ellipsis />
            </button>
            {playable(x) && (
              <Icon label={tr("Add to queue")} click={() => add(x)}>
                <ListEnd />
              </Icon>
            )}
            {like(x)}
            {b && !c.offline && playable(x) && (
              <Icon
                label={finished(x) ? tr("Reset progress") : tr("Mark finished")}
                active={!!finished(x)}
                click={() =>
                  finished(x) ? askReset(x) : changeProgress(x, "finish")
                }
              >
                <Check />
              </Icon>
            )}
          </div>
        </div>
      </div>
    );
  }
  function shelf(name: string, items: Book[]) {
    return items.length ? (
      <section>
        <h2>
          {tr(name)}
          <button onClick={() => go(name, { name, books: items })}>
            {tr("Show all")} <ChevronRight />
          </button>
        </h2>
        <div className="rail">{items.slice(0, 6).map(card)}</div>
      </section>
    ) : null;
  }
  function groupCard(x: Group, i: number) {
    return (
      <button className="group" key={x.name + i} onClick={() => go(view, x)}>
        <div className="stack">
          {x.books
            .slice(0, 3)
            .reverse()
            .map((book, i) => (
              <Cover key={book.key + i} b={book} />
            ))}
          {!x.books.length && <LibraryBig />}
        </div>
        <strong>{x.name}</strong>
        <span>
          {x.books.length} {x.books.length === 1 ? tr("title") : tr("titles")}
          {view === "Series" &&
            " · " +
              x.books.filter(finished).length +
              " " +
              tr("Finished").toLowerCase()}
        </span>
      </button>
    );
  }
  function resultOptions() {
    return (
      <>
        <label>
          <span>{tr("Progress")}</span>
          <select
            aria-label={tr("Progress")}
            value={filter}
            onChange={(e) => limit(e.target.value)}
          >
            {["All", "Unplayed", "In progress", "Finished"].map((o) => (
              <option key={o} value={o}>
                {tr(o)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{tr("Sort")}</span>
          <select
            aria-label={tr("Sort")}
            value={sort}
            onChange={(e) => order(e.target.value)}
          >
            {["Default", "Title", "Author", "Newest", "Duration"].map((o) => (
              <option key={o} value={o}>
                {tr(o)}
              </option>
            ))}
          </select>
        </label>
      </>
    );
  }
  function content() {
    if (
      ebooks &&
      (view === "Search" ||
        view === "Downloads" ||
        Object.hasOwn(ebookNav, view))
    ) {
      if (!data)
        return (
          <p>
            {tr(
              loading
                ? "Loading your library…"
                : "Could not load this library. Try refreshing.",
            )}
          </p>
        );
      return (
        <BookLibrary
          key={JSON.stringify([view, v.selection?.label])}
          s={c}
          data={data}
          query={query}
          page={view}
          selection={query ? undefined : v.selection}
          navigate={browseBooks}
          audio={paired.audio}
          listen={(x) => {
            switchMode(false);
            open(x);
          }}
          pause={() => {
            if (p.playing) p.toggle();
          }}
          warn={(e) => tell(String(e))}
        />
      );
    }
    if (view === "About") return <About />;
    if (view === "Settings")
      return (
        <Settings
          c={c}
          username={
            c.media ? data?.username || c.username || "" : tr("Preview")
          }
          admin={admin}
          navigate={(name) =>
            go(ebooks && name === "Downloads" ? "Audio downloads" : name)
          }
          logout={() => logout().catch((e) => warn(String(e)))}
        />
      );
    if (view === "Server management" && admin) return <Admin c={c} />;
    if (view === "Statistics")
      return (
        <Statistics c={c} d={data} cover={(b) => <Cover b={b} />} open={open} />
      );
    if ((view === "Downloads" || view === "Audio downloads") && c.media)
      return (
        <>
          {data && cache.enabled && <Travel d={data} />}
          <DownloadView open={open} />
        </>
      );
    if (!hasLibraries)
      return <p>{tr("No libraries are available to this account.")}</p>;
    if (!data)
      return (
        <div>
          <p>
            {loading
              ? tr("Loading your library…")
              : tr("Could not load this library. Try refreshing.")}
          </p>
          {(!loading || slow) && (
            <button className="secondary" onClick={refresh}>
              <RefreshCw />
              {tr("Retry loading")}
            </button>
          )}
        </div>
      );
    if (b)
      return (
        <>
          {banner(b)}
          {b.needsDetails &&
            !c.offline &&
            (detailError ? (
              <button className="secondary" onClick={() => again((n) => n + 1)}>
                {tr("Retry chapter and download details")}
              </button>
            ) : (
              <p>{tr("Loading chapters…")}</p>
            ))}
          <DownloadActions
            book={b}
            time={finished(b) ? 0 : pos(b)}
            progress={prog(b)}
          />
          <div className="chips">
            {[
              ...b.series.map((s) => ["Series", s.name]),
              ...b.authors.map((a) => ["Authors", a]),
              ...b.genres.map((a) => ["Genres", a]),
            ].map(([kind, name]) => (
              <button
                key={kind + name}
                onClick={() =>
                  go(
                    kind,
                    data.groups[kind].find((t) => t.name === name),
                  )
                }
              >
                {name}
              </button>
            ))}
          </div>
          <p className="description">{b.description}</p>
          {!!marks(b)?.length && (
            <>
              <h2>{tr("Bookmarks")}</h2>
              {marks(b)}
            </>
          )}
          {!!b.chapters.length && (
            <>
              <h2>{tr("Chapters")}</h2>
              {chapters(b, b.chapters)}
            </>
          )}
        </>
      );
    if (view === "Home")
      return (
        <>
          {hero && banner(hero)}
          {shelf("In progress", ongoing)}
          {shelf("Recently added", added)}
          {shelf("From your library", alphabetical)}
          {!books.length && <p>{tr("This library is empty.")}</p>}
        </>
      );
    if (
      !g &&
      (view === "Collections" || view === "Playlists") &&
      !data.groups[view]
    )
      return (
        <>
          <h1>{tr(view)}</h1>
          {listError ? (
            <button className="secondary" onClick={() => again((n) => n + 1)}>
              {tr("Retry loading")} {german() ? tr(view) : view.toLowerCase()}
            </button>
          ) : (
            <p>
              {tr("Loading")} {german() ? tr(view) : view.toLowerCase()}…
            </p>
          )}
        </>
      );
    const groups = !g && data.groups[view];
    const q = query.trim().toLowerCase();
    let items =
      (view === "In progress" ? ongoing : g?.books) ||
      (query
        ? [...books, ...all.filter((x) => x.episode)].filter((x) =>
            [
              x.title,
              x.author,
              ...x.narrators,
              ...x.genres,
              ...x.series.map((s) => s.name),
            ]
              .join(" ")
              .toLowerCase()
              .includes(q),
          )
        : (
            {
              Library: books.filter((b) => !b.episodes && !b.episode),
              Podcasts: books.filter((b) => b.episodes || b.episode),
              Favorites: all.filter((x) => favorites.has(x.key)),
              History: recent,
              Bookmarks: all.filter((x) => !x.episode && marks(x)?.length),
            } as Record<string, Book[]>
          )[view] || books);
    if (filter !== "All")
      items = items.filter((x) =>
        filter === "Finished"
          ? finished(x)
          : filter === "In progress"
            ? inProgress(x)
            : !pos(x) && !finished(x),
      );
    if (sort !== "Default")
      items = items
        .slice()
        .sort((a, b) =>
          sort === "Newest"
            ? b.added - a.added
            : sort === "Duration"
              ? b.duration - a.duration
              : byName(
                  sort === "Title" ? a.title : a.author,
                  sort === "Title" ? b.title : b.author,
                ),
        );
    const n = groups ? groups.length : items.length;
    return (
      <>
        <h1 className="result-title">
          {g?.name && g.name !== view
            ? g.name
            : tr(view === "Library" ? "Audiobooks" : view)}{" "}
          <sub>{n}</sub>
        </h1>
        {view === "Bookmarks" && (
          <input
            className="mark-search"
            type="search"
            placeholder={tr("Search bookmarks")}
            value={markQuery}
            onChange={(e) => findMark(e.target.value)}
          />
        )}
        {view === "Series" && g && (
          <SeriesOverview name={g.name} d={data} books={g.books} play={play} />
        )}
        {g?.description && (
          <p className="description">
            {g.description.replace(/<[^>]*>/g, " ")}
          </p>
        )}
        {!groups && view !== "Bookmarks" && (
          <div className="tools result-tools">
            {items.some(playable) && (
              <>
                <button
                  className="primary"
                  disabled={p.busy}
                  onClick={() => playAll(items)}
                >
                  <Play />
                  {tr("Play all")}
                </button>
                <Icon
                  label={tr("Add all to queue")}
                  click={() => add(...items)}
                >
                  <ListEnd />
                </Icon>
              </>
            )}
            <div className="spacer" />
            {phoneLayout() ? (
              <Icon
                label={tr("Sort and filter")}
                active={filter !== "All" || sort !== "Default"}
                click={() => drawer("Sort and filter")}
              >
                <SlidersHorizontal />
              </Icon>
            ) : (
              resultOptions()
            )}
            <Icon label={tr("Change layout")} click={() => list(!rows)}>
              {rows ? <LayoutGrid /> : <Rows3 />}
            </Icon>
          </div>
        )}
        {!n ? (
          <p>{tr("No matching titles or lists in this library.")}</p>
        ) : groups ? (
          <div className="grid">{groups.slice(0, count).map(groupCard)}</div>
        ) : view === "Bookmarks" ? (
          items.slice(0, count).map((x) => (
            <section key={x.key}>
              <h2>{x.title}</h2>
              {marks(x)}
            </section>
          ))
        ) : rows ? (
          items.slice(0, count).map(row)
        ) : (
          <div className="grid">{items.slice(0, count).map(card)}</div>
        )}
        {n > count && (
          <button className="more" onClick={() => more(count + 60)}>
            {tr("Show more")}
          </button>
        )}
      </>
    );
  }
  function chapters(x: Book, chapters: Book["chapters"]) {
    return chapters.map((ch, i) => (
      <div key={i} className="line">
        <button
          className={p.book?.key === x.key && p.chapter === i ? "active" : ""}
          onClick={() => play(x, ch.start)}
        >
          <span>{i + 1}</span>
          {ch.title || tr("Chapter") + " " + (i + 1)}
          <time>{clock(ch.start)}</time>
        </button>
      </div>
    ));
  }
  function side() {
    const x = panel === "Edit bookmark" ? editingBook : p.book;
    return (
      <aside>
        <h2>
          {tr(panel)}
          <Icon label={tr("Close")} click={() => show("")}>
            <X />
          </Icon>
        </h2>
        {panel === "Sort and filter" && (
          <div className="result-options">
            {resultOptions()}
            <div>
              <button
                className="secondary"
                onClick={() => {
                  limit("All");
                  order("Default");
                }}
              >
                {tr("Reset")}
              </button>
              <button className="primary" onClick={() => show("")}>
                {tr("Done")}
              </button>
            </div>
          </div>
        )}
        {panel === "Queue" && (
          <>
            {!!p.queue.length && (
              <button
                className="secondary"
                onClick={() => {
                  const old = p.queue;
                  const k = p.queueKey;
                  p.queue = [];
                  p.saveQueue();
                  tell("Queue cleared", () => {
                    if (k === p.queueKey) {
                      p.queue = [...old, ...p.queue];
                      p.saveQueue();
                      draw();
                    }
                  });
                  draw();
                }}
              >
                {tr("Clear queue")}
              </button>
            )}
            {p.queue.map((item, i) => (
              <div
                onContextMenu={(e) => context(e, item)}
                className="line"
                key={i}
              >
                <button disabled={p.busy} onClick={() => p.next(i)}>
                  {item.title}
                  <time>{clock(pos(item))}</time>
                </button>
                <Icon
                  disabled={!i}
                  label={tr("Move up")}
                  click={() => {
                    p.queue.splice(i - 1, 0, ...p.queue.splice(i, 1));
                    p.saveQueue();
                    draw();
                  }}
                >
                  <ArrowUp />
                </Icon>
                <Icon
                  label={tr("Remove")}
                  click={() => {
                    p.queue.splice(i, 1);
                    p.saveQueue();
                    const k = p.queueKey;
                    tell("Removed from queue", () => {
                      if (k === p.queueKey) {
                        p.queue.splice(i, 0, item);
                        p.saveQueue();
                        draw();
                      }
                    });
                    draw();
                  }}
                >
                  <X />
                </Icon>
              </div>
            ))}
            {!p.queue.length && (
              <p>{tr("Add a title or use Play all to build your queue.")}</p>
            )}
          </>
        )}
        {panel === "Chapters" && x && (
          <>
            <div className="listen-row">
              <button
                className="secondary"
                onClick={() => show("Position history")}
              >
                <History />
                {tr("Position history")}
              </button>
              <small>{finish(p.duration - p.time)}</small>
            </div>
            {chapters(x, p.chapters)}
          </>
        )}
        {(panel === "Bookmarks" || panel === "Edit bookmark") &&
          x &&
          !x.episode && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  bookmark(x, editing ?? p.time);
                  if (panel === "Edit bookmark") show("");
                }}
              >
                <input
                  placeholder={tr("Bookmark name")}
                  value={title}
                  onChange={(e) => note(e.target.value)}
                />
                <button className="primary">
                  <Plus />
                  {tr("Save at")} {clock(editing ?? p.time)}
                </button>
              </form>
              {panel !== "Edit bookmark" && marks(x)}
            </>
          )}
        {panel === "Sleep timer" && <Sleep close={() => show("")} />}
        {panel === "Position history" && x && (
          <Positions close={() => show("")} />
        )}
        {panel === "Playback speed" && <SpeedControl />}
      </aside>
    );
  }
  const step = options.chapterBar ? p.chapters[p.chapter] : undefined;
  const offset = step?.start || 0,
    span = step ? step.end - offset : p.duration,
    elapsed = Math.max(0, Math.min(span, p.time - offset));
  const nowPlaying = artwork && phoneLayout() && !!p.book;
  const overlay = artwork && !nowPlaying;
  return (
    <div
      className={mini ? "app mini" : nowPlaying ? "app playing-page" : "app"}
    >
      {browse && (
        <button
          className="mobile-only shade"
          aria-label={tr("Close")}
          onClick={() => setBrowse(false)}
        />
      )}
      <nav className={browse ? "visible" : ""} inert={overlay}>
        <Logo />
        {c.media && (
          <div
            className="media-switch"
            role="group"
            aria-label={tr("Media type")}
          >
            <button aria-pressed={!ebooks} onClick={() => switchMode(false)}>
              {tr("Audiobooks")}
            </button>
            <button aria-pressed={ebooks} onClick={() => switchMode(true)}>
              {tr("Ebooks")}
            </button>
          </div>
        )}
        {Object.entries(ebooks ? ebookNav : nav).map(([name, I]) => (
          <React.Fragment key={name}>
            {!ebooks && name === "Series" && books.some((b) => b.episodes) && (
              <button
                className={view === "Podcasts" ? "selected" : ""}
                onClick={() => go("Podcasts")}
              >
                <Podcast />
                {tr("Podcasts")}
              </button>
            )}
            {name === "Series" && <small>{tr("EXPLORE")}</small>}
            {name === "Favorites" && <small>{tr("YOUR SHELF")}</small>}
            <button
              className={view === name ? "selected" : ""}
              onClick={() => go(name)}
            >
              <I />
              {tr(
                name === "Library"
                  ? ebooks
                    ? "All books"
                    : "All audiobooks"
                  : name,
              )}
            </button>
          </React.Fragment>
        ))}
        {c.media && (
          <button
            className={view === "Downloads" ? "selected" : ""}
            onClick={() => go("Downloads")}
          >
            <ArrowDownToLine />
            {tr("Downloads")} {!ebooks && (cache.jobs.length || "")}
          </button>
        )}
        <div className="spacer" />
        <button
          className={"profile " + (view === "Settings" ? "selected" : "")}
          onClick={settings}
        >
          <span>{(data?.username || "?")[0].toUpperCase()}</span>
          {c.media ? data?.username || tr("Settings") : tr("Preview")}
          <Settings2 />
        </button>
      </nav>
      <div className="workspace" inert={overlay}>
        <header className={query ? "searching" : ""}>
          <Icon
            label={tr("Go back")}
            disabled={!nowPlaying && history.length === 1 && !query}
            click={nowPlaying ? closeArt : back}
          >
            <ChevronLeft />
          </Icon>
          <div className="search">
            <Search />
            <input
              aria-label={tr("Search")}
              placeholder={tr(
                phoneLayout()
                  ? "Search"
                  : ebooks
                    ? "Search ebooks, authors, series…"
                    : "Search titles, authors, series…",
              )}
              ref={input}
              value={query}
              onChange={(e) => {
                if (!query || !e.target.value) reset();
                else {
                  expand(false);
                  more(60);
                  main.current?.scrollTo(0, 0);
                }
                search(e.target.value);
              }}
            />
            {query ? (
              <Icon label={tr("Clear search")} click={reset}>
                <X />
              </Icon>
            ) : (
              <kbd>{tr("Ctrl K")}</kbd>
            )}
          </div>
          <div className="spacer" />
          {!c.media && (
            <button className="secondary exit-preview" onClick={() => logout()}>
              {tr("Exit preview")}
            </button>
          )}
          {!c.offline && (!query || !phoneLayout()) && (
            <Icon
              label={tr("Refresh library")}
              disabled={loading && !slow}
              click={refresh}
            >
              <RefreshCw className={loading ? "spin" : ""} />
            </Icon>
          )}
          {isTauri() && !android && (
            <Icon label={tr("Mini player")} click={miniPlayer}>
              <Minimize2 />
            </Icon>
          )}
          {c.offline && (!query || !phoneLayout()) && (
            <button className="secondary reconnect" onClick={reconnect}>
              {tr("Offline · Reconnect")}
            </button>
          )}
          <Icon
            label={tr("Settings")}
            active={view === "Settings"}
            click={settings}
          >
            <Settings2 />
          </Icon>
        </header>
        {reading && (
          <React.Suspense fallback={null}>
            <Reader
              key={reading.Id}
              s={c}
              book={reading}
              pause={() => {
                if (p.playing) p.toggle();
              }}
              read={read}
              close={() => read(undefined)}
            />
          </React.Suspense>
        )}
        <main ref={main} hidden={nowPlaying}>
          {content()}
        </main>
        {nowPlaying && p.book && <Artwork key={p.book.key} book={p.book} />}
      </div>
      <div className="mobile-only dock" inert={overlay}>
        <button
          className={view === "Home" ? "active" : ""}
          onClick={() => go("Home")}
        >
          <House />
          {tr("Home")}
        </button>
        <button
          className={view === "Library" ? "active" : ""}
          onClick={() => go("Library")}
        >
          {ebooks ? <BookOpen /> : <LibraryBig />}
          {tr("Library")}
        </button>
        <button
          className={view === "Series" ? "active" : ""}
          onClick={() => go("Series")}
        >
          <Layers3 />
          {tr("Series")}
        </button>
        {c.media ? (
          <button
            className={view === "Downloads" ? "active" : ""}
            onClick={() => go("Downloads")}
          >
            <ArrowDownToLine />
            {tr("Downloads")}
          </button>
        ) : (
          <button onClick={() => go("Favorites")}>
            <Heart />
            {tr("Favorites")}
          </button>
        )}
        <button onClick={() => setBrowse(true)}>
          <Menu />
          {tr("More")}
        </button>
      </div>
      {(menu || panel) && (
        <button
          aria-label={tr("Close")}
          className="mobile-only shade panel-shade"
          onClick={() => {
            show("");
            setMenu(null);
          }}
        />
      )}
      {panel && side()}
      {overlay && p.book && (
        <Artwork key={p.book.key} book={p.book} close={closeArt} />
      )}
      {menu && bookMenu(menu.book)}
      {resetBook && (
        <dialog
          className="reset-confirm"
          aria-labelledby="reset-heading"
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => askReset(undefined)}
        >
          <h2 id="reset-heading">{tr("Reset listening progress?")}</h2>
          <strong>{resetBook.title}</strong>
          <p>
            {tr(
              "This clears your saved position and marks this title as unplayed. Your bookmarks and downloads stay.",
            )}
          </p>
          <form
            method="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              askReset(undefined);
              void changeProgress(resetBook, "reset");
            }}
          >
            <button
              type="button"
              className="secondary"
              onClick={() => askReset(undefined)}
            >
              {tr("Cancel")}
            </button>
            <button className="secondary">{tr("Reset progress")}</button>
          </form>
        </dialog>
      )}
      <footer>
        {p.book && (
          <button
            className="mobile-only expand-player"
            aria-label={tr("Now playing")}
            onClick={() => expand(true)}
          >
            <ChevronUp />
          </button>
        )}
        {mini && (
          <Icon label={tr("Full player")} click={miniPlayer}>
            <Maximize2 />
          </Icon>
        )}
        {p.book ? (
          <div
            onContextMenu={(e) => context(e, p.book!)}
            className="item now-playing"
          >
            <button
              ref={artButton}
              className="art-toggle"
              aria-label={
                artwork ? tr("Collapse artwork") : tr("Expand artwork")
              }
              title={artwork ? tr("Collapse artwork") : tr("Expand artwork")}
              aria-expanded={artwork}
              onClick={async () => {
                if (mini) await miniPlayer();
                show("");
                expand(!artwork);
              }}
            >
              <Cover b={p.book} key={p.book.key} />
              {artwork ? <Minimize2 /> : <Maximize2 />}
            </button>
            <button
              className="meta"
              onClick={() => {
                expand(false);
                if (mini) miniPlayer();
                if (phoneLayout() && !artwork) {
                  expand(true);
                  return;
                }
                open(p.book!);
              }}
            >
              <strong>{p.book.title}</strong>
              <span>{p.chapters[p.chapter]?.title || p.book.author}</span>
            </button>
          </div>
        ) : (
          <div className="idle">
            <Headphones />
            {tr("Nothing playing")}
          </div>
        )}
        <div className="transport">
          <div className="controls">
            <Icon
              disabled={p.busy || !p.book}
              label={tr("Previous chapter")}
              click={() => p.previous()}
            >
              <SkipBack />
            </Icon>
            <Icon
              label={
                german()
                  ? p.back + " Sekunden zurück"
                  : "Back " + p.back + " seconds"
              }
              disabled={p.busy || !p.book}
              click={() => p.seek(p.time - p.back)}
            >
              <RotateCcw />
              <b>{p.back}</b>
            </Icon>
            <button
              className="round"
              aria-label={p.playing ? tr("Pause") : tr("Play")}
              disabled={p.busy || (!p.book && !p.queue.length && !hero)}
              onClick={() =>
                p.book
                  ? p.toggle()
                  : p.queue.length
                    ? p.next()
                    : hero && p.start(hero)
              }
            >
              {p.busy ? (
                <LoaderCircle className="spin" />
              ) : p.playing ? (
                <Pause />
              ) : (
                <Play />
              )}
            </button>
            <Icon
              label={
                german()
                  ? p.forward + " Sekunden vor"
                  : "Forward " + p.forward + " seconds"
              }
              disabled={p.busy || !p.book}
              click={() => p.seek(p.time + p.forward)}
            >
              <RotateCw />
              <b>{p.forward}</b>
            </Icon>
            <Icon
              disabled={
                p.busy ||
                (!p.chapters[p.chapter + 1] &&
                  !p.queue.length &&
                  !(options.autoNext && p.book && p.nextVolume(p.book)))
              }
              label={tr("Next chapter or title")}
              click={() => p.advance()}
            >
              <SkipForward />
            </Icon>
          </div>
          <div className={"seek" + (step ? " chapter-seek" : "")}>
            <time>{clock(elapsed)}</time>
            <input
              type="range"
              aria-label={tr("Seek")}
              aria-valuetext={
                (step ? step.title + " · " : "") +
                clock(elapsed) +
                " / " +
                clock(span)
              }
              disabled={p.busy || !p.book}
              step=".1"
              value={elapsed}
              title={step?.title}
              max={span || 1}
              onChange={(e) => p.seek(offset + +e.target.value)}
              style={{
                backgroundImage:
                  "linear-gradient(to right,var(--green) " +
                  (100 * elapsed) / (span || 1) +
                  "%,#46474d 0)",
              }}
            />
            <time>{clock(span)}</time>
          </div>
        </div>
        <div className="extras">
          <button
            aria-label={tr("Playback speed")}
            onClick={() => drawer("Playback speed")}
          >
            {p.speed}×
          </button>
          <Icon
            label={tr("Sleep timer")}
            active={!!(p.sleep || p.chapterEnd)}
            click={() => drawer("Sleep timer")}
          >
            <Timer />
            {p.sleep > 0 && (
              <sup>{Math.ceil((p.sleep - Date.now()) / 60000)}m</sup>
            )}
          </Icon>
          <Icon
            label={tr("Bookmarks")}
            disabled={!p.book || !!p.book.episode}
            click={() => drawer("Bookmarks")}
          >
            <Bookmark />
          </Icon>
          <Icon
            label={tr("Chapters")}
            disabled={!p.book}
            click={() => drawer("Chapters")}
          >
            <ListOrdered />
          </Icon>
          <Icon
            label={tr("Queue")}
            active={panel === "Queue"}
            click={() => drawer("Queue")}
          >
            <ListMusic />
            {!!p.queue.length && <sup>{p.queue.length}</sup>}
          </Icon>
          <Icon label={tr("Mute or unmute")} click={() => p.toggleMute()}>
            {p.volume ? <Volume2 /> : <VolumeX />}
          </Icon>
          <input
            aria-label={tr("Volume")}
            type="range"
            min="0"
            max="1"
            step=".01"
            value={p.volume}
            onChange={(e) => p.set("volume", +e.target.value)}
          />
        </div>
      </footer>
      {(error || notice) && (
        <div className={"toast " + (error ? "warning" : "")}>
          <span>{tr(error || notice)}</span>
          {!error && undo && (
            <button
              onClick={() => {
                tell("");
                undo();
              }}
            >
              {tr("Undo")}
            </button>
          )}
          <button
            aria-label={tr("Close")}
            onClick={() => {
              warn("");
              tell("");
            }}
          >
            <X />
          </button>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <UpdateProvider>
    <App />
  </UpdateProvider>,
);
