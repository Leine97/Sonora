import { countWords, remaining, useReadingProgress } from "./readingProgress";
import { EpubSource, openEpub } from "./epubSource";
import React, { useEffect, useRef, useState } from "react";
import {
  RotateCcw,
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  List,
  Search,
  Type,
  X,
  BookMarked,
  Trash2,
  Volume2,
  LoaderCircle,
} from "lucide-react";
import { View, type Toc, type Location } from "foliate-js/view.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { invoke } from "@tauri-apps/api/core";
import { android } from "./android";
const screenMode = (full: boolean, awake: boolean) =>
  invoke("reader_screen", { full, awake });
import type { Connection as Session } from "./library";
import {
  t,
  position,
  key,
  scope,
  saved,
  bookUrl,
  cacheOpenedBook,
  fetchBook,
  format,
  sync,
  type Book,
  type Mark,
} from "./bookStore";

import { get } from "idb-keyval";
import { store } from "./bookStore";
import { collapse, compare } from "foliate-js/epubcfi.js";
import { style, defaults, filterResources, palette, phoneLayout, type Prefs } from "./readingStyle";
import ReadingOptions from "./ReadingOptions";
import { Lookup, Discover, Timeline, Preview } from "./ReaderTools";
import { ComicPages } from "./ComicPages";
import { Grid2X2, Ellipsis } from "lucide-react";
// EPUB NCX leaves explicitly set subitems to null.
function flatten(nodes?: Toc[] | null): Toc[] {
  return (nodes ?? []).flatMap((n) => [n, ...flatten(n.subitems)]);
}
function listen<T>(node: EventTarget, event: string, fn: (data: T) => void) {
  node.addEventListener(event, (e) => fn((e as CustomEvent<T>).detail));
}
export default function Reader({
  localFile,
  onLocalPosition,
  onLocalMarks,
  fullFile,
  s,
  book,
  close,
  retry,
  next,
  read,
}: {
  localFile?: Blob;
  onLocalMarks?: (marks: Mark[]) => void;
  onLocalPosition?: (location: string, fraction: number, at: number) => void;
  next?: Book;
  fullFile: boolean;
  read: (i: Book) => void;
  s: Session;
  book: Book;
  close: () => void;
  retry: () => void;
}) {
  const globalKey = "reader:" + scope(s);
  const customKey = globalKey + ":" + book.Id;
  const [custom, override] = useState(() => !!localStorage.getItem(customKey));
  const prefsKey = custom ? customKey : globalKey;
  function storedPrefs(k: string) {
    const value = JSON.parse(localStorage.getItem(k) || "{}");
    // Upgrade the previous percentage-only default without overwriting custom layouts.
    if (
      value.first === 3 &&
      value.footer === 0 &&
      value.last === 3 &&
      !value.progressVersion
    ) {
      value.first = 1;
      value.footer = 3;
      value.last = 0;
    }
    // Migrate only the old phone defaults. Preserve custom typography and disabled tap zones.
    if (phoneLayout && !value.layoutVersion) {
      if (value.zone === 24) value.zone = defaults.zone;
      if (value.size === 20 && value.spacing === 1.6 && value.margin === 36 &&
          value.paragraph === -1 && !value.horizontal) {
        const { size, spacing, margin, paragraph } = defaults;
        Object.assign(value, { size, spacing, margin, paragraph });
      }
    }
    return { ...defaults, ...value };
  }
  const [prefs, setPrefs] = useState<Prefs>(() => storedPrefs(prefsKey));

  const [now, setNow] = useState(new Date()),
    [dark, setDark] = useState(
      matchMedia("(prefers-color-scheme: dark)").matches,
    );
  const [paper, ink] = palette(prefs, now, dark);
  const [font, loaded] = useState(""),
    [version, reload] = useState(0),
    [battery, charge] = useState(""),
    [file, source] = useState<File | EpubSource>();
  const [image, zoomIn] = useState(""),
    [zoom, magnify] = useState(1),
    [footnote, foot] = useState(""),
    [prior, limit] = useState(false),
    [ruler, move] = useState(45),
    [pin, put] = useState("");
  const comic = ["cbz", "zip"].includes(book.format);
  const sessionSeconds = useRef(0),
    active = useRef(Date.now()),
    [awake, wake] = useState(true),
    words = useRef(0);
  const lastPage = useRef<
    { index: number; page: number; at: number } | undefined
  >(undefined);
  const readerID = scope(s);
  useEffect(() => {
    const m = matchMedia("(prefers-color-scheme: dark)"),
      update = () => setDark(m.matches);
    m.addEventListener("change", update);
    const timer = setInterval(() => setNow(new Date()), 15000);
    const controller = new AbortController();
    const signal = controller.signal;
    const reset = () => {
      active.current = Date.now();
      wake(true);
    };
    for (const e of ["keydown", "pointerdown", "wheel"])
      window.addEventListener(e, reset, { signal });
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<EventTarget & { level: number }>;
    };
    nav
      .getBattery?.()
      .then((b) => {
        const show = () => charge(Math.round(b.level * 100) + "%");
        show();
        b.addEventListener("levelchange", show, { signal });
      })
      .catch(() => {});
    return () => {
      controller.abort();
      clearInterval(timer);
      m.removeEventListener("change", update);
    };
  }, []);
  useEffect(() => {
    let alive = true,
      url = "";
    get<Blob>("font:" + readerID, store)
      .then((f) => {
        if (alive && f) loaded((url = URL.createObjectURL(f)));
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [version]);
  useEffect(() => {
    wake(!prefs.timeout || Date.now() - active.current < prefs.timeout * 60000);
  }, [now, prefs.timeout]);

  const host = useRef<HTMLDivElement>(null),
    modal = useRef<HTMLDialogElement>(null),
    view = useRef<View | null>(null);
  const [section, setSection] = useState("text");
  const [visible, show] = useState(false),
    [panel, setPanel] = useState(""),
    [loc, report] = useState<Location>(),
    [error, fail] = useState(""),
    [pending, offline] = useState(false);
  const [voiceError, offlineVoice] = useState(false);
  const [phrase, query] = useState(""),
    [results, found] = useState<Mark[]>([]),
    [finding, busy] = useState(false),
    [speaking, speak] = useState(false);
  const [selection, select] = useState<Mark>(),
    [note, write] = useState(""),
    [returnTo, remember] = useState("");
  const state = useRef(position(s, book)),
    [marks, setMarks] = useState(state.current.marks || []),
    [fixed, setFixed] = useState(false);
  const [batch, browse] = useState(0);
  const [drag, preview] = useState<number>();
  const current = useRef({ prefs, panel, visible, selection, awake, image });
  current.current = { prefs, panel, visible, selection, awake, image };
  const display = (name = "") => {
    show(true);
    if (name === "appearance") setSection("text");
    setPanel(name);
  };
  useEffect(() => {
    const reset = () => {
      lastPage.current = undefined;
    };
    reset();
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, [visible, panel, prefs, selection]);
  function configure(delta: Partial<Prefs>) {
    const p = { ...prefs, ...delta, progressVersion: 1 };
    if (delta.pace) p.scroll = true;
    if (delta.scroll === false) p.pace = 0;
    setPrefs(p);
    localStorage.setItem(prefsKey, JSON.stringify(p));
  }

  useEffect(() => {
    const apply = () => {
      if (view.current?.renderer) style(view.current, prefs, paper, ink, font);
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [prefs, paper, ink, font, file]);
  function screen(haptic = false) {
    const p = current.current.prefs;
    void invoke("reader_screen", {
      full: p.fullscreen,
      awake: current.current.awake,
      reader: true,
      volumePages: p.volume,
      lockRotation: p.lock,
      status: p.status === 2,
      brightness: p.brightness,
      haptic,
    }).catch(() => {});
  }
  useEffect(
    () => screen(),
    [
      prefs.fullscreen,
      prefs.volume,
      prefs.lock,
      prefs.status,
      prefs.brightness,
      awake,
    ],
  );
  useEffect(() => {
    if (
      !prefs.pace ||
      visible ||
      panel ||
      selection ||
      !loc ||
      (!prefs.scroll && fixed)
    )
      return;
    const id = setInterval(() => {
      if (document.hidden) return;
      const el = modal.current?.querySelector(".comicViewport");
      if (el) el.scrollTop += prefs.pace * 0.2;
      else if (!fixed)
        void view.current?.renderer.next(Math.max(1, prefs.pace * 0.2));
    }, 200);
    return () => clearInterval(id);
  }, [prefs.pace, prefs.scroll, fixed, visible, panel, selection, !!loc]);
  function finish() {
    if (
      current.current.prefs.summary &&
      current.current.panel !== "summary" &&
      state.current.cfi
    )
      display("summary");
    else close();
  }
  function tap(x: number) {
    const p = current.current.prefs;
    if (current.current.panel) display();
    else if (x === 0 || x === 1) turn(x === 1);
    else if (x < p.zone / 100 || x > 1 - p.zone / 100) turn(x > 0.5 !== p.left);
    else show((old) => !old);
  }
  function back() {
    if (current.current.image) {
      zoomIn("");
      return;
    }
    if (current.current.panel === "summary") {
      close();
      return;
    }

    if (current.current.panel) {
      display();
      select(undefined);
    } else if (current.current.selection) select(undefined);
    else finish();
  }
  function turn(forward: boolean) {
    const v = view.current;
    if (!v?.renderer) return;

    const p = current.current.prefs,
      right = forward !== p.rtl;
    if (p.haptic && android) screen(true);
    const el = comic
      ? modal.current?.querySelector(".comicViewport")
      : host.current;
    if (
      el &&
      p.motion &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const sign = right ? 1 : -1;
      if (p.motion === 3) {
        const fold = document.createElement("div");
        fold.className = "pageFold";
        modal.current!.append(fold);
        fold.style.background =
          "linear-gradient(to " +
          (right ? "right" : "left") +
          ",transparent,#0003 25%," +
          palette(
            p,
            new Date(),
            matchMedia("(prefers-color-scheme: dark)").matches,
          )[0] +
          " 32%,#fff5 85%,transparent)";
        const a = fold.animate(
          [
            { transform: "translateX(" + sign * 360 + "%) skewX(-8deg)" },
            { transform: "translateX(" + -sign * 360 + "%) skewX(8deg)" },
          ],
          { duration: p.speed, easing: "ease-in-out" },
        );
        a.onfinish = () => fold.remove();
      }
      el.animate(
        p.motion === 1
          ? [
              { transform: "translateX(" + sign * 8 + "%)", opacity: 0.55 },
              { transform: "none", opacity: 1 },
            ]
          : p.motion === 2
            ? [{ opacity: 0.08 }, { opacity: 1 }]
            : [
                {
                  transform:
                    "perspective(1400px) rotateY(" + sign * 32 + "deg)",
                  filter: "brightness(.68)",
                  transformOrigin: right ? "left" : "right",
                },
                {
                  transform: "none",
                  filter: "brightness(1)",
                  transformOrigin: right ? "left" : "right",
                },
              ],
        { duration: p.speed, easing: "ease-out" },
      );
    }
    if (comic && v.lastLocation) {
      const step =
        p.spread === 2 || (!p.spread && innerWidth > innerHeight) ? 2 : 1;
      if (p.scroll) {
        modal.current
          ?.querySelector(".comicViewport")
          ?.scrollBy({ top: innerHeight * 0.85 * (right ? 1 : -1) });
        return;
      }
      void v.goTo(
        Math.max(
          0,
          Math.min(
            v.book.sections.length - 1,
            v.lastLocation.section.current + (right ? step : -step),
          ),
        ),
      );
    } else if (right) void v.next();
    else void v.prev();
  }
  function jump(value: string | number) {
    if (loc?.cfi) remember(loc.cfi);
    void view.current?.goTo(value);
    setPanel("");
    show(false);
    select(undefined);
  }
  function changeMark(mark: Mark, remove = false) {
    const next = marks.filter((m) => m.value !== mark.value);
    if (!remove) next.push(mark);
    state.current.marks = next;
    setMarks(next);
    onLocalMarks?.(next);
    localStorage.setItem(key(s, book.Id), JSON.stringify(state.current));
    if (mark.color) {
      if (remove) void view.current?.deleteAnnotation(mark);
      else void view.current?.addAnnotation(mark);
    }
    select(undefined);
    write("");
  }
  useEffect(() => () => {
    void screenMode(false, false).catch(() => {});
  }, []);
  const publisherFonts = prefs.font === 4 && book.format === "epub";
  useEffect(() => {
    const box = modal.current!;
    report(undefined);
    source(undefined);
    box.showModal();

    const v = new View();
    view.current = v;
    host.current!.append(v);
    const controller = new AbortController();
    const { signal } = controller;
    if (android) {
      // At a paginated iframe's edge Chromium can retarget a touch to the
      // outer HTML element and omit the click. Only recover those lost taps.
      const page = host.current!;
      let start: Touch | undefined;
      let startedAt = 0;
      const reset = () => { start = undefined; };
      const overPage = (point: Touch) =>
        page.contains(document.elementFromPoint(point.clientX, point.clientY));
      document.addEventListener("touchstart", (event) => {
        reset();
        if (event.target !== document.documentElement || event.touches.length !== 1) return;
        const point = event.touches[0];
        if (overPage(point)) {
          start = point;
          startedAt = event.timeStamp;
        }
      }, { signal, capture: true, passive: true });
      document.addEventListener("touchmove", (event) => {
        if (!start) return;
        const point = event.touches[0];
        if (event.touches.length !== 1 ||
            Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) >= 8)
          reset();
      }, { signal, capture: true, passive: true });
      document.addEventListener("touchcancel", reset, { signal, capture: true });
      document.addEventListener("touchend", (event) => {
        const first = start;
        reset();
        if (!first || event.timeStamp - startedAt > 450 || event.defaultPrevented || event.touches.length ||
            event.changedTouches.length !== 1 || current.current.selection ||
            current.current.panel || current.current.image) return;
        const point = event.changedTouches[0];
        if (point.identifier !== first.identifier || !overPage(point) ||
            Math.hypot(point.clientX - first.clientX, point.clientY - first.clientY) >= 8) return;
        const x = point.clientX / innerWidth;
        const zone = current.current.prefs.zone / 100;
        if (x >= zone && x <= 1 - zone) return;
        event.preventDefault();
        tap(x);
      }, { signal, capture: true, passive: false });
    }
    let noPosition = 0,
      timer = 0,
      last = Date.now(),
      touch = 0;
    const store = () => {
      localStorage.setItem(key(s, book.Id), JSON.stringify(state.current));
      const { cfi, fraction, at } = state.current;
      if (cfi && state.current.dirty) onLocalPosition?.(cfi, fraction, at);
    };
    const push = () =>
      sync(s, book.Id)
        .then(() => {
          if (s.offline || !navigator.onLine) {
            offline(true);
            return;
          }
          if (!position(s, book).dirty) state.current.dirty = false;
          offline(false);
        })
        .catch(() => offline(true));
    const save = () => {
      if (!state.current.cfi) return;
      store();
      clearTimeout(timer);
      void push();
    };
    const tick = () => {
      const now = Date.now();
      if (
        !document.hidden &&
        state.current.cfi &&
        !current.current.panel &&
        now - active.current < 300000
      ) {
        const elapsed = Math.max(
          0,
          Math.min(15, Math.round((now - last) / 1000)),
        );
        sessionSeconds.current += elapsed;
      }
      last = now;
    };
    window.addEventListener(
      "readerSpeechEnd",
      (e) => {
        speak(false);
        if (!(e as CustomEvent).detail) offlineVoice(true);
      },
      { signal },
    );
    const clock = window.setInterval(tick, 10000);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) save();
        last = Date.now();
      },
      { signal },
    );
    window.addEventListener("online", push, { signal });
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        back();
        return;
      }
      if (
        current.current.panel ||
        ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as Element)?.tagName)
      )
        return;
      if (
        e.key === "ArrowLeft" ||
        e.key === "PageUp" ||
        e.key === "ArrowRight" ||
        e.key === "PageDown" ||
        (e.key === " " && (e.target as Element)?.tagName !== "BUTTON")
      ) {
        e.preventDefault();
        turn(!["ArrowLeft", "PageUp"].includes(e.key));
      } else if (e.key.toLowerCase() === "f" && e.ctrlKey) {
        e.preventDefault();
        display("search");
      }
    }
    window.addEventListener("keydown", keys, { signal });
    v.addEventListener("external-link", (e) => e.preventDefault());

    v.addEventListener("link", (e) => {
      const { a, href } = (e as CustomEvent).detail;
      if (
        !a.matches('[role="doc-noteref"],sup a,a:has(sup)') &&
        !a.getAttribute("epub:type")?.includes("noteref")
      )
        return;
      e.preventDefault();
      void (async () => {
        const dest = await v.resolveNavigation(href);
        const doc =
          dest && (await v.book.sections[dest.index]?.createDocument?.());
        const note =
          doc && typeof dest?.anchor === "function" ? dest.anchor(doc) : null;
        if (note && "textContent" in note && note.textContent) {
          foot(note.textContent);
          display("footnote");
        } else await v.goTo(href);
      })().catch(() => {});
    });
    listen<{ doc: Document; index: number }>(v, "load", ({ doc, index }) => {
      doc.addEventListener("keydown", keys, { signal });
      doc.addEventListener(
        "pointerdown",
        () => {
          active.current = Date.now();
          wake(true);
        },
        { signal },
      );
      let edge: number | undefined,
        initial = 0;
      let origin: Touch | undefined;
      doc.addEventListener(
        "touchstart",
        (e) => {
          origin = e.touches.length === 1 ? e.touches[0] : undefined;
          const frame = doc.defaultView?.frameElement;
          const x =
            e.touches[0].clientX + (frame?.getBoundingClientRect().left || 0);
          if (android && current.current.prefs.edge && x < 42) {
            edge = e.touches[0].clientY;
            initial = current.current.prefs.brightness || 50;
          }
        },
        { signal, passive: true },
      );
      doc.addEventListener(
        "touchmove",
        (e) => {
          // Foliate cancels clicks once it handles a move. Ignore tiny finger drift
          // while leaving swipes, pinches and native text selection to the reader.
          if (origin && e.touches.length === 1 &&
              Math.hypot(e.touches[0].screenX - origin.screenX, e.touches[0].screenY - origin.screenY) < 8) {
            e.stopPropagation();
            return;
          }
          origin = undefined;
          if (e.touches.length !== 1) edge = undefined;
          if (edge === undefined) return;
          e.preventDefault();
          e.stopPropagation();
          const brightness = Math.max(
            1,
            Math.min(
              100,
              Math.round(
                initial + ((edge - e.touches[0].clientY) * 120) / innerHeight,
              ),
            ),
          );
          setPrefs((old) => ({ ...old, brightness }));
        },
        { signal, capture: true, passive: false },
      );
      doc.addEventListener(
        "touchend",
        () => {
          if (edge !== undefined) {
            const k = localStorage.getItem(customKey) ? customKey : globalKey;
            localStorage.setItem(k, JSON.stringify(current.current.prefs));
          }
          origin = undefined;
          edge = undefined;
        },
        { signal },
      );

      doc.addEventListener(
        "selectionchange",
        () => {
          const range = doc.getSelection();
          if (!range?.rangeCount || range.isCollapsed) return;
          const label = range.toString().trim();
          if (label) {
            select({
              index,
              fraction: v.lastLocation?.fraction,
              value: v.getCFI(index, range.getRangeAt(0)),
              label,
            });
            write("");
          }
        },
        { signal },
      );
      doc.addEventListener(
        "click",
        (e) => {
          if (
            e.defaultPrevented ||
            (e.target as Element).closest("a") ||
            doc.getSelection()?.toString()
          )
            return;
          if (current.current.selection) {
            select(undefined);
            return;
          }
          const frame = doc.defaultView!.frameElement as HTMLElement;
          const rect = frame.getBoundingClientRect();
          const x =
            (rect.left + (e.clientX * rect.width) / frame.offsetWidth) /
            innerWidth;
          // Single taps always navigate, including on cover pages. Explore owns image zoom.
          tap(x);
        },
        { signal },
      );
      if (v.book.rendition?.layout === "pre-paginated") {
        doc.addEventListener(
          "touchstart",
          (e) => (touch = e.touches[0].clientX),
          { signal, passive: true },
        );
        doc.addEventListener(
          "touchend",
          (e) => {
            const delta = e.changedTouches[0].clientX - touch;
            if (
              Math.abs(delta) > 65 &&
              current.current.prefs.zoom === "fit-page"
            )
              turn(delta < 0);
          },
          { signal, passive: true },
        );
      }
    });
    listen<Location>(v, "relocate", (l) => {
      if (signal.aborted) return;
      // Foliate briefly has no page count while fonts and columns reflow.
      if (!Number.isFinite(l.fraction)) return;
      clearTimeout(noPosition);
      fail("");
      const previous = lastPage.current;
      const elapsed = previous ? (Date.now() - previous.at) / 1000 : 0;
      const page = v.renderer.page;
      const reading =
        !document.hidden &&
        !current.current.panel &&
        !current.current.visible &&
        !current.current.selection &&
        !current.current.prefs.scroll &&
        Number.isFinite(page);
      lastPage.current = reading
        ? { page, index: l.section.current, at: Date.now() }
        : undefined;

      if (
        reading &&
        previous &&
        previous.index === l.section.current &&
        page === previous.page + 1 &&
        elapsed >= 6 &&
        elapsed < 210 &&
        l.fraction > state.current.fraction &&
        l.fraction - state.current.fraction < 0.15 &&
        words.current > 8
      ) {
        const speed = (words.current * 60) / elapsed;
        if (speed > 45 && speed < 700) {
          state.current.pace = Math.round(
            (state.current.pace ||
              Number(localStorage.getItem("reader-pace:" + readerID)) ||
              speed) *
              0.8 +
              speed * 0.2,
          );
          localStorage.setItem(
            "reader-pace:" + readerID,
            String(state.current.pace),
          );
        }
      }
      words.current = countWords(l.range?.toString() || "");
      active.current = Date.now();
      wake(true);
      report(l);
      state.current = {
        ...state.current,
        cfi: l.cfi,
        chapter: l.tocItem?.label,
        fraction: Math.min(1, Math.max(0, l.fraction)),
        at: Date.now(),
        dirty: true,
      };
      store();
      clearTimeout(timer);
      timer = window.setTimeout(push, 1800);
    });
    listen<{ index: number }>(v, "create-overlay", ({ index }) => {
      for (const m of state.current.marks || [])
        if (m.index === index && m.color) void v.addAnnotation(m);
    });
    listen<{
      draw: (fn: unknown, p: { color?: string }) => void;
      annotation: Mark;
    }>(v, "draw-annotation", ({ draw, annotation }) =>
      draw(Overlayer.highlight, { color: annotation.color }),
    );
    listen<{ value: string }>(v, "show-annotation", ({ value }) => {
      const m = state.current.marks?.find((m) => m.value === value);
      if (m) {
        select(m);
        write(m.note || "");
        display("note");
      }
    });
    async function start() {
      const cached =
        localFile ?? (await saved(s, book, fullFile).catch(() => undefined));
      if (signal.aborted) return;
      const ext = format(book);
      if (["cbr", "cb7", "cbt", "7z", "rar"].includes(ext))
        throw Error(
          t(
            "This archive format is not supported yet. Use a CBZ file.",
            "Dieses Archivformat wird noch nicht unterstützt. Verwende eine CBZ-Datei.",
          ),
        );
      const partial = !cached && !s.offline && !fullFile && ext === "epub"
        ? await openEpub(bookUrl(s, book), signal).catch(() => undefined)
        : undefined;
      if (signal.aborted) return;
      const blob = cached || partial || (await fetchBook(s, book, signal));
      if (signal.aborted) return;
      const file = blob instanceof EpubSource ? blob :
        new File([blob], "book." + (ext === "zip" ? "cbz" : ext), {
          type: blob.type,
        });
      await v.open(file);
      if (signal.aborted) {
        if (v.lastLocation) v.close();
        v.book.destroy?.();
        return;
      }
      filterResources(v, current.current.prefs.font);
      if (!v.book.sections.length)
        throw Error(t("No readable chapters.", "Keine lesbaren Kapitel."));

      if (comic && v.book.rendition) {
        // The comic surface owns spreads. Keep the underlying position at one file per step.
        v.book.rendition.spread = "none";
        v.renderer.open?.(v.book);
      }
      setFixed(v.book.rendition?.layout === "pre-paginated");
      source(file);
      style(v, current.current.prefs, paper, ink, font);
      const p = state.current;
      await v.init({
        lastLocation:
          (!loc && book.anchor) ||
          p.cfi ||
          (p.fraction ? { fraction: p.fraction } : undefined),
      });
      if (!cached && !signal.aborted)
        void cacheOpenedBook(s, book, blob).catch(() => {});
    }
    // Cover storage, network and parsing, not just the final page layout.
    noPosition = window.setTimeout(() => {
      controller.abort();
      fail(
        t(
          "Opening this book took too long.",
          "Das Öffnen des Buchs dauert zu lange.",
        ),
      );
    }, 45000);
    start().catch((e) => {
      clearTimeout(noPosition);
      if (!signal.aborted)
        fail(
          String(e) ||
            t(
              "Cannot open this format.",
              "Dieses Format kann nicht geöffnet werden.",
            ),
        );
    });
    return () => {
      clearTimeout(noPosition);
      controller.abort();
      clearInterval(clock);
      tick();
      save();
      clearTimeout(timer);
      if (android)
        void invoke("reader_speech", { payload: { text: "" } }).catch(() => {});
      else window.speechSynthesis?.cancel();
      if (v.renderer && v.lastLocation) {
        v.close();
        v.book.destroy?.();
      }
      v.remove();
      box.close();
    };
  }, [publisherFonts]);
  const request = useRef(0);
  async function search(term = phrase, earlier = prior) {
    const v = view.current,
      id = ++request.current;
    if (!v || !term.trim()) {
      busy(false);
      return;
    }
    busy(true);
    found([]);
    try {
      for await (const r of v.search({ query: term.trim() })) {
        if (id !== request.current) break;
        if (r !== "done" && r.subitems) {
          const group = r.subitems
            .filter(
              (x) =>
                !earlier ||
                !loc ||
                compare(collapse(x.cfi, true), collapse(loc.cfi, true)) <= 0,
            )
            .map((x) => ({
              value: x.cfi,
              index: 0,
              label:
                x.excerpt.pre +
                x.excerpt.match +
                (earlier ? "" : x.excerpt.post),
            }));
          found((old) => [...old, ...group]);
        }
      }
    } catch {
      found([]);
    } finally {
      if (id === request.current) busy(false);
    }
  }
  function narrate(selected?: string) {
    if (speaking) {
      if (android) void invoke("reader_speech", { payload: { text: "" } });
      else window.speechSynthesis.cancel();
      speak(false);
      return;
    }
    const doc = view.current?.renderer.getContents()[0]?.doc;
    if (!doc) return;
    const range = loc?.range?.cloneRange();
    if (range) range.setEnd(doc.body, doc.body.childNodes.length);
    const text = selected || (range?.toString() || doc.body.innerText).trim();
    if (!text) return;
    const language = doc.documentElement.lang || navigator.language;
    speak(true);
    offlineVoice(false);
    if (android) {
      void invoke("reader_speech", {
        payload: { text, language, rate: prefs.rate },
      }).catch(() => {
        speak(false);
        offlineVoice(true);
      });
      return;
    }
    const chunks =
      text.match(/[\s\S]{1,200}(?:[.!?]\s+|\s+|$)|[\s\S]{1,200}/g) || [];
    chunks.forEach((chunk, n) => {
      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = language;
      u.rate = prefs.rate;
      u.onerror = () => speak(false);
      if (n === chunks.length - 1) u.onend = () => speak(false);
      window.speechSynthesis.speak(u);
    });
  }
  const titles: Record<string, string> = {
    extra: t("Reading tools", "Lesewerkzeuge"),
    lookup: t("Look up", "Nachschlagen"),
    vocab: t("Vocabulary", "Wortliste"),
    discover: t("Explore", "Entdecken"),
    footnote: t("Footnote", "Fußnote"),
    summary: t("Reading session", "Lesezeit"),
    pages: t("Page overview", "Seitenübersicht"),
    appearance: t("Appearance", "Darstellung"),
    toc: t("Contents", "Inhalt"),
    search: t("Search in book", "Im Buch suchen"),
    marks: t("Notebook", "Notizbuch"),
    note: t("Highlight", "Markierung"),
  };
  const toc = panel === "toc" ? flatten(view.current?.book?.toc) : [];
  const mark = marks.find((m) => m.value === loc?.cfi);
  const percent = Math.round((drag ?? loc?.fraction ?? 0) * 100);

  const clock = (date: Date) =>
    date.toLocaleTimeString(t("en-GB", "de-DE"), {
      hour: "2-digit",
      minute: "2-digit",
    });
  const pace =
    state.current.pace ||
    Number(localStorage.getItem("reader-pace:" + readerID)) ||
    240;
  const counts = useReadingProgress(view.current, loc, fixed, pace);
  const sectionTime =
      counts?.chapter ?? Math.ceil(((loc?.time?.section || 0) * 240) / pace),
    bookTime =
      counts?.book ?? Math.ceil(((loc?.time?.total || 0) * 240) / pace);
  const renderer = loc ? view.current?.renderer : undefined;
  const left = fixed
    ? (loc?.section.total || 0) - (loc?.section.current || 0) - 1
    : renderer
      ? renderer.pages - 2 - renderer.page
      : 0;
  const footer = [
    percent + "%",
    (counts ? "" : "≈ ") + remaining(sectionTime, true),
    (counts ? "" : "≈ ") + remaining(bookTime, false),
    "",
    Number.isFinite(left) && !prefs.scroll
      ? Math.max(0, left) + " " + t("left", "übrig")
      : "",
    clock(now),
    battery,
    loc?.tocItem?.label,
    clock(new Date(now.getTime() + bookTime * 60000)),
    t("Page ", "Seite ") +
      (fixed && loc
        ? loc.section.current + 1 + " / " + loc.section.total
        : loc?.pageItem?.label ||
          (counts
            ? "≈ " + counts.page + " / " + counts.pages
            : "≈ " + ((loc?.location?.current ?? 0) + 1))),
    t("Loc. ", "Pos. ") +
      Math.min((loc?.location?.current ?? 0) + 1, loc?.location?.total || 1),
  ];
  const slots = [prefs.first, prefs.footer, prefs.last].map((k) =>
    fixed && [1, 2, 8].includes(k) ? 9 : k,
  );
  const cycle = (fixed ? [9, 4, 0, 3] : [1, 2, 9, 10, 0, 3]).filter(
    (k) => k === 3 || !slots.slice(1).includes(k),
  );
  const nextIndicator = cycle[(cycle.indexOf(slots[0]) + 1) % cycle.length];

  function find(term: string, earlier: boolean) {
    query(term);
    limit(earlier);
    select(undefined);
    display("search");
    void search(term, earlier);
  }
  const fractions = view.current?.getSectionFractions() || [];
  const span =
    (fractions[(loc?.section.current || 0) + 1] || 1) -
    (fractions[loc?.section.current || 0] || 0);
  const pages = Math.max(
    1,
    fixed
      ? loc?.section.total || 1
      : (!prefs.scroll && span > 0
          ? Math.round(((renderer?.pages ?? 2) - 2) / span)
          : 0) ||
          loc?.location?.total ||
          1,
  );
  const session = Math.floor(sessionSeconds.current / 60);
  return (
    <dialog
      className="bookReader"
      data-clock-below={android && !prefs.clockBesideCamera}
      ref={modal}
      style={{ background: paper, color: ink }}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
    >
      <div
        className="bookPage"
        style={{
          visibility: comic ? "hidden" : undefined,
          filter: fixed ? "contrast(" + prefs.contrast + "%)" : undefined,
        }}
        ref={host}
        onClick={(e) => tap(e.clientX / innerWidth)}
      />
      {comic && loc && file instanceof File && view.current && (
        <div
          className="bookPage"
          style={{ filter: "contrast(" + prefs.contrast + "%)" }}
        >
          <ComicPages
            v={view.current}
            file={file}
            index={loc.section.current}
            p={prefs}
            grid={false}
            jump={jump}
            tap={tap}
          />
        </div>
      )}
      {comic && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <filter id="readerSharp">
            <feConvolveMatrix
              order="3"
              kernelMatrix="0 -1 0 -1 9 -1 0 -1 0"
              divisor="5"
            />
          </filter>
        </svg>
      )}
      {prefs.texture && <div className="paperGrain" />}
      {android && prefs.status === 1 && (
        <span className="readerClock" hidden={visible}>
          {clock(now)}
        </span>
      )}
      {loc && !visible && !panel && (!!prefs.ruler || prefs.focus) && (
        <div
          className="readerGuide"
          style={{
            top: ruler + "%",
            height: Math.min(
              innerHeight * 0.75,
              prefs.size * prefs.spacing * (prefs.ruler || 4),
            ),
            background: prefs.ruler
              ? prefs.rulerColor +
                Math.round(2.55 * prefs.opacity)
                  .toString(16)
                  .padStart(2, "0")
              : "transparent",
            boxShadow: prefs.focus ? "0 0 0 200vh #0006" : undefined,
          }}
        >
          <button
            aria-label={t("Move ruler", "Lesehilfe bewegen")}
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                move(
                  Math.min(95, Math.max(5, (e.clientY * 100) / innerHeight)),
                );
            }}
          >
            ⋮
          </button>
        </div>
      )}
      <div
        className="readerLight"
        style={{ background: "rgba(255,154,46," + prefs.warmth / 100 + ")" }}
      />
      <div
        className="readerLight"
        style={{ background: "rgba(0,0,0," + prefs.dim / 100 + ")" }}
      />

      {!loc && !error && (
        <div className="readerLoad">
          <LoaderCircle className="spin" />
          {book.Name}
        </div>
      )}
      {error && (
        <div className="readerLoad">
          {t("Could not open book", "Buch konnte nicht geöffnet werden")}
          <small>{error}</small>
          <button className="primary" onClick={retry}>
            {t("Try again", "Erneut versuchen")}
          </button>
        </div>
      )}
      {loc && (
        <button
          className="bookFooter"
          title={t("Change reading progress", "Lesefortschritt wechseln")}
          style={{
            gridTemplateColumns:
              slots[1] !== 3
                ? "minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)"
                : slots[0] === 3
                  ? "0px 0px minmax(0,1fr)"
                  : slots[2] === 3
                    ? "minmax(0,1fr) 0px 0px"
                    : slots[2] === 0
                      ? "minmax(0,1fr) 0px max-content"
                      : "minmax(0,1fr) 0px minmax(0,1fr)",
            columnGap: "6px",
          }}
          onClick={() => configure({ first: nextIndicator })}
        >
          {slots.map((k, i) => (
            <span key={i}>{footer[k]}</span>
          ))}
        </button>
      )}
      {(visible || !loc || error) && (
        <>
          <div className="readerTop">
            <button title={t("Close book", "Buch schließen")} onClick={finish}>
              <ArrowLeft />
            </button>
            <b>{book.Name}</b>
            {loc && (
              <>
                <button title={titles.toc} onClick={() => display("toc")}>
                  <List />
                </button>
                {!fixed && (
                  <button
                    title={titles.search}
                    onClick={() => display("search")}
                  >
                    <Search />
                  </button>
                )}
                <button
                  title={titles.appearance}
                  onClick={() => display("appearance")}
                >
                  <Type />
                </button>
                <button title={titles.marks} onClick={() => display("marks")}>
                  <BookMarked />
                </button>
                <button
                  title={t("Bookmark", "Lesezeichen")}
                  onClick={() =>
                    changeMark(
                      mark || {
                        value: loc.cfi,
                        index: loc.section.current,
                        fraction: loc.fraction,
                        label:
                          (loc.tocItem?.label || book.Name) +
                          " · " +
                          percent +
                          "%",
                      },
                      !!mark,
                    )
                  }
                >
                  <Bookmark fill={mark ? "currentColor" : "none"} />
                </button>
              </>
            )}
            {loc && (
              <button title={titles.extra} onClick={() => display("extra")}>
                <Ellipsis />
              </button>
            )}
          </div>
          {loc && (
            <div className="readerBottom">
              {drag != null && file && (
                <Preview
                  file={file}
                  fraction={drag}
                  p={prefs}
                  paper={paper}
                  ink={ink}
                  font={font}
                />
              )}
              {next && loc.fraction >= 0.999 && (
                <button className="readerNextBook" onClick={() => read(next)}>
                  {t("Next book", "Nächstes Buch")} · {next.Name}
                  <ChevronRight />
                </button>
              )}
              <div>
                <small>
                  {voiceError
                    ? t("Speech unavailable", "Sprachausgabe nicht verfügbar")
                    : pending
                      ? t(
                          "Saved locally · Sync pending",
                          "Lokal gespeichert · Sync ausstehend",
                        )
                      : loc.tocItem?.label || book.Name}
                </small>
                {returnTo && (
                  <button onClick={() => jump(returnTo)}>
                    {t("Go back", "Zurück")}
                  </button>
                )}
                {!fixed && (android || window.speechSynthesis) && (
                  <button
                    title={t("Read section aloud", "Abschnitt vorlesen")}
                    onClick={() => narrate()}
                  >
                    <Volume2 color={speaking ? "var(--accent)" : undefined} />
                  </button>
                )}
                <span>{percent}%</span>
              </div>
              <div>
                <button
                  title={t("Previous page", "Vorherige Seite")}
                  onClick={() => turn(false)}
                >
                  <ChevronLeft />
                </button>
                <span className="timelineTrack">
                  <Timeline fractions={fractions} marks={marks} />
                  <input
                    onPointerCancel={() => preview(undefined)}
                    onPointerDown={() => put(loc.cfi)}
                    aria-label={t("Reading progress", "Lesefortschritt")}
                    type="range"
                    min="0"
                    max="1"
                    step=".001"
                    value={drag ?? loc.fraction}
                    onChange={(e) => {
                      const x = +e.target.value;
                      preview(x);
                      if (!e.currentTarget.matches(":active")) {
                        remember(loc.cfi);
                        void view.current?.goToFraction(x);
                        preview(undefined);
                      }
                    }}
                    onPointerUp={(e) => {
                      remember(loc.cfi);
                      void view.current?.goToFraction(+e.currentTarget.value);
                      preview(undefined);
                    }}
                  />
                </span>
                <button
                  title={t("Next page", "Nächste Seite")}
                  onClick={() => turn(true)}
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {selection && !panel && (
        <div className="readerSelection">
          {["#ffbd42", "#8ad9a5", "#7fc6ff", "#ff8cbe"].map((color) => (
            <button
              key={color}
              style={{ background: color }}
              title={titles.note}
              onClick={() => changeMark({ ...selection, color })}
            />
          ))}
          <button onClick={() => display("note")}>{t("Note", "Notiz")}</button>
          <button title={titles.lookup} onClick={() => display("lookup")}>
            <Search />
          </button>
          <button onClick={() => select(undefined)}>
            <X />
          </button>
        </div>
      )}
      {panel && (
        <>
          <button
            className="readerShade"
            aria-label={t("Dismiss", "Schließen")}
            onClick={() => {
              display();
              select(undefined);
            }}
          />
          <div className="readerPanel" data-panel={panel}>
            <div>
              <h2>{titles[panel]}</h2>
              <button
                aria-label={t("Close", "Schließen")}
                onClick={() => {
                  display();
                  select(undefined);
                }}
              >
                <X />
              </button>
            </div>

            {panel === "extra" && loc && (
              <>
                <button
                  className="readerRow"
                  onClick={() => {
                    browse(Math.max(0, Math.floor(loc.fraction * pages) - 3));
                    display("pages");
                  }}
                >
                  {titles.pages}
                  <Grid2X2 />
                </button>
                {pin && (
                  <button
                    className="readerRow"
                    onClick={() => {
                      jump(pin);
                      put("");
                    }}
                  >
                    {t("Return to pinned page", "Zur angehefteten Seite")}
                  </button>
                )}
                {!fixed && (
                  <>
                    <button
                      className="readerRow"
                      onClick={() => display("discover")}
                    >
                      {titles.discover}
                    </button>
                    <button
                      className="readerRow"
                      onClick={() => {
                        select(undefined);
                        display("vocab");
                      }}
                    >
                      {titles.vocab}
                    </button>
                  </>
                )}
                <button className="readerRow" onClick={() => display("marks")}>
                  {t("Review highlights", "Markierungen ansehen")}
                </button>
                <button
                  className="readerRow"
                  onClick={() => display("summary")}
                >
                  {titles.summary}
                </button>
              </>
            )}
            {panel === "summary" && (
              <>
                <h3>{book.Name}</h3>
                <p>
                  {session} min · {percent}%
                </p>
                {!fixed && (
                  <>
                    <p>
                      {sectionTime} min ·{" "}
                      {t("Chapter remaining", "Restzeit im Kapitel")}
                    </p>
                    <p>
                      {bookTime} min · {t("Book remaining", "Restzeit im Buch")}
                    </p>
                    {state.current.pace && (
                      <p>
                        {state.current.pace} {t("words/min", "Wörter/min")}
                      </p>
                    )}
                  </>
                )}
                <button className="primary" onClick={close}>
                  {t("Close book", "Buch schließen")}
                </button>
              </>
            )}
            {panel === "pages" &&
              file &&
              view.current &&
              loc &&
              (comic && file instanceof File ? (
                <ComicPages
                  grid
                  v={view.current}
                  file={file}
                  index={loc.section.current}
                  p={prefs}
                  jump={jump}
                  tap={tap}
                />
              ) : (
                <>
                  <div>
                    <button
                      disabled={!batch}
                      onClick={() => browse(Math.max(0, batch - 6))}
                    >
                      <ChevronLeft />
                    </button>
                    <small>{t("Preview", "Vorschau")}</small>
                    <button
                      disabled={batch + 6 >= pages}
                      onClick={() => browse(batch + 6)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                  <section className="pageGrid">
                    {Array.from(
                      { length: Math.min(6, Math.max(1, pages - batch)) },
                      (_, j) => {
                        const n = batch + j,
                          f = fixed
                            ? fractions[n] || 0
                            : Math.min(1, n / pages);
                        return (
                          <button
                            key={n}
                            onClick={() => {
                              put(loc.cfi);
                              remember(loc.cfi);
                              if (fixed) jump(n);
                              else {
                                void view.current?.goToFraction(f);
                                setPanel("");
                                show(false);
                              }
                            }}
                          >
                            <Preview
                              file={file}
                              fraction={f}
                              p={prefs}
                              paper={paper}
                              ink={ink}
                              font={font}
                            />
                          </button>
                        );
                      },
                    )}
                  </section>
                </>
              ))}
            {panel === "footnote" && <p>{footnote}</p>}
            {panel === "discover" && view.current && loc && (
              <Discover
                v={view.current}
                loc={loc}
                search={(x) => find(x, true)}
                image={(url) => {
                  magnify(1);
                  zoomIn(url);
                }}
              />
            )}
            {(panel === "lookup" || panel === "vocab") && (
              <Lookup
                word={selection?.label || ""}
                id={readerID}
                search={find}
                say={narrate}
              />
            )}
            {panel === "appearance" && (
              <>
                <ReadingOptions
                  comic={comic}
                  p={prefs}
                  change={configure}
                  section={section}
                  go={(x) => {
                    setSection(x);
                    modal.current
                      ?.querySelector(".readerPanel")
                      ?.scrollTo(0, 0);
                  }}
                  fixed={fixed}
                  id={readerID}
                  fontReady={!!font}
                  refresh={() => reload((x) => x + 1)}
                />
                <section className="readingScope">
                  <label>
                    {t("Only for this book", "Nur für dieses Buch")}
                    <input
                      type="checkbox"
                      role="switch"
                      checked={custom}
                      onChange={(e) => {
                        if (e.target.checked)
                          localStorage.setItem(
                            customKey,
                            JSON.stringify(prefs),
                          );
                        else {
                          localStorage.removeItem(customKey);
                          setPrefs(storedPrefs(globalKey));
                        }
                        override(e.target.checked);
                      }}
                    />
                  </label>
                  <button onClick={() => configure(defaults)}>
                    <RotateCcw />
                    {t("Reset", "Zurücksetzen")}
                  </button>
                </section>
              </>
            )}
            {panel === "toc" &&
              (toc.length
                ? toc.map((x, n) => (
                    <button
                      key={n}
                      className="readerRow"
                      onClick={() => jump(x.href)}
                    >
                      {x.label}
                    </button>
                  ))
                : view.current?.book.sections.map((_, n) => (
                    <button
                      key={n}
                      className="readerRow"
                      onClick={() => jump(n)}
                    >
                      {n + 1}
                    </button>
                  )))}
            {panel === "search" && (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void search();
                  }}
                >
                  <input
                    autoFocus
                    value={phrase}
                    placeholder={titles.search}
                    onChange={(e) => query(e.target.value)}
                  />
                  <button disabled={finding}>
                    {finding ? <LoaderCircle className="spin" /> : <Search />}
                  </button>
                </form>
                <label>
                  {t("Only up to this page", "Nur bis zu dieser Seite")}
                  <input
                    type="checkbox"
                    role="switch"
                    checked={prior}
                    onChange={(e) => {
                      limit(e.target.checked);
                      if (phrase) void search(phrase, e.target.checked);
                    }}
                  />
                </label>
                {results.map((x) => (
                  <button
                    className="readerRow"
                    key={x.value}
                    onClick={() => jump(x.value)}
                  >
                    {x.label}
                  </button>
                ))}
                {!finding && request.current > 0 && !results.length && (
                  <p>{t("No results", "Keine Treffer")}</p>
                )}
              </>
            )}
            {panel === "marks" && (
              <>
                {!marks.length && (
                  <p>
                    {t(
                      "No saved passages yet.",
                      "Noch keine gespeicherten Stellen.",
                    )}
                  </p>
                )}
                {marks.map((m) => (
                  <div key={m.value}>
                    <button className="readerRow" onClick={() => jump(m.value)}>
                      <span>
                        {m.label}
                        <small>{m.note}</small>
                      </span>
                    </button>
                    <button onClick={() => changeMark(m, true)}>
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </>
            )}
            {panel === "note" && selection && (
              <>
                <p>{selection.label}</p>
                <textarea
                  value={note}
                  autoFocus
                  onChange={(e) => write(e.target.value)}
                />
                <button
                  className="primary"
                  onClick={() => {
                    changeMark({
                      ...selection,
                      note,
                      color: selection.color || "#ffbd42",
                    });
                    display();
                  }}
                >
                  {t("Save", "Speichern")}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {image && (
        <section className="readerImage">
          <button title={t("Close", "Schließen")} onClick={() => zoomIn("")}>
            <X />
          </button>
          <img
            src={image}
            alt=""
            style={{
              width: zoom * 100 + "%",
              maxHeight: zoom === 1 ? "100%" : "none",
            }}
            onClick={() => magnify(zoom === 1 ? 2 : 1)}
          />
        </section>
      )}
    </dialog>
  );
}
