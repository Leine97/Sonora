import React, { useEffect, useRef, useState } from "react";
import type { View } from "foliate-js/view.js";
import type { Prefs } from "./readingStyle";
import { t } from "./bookStore";
type Load = (i: number) => Promise<Blob>;
function borders(img: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const w = (canvas.width = 160),
    h = (canvas.height = 200),
    ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  let l = w,
    r = 0,
    a = h,
    b = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (
        rgba[i + 3] > 100 &&
        Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) < 228
      ) {
        l = Math.min(l, x);
        r = Math.max(r, x);
        a = Math.min(a, y);
        b = Math.max(b, y);
      }
    }
  return [
    Math.max(0, Math.min(l, w - 1 - r, 30) - 1) / w,
    Math.max(0, Math.min(a, h - 1 - b, 36) - 1) / h,
  ];
}
function scrollToIndex(el: HTMLElement, index: number) {
  const item = el.querySelector<HTMLElement>('[data-i="' + index + '"]');
  if (!item) return;
  const bounds = item.getBoundingClientRect(),
    parent = el.getBoundingClientRect();
  if (
    bounds.top >= parent.bottom ||
    bounds.bottom <= parent.top ||
    el.classList.contains("comicGrid")
  )
    item.scrollIntoView({ block: "start" });
}
function Page({
  load,
  i,
  crop,
  sharp,
  zoom,
  grid,
}: {
  load: Load;
  i: number;
  crop: boolean;
  sharp: boolean;
  zoom: string;
  grid: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null),
    [near, show] = useState(false),
    [src, set] = useState(""),
    [ratio, size] = useState(0.68),
    [cut, trim] = useState([0, 0]);
  useEffect(() => {
    const observer = new IntersectionObserver(([x]) => show(x.isIntersecting), {
      rootMargin: "600px",
    });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let alive = true,
      url = "";
    load(i)
      .then((blob) => {
        if (alive) set((url = URL.createObjectURL(blob)));
      })
      .catch(() => {
        if (alive) set("error");
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [near, i, load]);
  const [x, y] = crop ? cut : [0, 0];
  const aspect = (ratio * (1 - 2 * x)) / (1 - 2 * y);
  return (
    <span
      ref={host}
      className="comicFrame"
      style={{
        aspectRatio: String(aspect),
        width:
          grid || zoom === "fit-width"
            ? "100%"
            : zoom === "height"
              ? aspect * 100 + "cqh"
              : zoom === "fit-page"
                ? "min(100%," + aspect * 100 + "cqh)"
                : Number(zoom) * 100 + "%",
      }}
    >
      {near &&
        src &&
        (src === "error" ? (
          t("Image unavailable", "Bild nicht verfügbar")
        ) : (
          <img
            src={src}
            draggable={false}
            alt={String(i + 1)}
            onLoad={(e) => {
              const el = e.currentTarget;
              size(el.naturalWidth / el.naturalHeight);
              try {
                trim(borders(el));
              } catch {}
            }}
            style={{
              width: 100 / (1 - 2 * x) + "%",
              height: 100 / (1 - 2 * y) + "%",
              filter: sharp ? "url(#readerSharp)" : undefined,
            }}
          />
        ))}
    </span>
  );
}
export function ComicPages({
  v,
  file,
  index,
  p,
  grid,
  jump,
  tap,
}: {
  v: View;
  file: File;
  index: number;
  p: Prefs;
  grid: boolean;
  jump: (i: number) => void;
  tap: (fraction: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    [load, set] = useState<Load>(),
    [wide, landscape] = useState(innerWidth > innerHeight);
  const [zoom, scale] = useState(1),
    [error, fail] = useState(false);
  const pinch = useRef(0),
    start = useRef(0);
  const strip = !grid && p.scroll,
    spread = !grid && !strip && (p.spread === 2 || (!p.spread && wide));
  useEffect(() => {
    let alive = true,
      close = () => {};
    async function run() {
      const { ZipReader, BlobReader, BlobWriter } =
        await import("foliate-js/vendor/zip.js");
      const zip = new ZipReader(new BlobReader(file));
      const entries = await zip.getEntries();
      if (!alive) {
        await zip.close();
        return;
      }
      const map = new Map(entries.map((x) => [x.filename, x]));
      close = () => void zip.close();
      set(
        () => (i: number) =>
          map.get(v.book.sections[i].id)!.getData(new BlobWriter()),
      );
    }
    run().catch(() => fail(true));
    const resize = () => landscape(innerWidth > innerHeight);
    window.addEventListener("resize", resize);
    return () => {
      alive = false;
      close();
      window.removeEventListener("resize", resize);
    };
  }, [file, v]);
  useEffect(() => {
    const el = host.current;
    if (!el || !load) return;
    if (grid || strip) scrollToIndex(el, index);
    else el.scrollTop = 0;
  }, [index, load, grid, strip]);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), [strip]);
  const count = v.book.sections.length;
  const pages =
    strip || grid
      ? Array.from({ length: count }, (_, i) => i)
      : spread && index + 1 < count
        ? [index, index + 1]
        : [index];
  const distance = (e: React.TouchEvent) =>
    Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY,
    );
  return (
    <div
      ref={host}
      className={grid ? "comicGrid" : "comicViewport"}
      onScroll={(e) => {
        if (!strip) return;
        const el = e.currentTarget;
        clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          const line = el.getBoundingClientRect().top + el.clientHeight * 0.42;
          const page = [...el.querySelectorAll<HTMLElement>("[data-i]")].find(
            (x) => x.getBoundingClientRect().bottom >= line,
          );
          if (page && +page.dataset.i! !== v.lastLocation?.section.current)
            void v.goTo(+page.dataset.i!);
        }, 160);
      }}
      onTouchStart={(e) => {
        start.current = e.touches[0].clientX;
        if (e.touches.length === 2) pinch.current = distance(e) / zoom;
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 2 && pinch.current)
          scale(Math.min(4, Math.max(1, distance(e) / pinch.current)));
      }}
      onTouchEnd={(e) => {
        if (
          !grid &&
          !strip &&
          !pinch.current &&
          zoom === 1 &&
          p.zoom === "fit-page" &&
          Math.abs(e.changedTouches[0].clientX - start.current) > 72
        )
          tap(e.changedTouches[0].clientX < start.current ? 1 : 0);
        if (!e.touches.length) pinch.current = 0;
      }}
    >
      {error && t("Archive unavailable", "Archiv nicht verfügbar")}
      {load && (
        <section
          style={{
            width: zoom * 100 + "%",
            display: grid ? "grid" : spread ? "flex" : "block",
            direction: spread && p.rtl ? "rtl" : "ltr",
          }}
        >
          {pages.map((i) => (
            <button
              key={i}
              data-i={i}
              aria-current={i === index}
              onClick={(e) => {
                if (grid) jump(i);
                else tap(e.clientX / innerWidth);
              }}
            >
              <Page
                i={i}
                load={load}
                grid={grid}
                sharp={p.sharp}
                crop={p.crop}
                zoom={strip ? "fit-width" : p.zoom}
              />
              {grid && i + 1}
            </button>
          ))}
        </section>
      )}
    </div>
  );
}
