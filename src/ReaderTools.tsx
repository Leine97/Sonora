import { useEffect, useRef, useState } from "react";
import { View, type Location } from "foliate-js/view.js";
import { invoke } from "@tauri-apps/api/core";
import { get, set } from "idb-keyval";
import { t, type Mark, store } from "./bookStore";
import { style, type Prefs } from "./readingStyle";
import {
  Bookmark,
  Search,
  Trash2,
  Volume2,
  Copy,
  ExternalLink,
} from "lucide-react";
import { german } from "./i18n";
export function Lookup({
  word,
  id,
  search,
  say,
}: {
  word: string;
  id: string;
  search: (s: string, prior: boolean) => void;
  say: (s: string) => void;
}) {
  const key = "words:" + id,
    dict = "dictionary:" + id;
  const [words, update] = useState<string[]>(() =>
    JSON.parse(localStorage.getItem(key) || "[]"),
  );
  const [language, setLanguage] = useState(german()),
    [definition, define] = useState(""),
    [message, tell] = useState("");
  const term = word.toLowerCase().trim();
  function save(list: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(list));
      update(list);
    } catch {
      tell(t("Storage full", "Speicher voll"));
    }
  }
  useEffect(() => {
    void get<Record<string, string>>(dict, store)
      .then((x) => define(x && Object.hasOwn(x, term) ? x[term] : ""))
      .catch(() => {});
  }, [dict, term]);
  async function lookup(kind: string) {
    try {
      await invoke("reader_lookup", { kind, text: word, german: language });
    } catch {
      tell(
        t(
          "Cannot open link. Try a shorter selection.",
          "Link nicht verfügbar. Kürzeren Text wählen.",
        ),
      );
    }
  }
  return (
    <>
      {word && (
        <>
          <p className="extract">{word}</p>
          {definition && <blockquote>{definition}</blockquote>}
          <div className="wordActions">
            <button onClick={() => search(word, false)}>
              <Search />
              {t("Find", "Suchen")}
            </button>
            <button onClick={() => say(word)}>
              <Volume2 />
              {t("Speak", "Vorlesen")}
            </button>
            <button
              onClick={() =>
                navigator.clipboard
                  .writeText(word)
                  .then(() => tell(t("Copied", "Kopiert")))
                  .catch(() =>
                    tell(t("Copy unavailable", "Kopieren nicht möglich")),
                  )
              }
            >
              <Copy />
              {t("Copy", "Kopieren")}
            </button>
            <button
              onClick={() =>
                save(
                  words.includes(word)
                    ? words.filter((w) => w !== word)
                    : [word, ...words],
                )
              }
            >
              <Bookmark fill={words.includes(word) ? "currentColor" : "none"} />
              {t("Vocabulary", "Wortliste")}
            </button>
          </div>
          <button className="readerRow" onClick={() => search(word, true)}>
            {t("Previous mentions", "Frühere Erwähnungen")}
          </button>
          <label>
            {t("Open in browser", "Im Browser öffnen")}
            <select
              value={+language}
              onChange={(e) => setLanguage(!!+e.target.value)}
            >
              <option value={0}>English</option>
              <option value={1}>Deutsch</option>
            </select>
          </label>
          {["Wiktionary", "Wikipedia", "Google Translate"].map((x, i) => (
            <button
              key={x}
              className="readerRow"
              onClick={() => lookup(["define", "wiki", "translate"][i])}
            >
              {x}
              <ExternalLink />
            </button>
          ))}
        </>
      )}
      {message && <p role="status">{message}</p>}
      <label className="filePick">
        {t(
          "Offline dictionary · TSV (word, tab, definition)",
          "Wörterbuch · TSV (Wort, Tab, Erklärung)",
        )}
        <input
          type="file"
          accept=".tsv,.txt"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              if (file.size > 32e6) throw Error();
              const entries: Record<string, string> = Object.create(null);
              for (const line of (await file.text()).split(/\r?\n/)) {
                const [w, d] = line.split("\t");
                if (w?.trim() && d?.trim())
                  entries[w.toLowerCase().trim()] = d.trim();
              }
              const n = Object.keys(entries).length;
              if (!n) throw Error();
              await set(dict, entries, store);
              define(entries[term] || "");
              tell(
                n +
                  (n === 1
                    ? t(" entry", " Eintrag")
                    : t(" entries", " Einträge")),
              );
            } catch {
              tell(
                t(
                  "Choose a valid TSV up to 32 MB.",
                  "Gültige TSV bis 32 MB wählen.",
                ),
              );
            }
          }}
        />
      </label>
      {!word &&
        words.map((x) => (
          <div key={x}>
            <button className="readerRow" onClick={() => search(x, false)}>
              {x}
            </button>
            <button
              aria-label={t("Remove", "Entfernen")}
              onClick={() => save(words.filter((w) => w !== x))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
    </>
  );
}
export function Discover({
  v,
  loc,
  search,
  image,
}: {
  v: View;
  loc: Location;
  search: (x: string) => void;
  image: (url: string) => void;
}) {
  const [names, list] = useState<string[]>([]),
    [loading, wait] = useState(true);
  useEffect(() => {
    let alive = true;
    async function run() {
      const tally = new Map<string, number>();
      for (const s of v.book.sections.slice(0, loc.section.current + 1)) {
        if (!alive) return;
        let text = "";
        if (s === v.book.sections[loc.section.current]) {
          const r = loc.range?.cloneRange();
          if (r) {
            r.setStart(r.startContainer.ownerDocument!.body, 0);
            text = r.toString();
          }
        } else text = (await s.createDocument?.())?.body?.textContent || "";
        for (const m of text.matchAll(
          /\b[\p{Lu}][\p{Ll}’'-]{2,}(?: [\p{Lu}][\p{Ll}’'-]{2,})?\b/gu,
        )) {
          const w = m[0];
          if (
            !/^(The|This|And|But|She|Her|His|They|That|For|With|You|Die|Der|Das|Ein|Eine|Und|Sie|Ich|Wir|Dann|Als|Auch|Nicht|Von|Mit|Den|Dem|Was|Wie|Auf|Aus|Wenn|Nur|Doch|Aber|Ihr|Chapter|Kapitel)$/.test(
              w,
            )
          )
            tally.set(w, (tally.get(w) || 0) + 1);
        }
        await new Promise((r) => setTimeout(r, 5));
      }
      if (alive)
        list(
          [...tally]
            .filter((x) => x[1] > 1)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 36)
            .map((x) => x[0]),
        );
    }
    void run()
      .catch(() => {})
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, [v, loc.cfi]);
  return (
    <>
      <p>
        {t(
          "Recurring names & words up to this page",
          "Häufige Namen und Wörter bis hierher",
        )}
      </p>
      <section className="nameTags">
        {loading
          ? "…"
          : names.length
            ? names.map((x) => (
                <button key={x} onClick={() => search(x)}>
                  {x}
                </button>
              ))
            : t("No repeated names yet", "Noch keine häufigen Namen")}
      </section>
      {v.renderer.getContents().some(({ doc }) => doc.images.length > 0) && (
        <p>{t("Chapter illustrations", "Bilder in diesem Kapitel")}</p>
      )}
      <div className="illustrations">
        {v.renderer.getContents().flatMap(({ doc }) =>
          [...doc.images]
            .filter(
              (x) =>
                x.src.startsWith("blob:") || x.src.startsWith("data:image/"),
            )
            .map((x, i) => (
              <button key={i} onClick={() => image(x.src)}>
                <img alt={x.alt} src={x.src} />
              </button>
            )),
        )}
      </div>
    </>
  );
}
export function Preview({
  file,
  fraction,
  p,
  paper,
  ink,
  font,
}: {
  file: File;
  fraction: number;
  p: Prefs;
  paper: string;
  ink: string;
  font: string;
}) {
  const root = useRef<HTMLDivElement>(null),
    [title, name] = useState("");
  useEffect(() => {
    const v = new View(),
      host = root.current!;
    const w = innerWidth,
      h = innerHeight,
      scale = host.closest(".pageGrid")
        ? Math.min(126 / w, 166 / h)
        : Math.min(270 / w, Math.min(260, innerHeight * 0.38) / h);
    host.style.width = w * scale + "px";
    host.style.height = h * scale + "px";
    Object.assign(v.style, {
      display: "block",
      width: w * scale + "px",
      height: h * scale + "px",
      transformOrigin: "top left",
      opacity: "0",
    });
    host.append(v);
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        await v.open(file);
        if (!alive) {
          v.book.destroy?.();
          return;
        }
        v.book.transformTarget?.addEventListener("load", (e) => {
          const d = (e as CustomEvent).detail;
          if (d.isScript) d.allow = false;
        });
        style(
          v,
          {
            ...p,
            size: p.size * scale,
            margin: p.margin * scale,
            width: p.width * scale,
            horizontal: p.horizontal || (Math.min(16, p.margin / 4) * w) / 200,
            paragraph: p.paragraph < 0 ? -1 : p.paragraph * scale,
            indent: p.indent < 0 ? -1 : p.indent * scale,
            zoom: "fit-page",
          },
          paper,
          ink,
          font,
        );
        await v.init({ lastLocation: { fraction } });
        if (!alive) {
          v.close();
          v.book.destroy?.();
          return;
        }
        v.style.opacity = "1";
        if (alive)
          name(
            v.lastLocation?.tocItem?.label ||
              String((v.lastLocation?.section.current ?? 0) + 1),
          );
      } catch {
        if (alive) name("…");
      }
    }, 140);
    return () => {
      alive = false;
      clearTimeout(timer);
      if (v.lastLocation) {
        v.close();
        v.book.destroy?.();
      }
      v.remove();
    };
  }, [file, fraction]);
  return (
    <section className="flip">
      <div style={{ background: paper }} ref={root} />
      <small>
        {title} · {Math.round(fraction * 100)}%
      </small>
    </section>
  );
}
export function Timeline({
  fractions,
  marks,
}: {
  fractions: number[];
  marks: Mark[];
}) {
  return (
    <span className="chapterTicks">
      {fractions.length < 350 &&
        fractions
          .slice(1, -1)
          .map((f, i) => <i key={i} style={{ left: f * 100 + "%" }} />)}
      {marks.map((x) => (
        <b
          key={x.value}
          style={{
            left: (x.fraction ?? fractions[x.index] ?? 0) * 100 + "%",
            background: x.color || "var(--green)",
          }}
        />
      ))}
    </span>
  );
}
