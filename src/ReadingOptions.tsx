import React, { useState } from "react";
import { ChevronRight, ChevronLeft, Trash2 } from "lucide-react";
import { set } from "idb-keyval";
import { t, store } from "./bookStore";
import { android } from "./android";
import {
  type Prefs,
  defaults,
  presets,
  themes,
  cream,
  names,
  fontNames,
} from "./readingStyle";
export default function ReadingOptions({
  p,
  change,
  section,
  go,
  fixed,
  comic,
  id,
  fontReady,
  refresh,
}: {
  p: Prefs;
  change: (d: Partial<Prefs>) => void;
  section: string;
  go: (x: string) => void;
  fixed: boolean;
  comic: boolean;
  id: string;
  fontReady: boolean;
  refresh: () => void;
}) {
  const [name, rename] = useState(""),
    [error, fail] = useState("");
  const key = "profiles:" + id;
  const [saved, save] = useState<[string, Prefs][]>(() =>
    JSON.parse(localStorage.getItem(key) || "[]"),
  );
  function persist(x: [string, Prefs][]) {
    save(x);
    localStorage.setItem(key, JSON.stringify(x));
  }
  const toggle = (k: keyof Prefs, label: string) => (
    <label>
      {label}
      <input
        type="checkbox"
        role="switch"
        checked={!!p[k]}
        onChange={(e) => change({ [k]: e.target.checked })}
      />
    </label>
  );
  const pick = (k: keyof Prefs, label: string, values: string[]) => (
    <label>
      {label}
      <select value={+p[k]} onChange={(e) => change({ [k]: +e.target.value })}>
        {values.map((v, n) => (
          <option value={n} key={n}>
            {v}
          </option>
        ))}
      </select>
    </label>
  );
  const slide = (
    k: keyof Prefs,
    label: string,
    min: number,
    max: number,
    step = 1,
    unit = "",
    off?: string,
  ) => {
    const v = +p[k];
    return (
      <label className="readingSlider">
        <span>{label}</span>
        <output>{v === min && off ? off : v + unit}</output>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={v}
          aria-label={label}
          style={
            {
              "--fill": ((v - min) / (max - min)) * 100 + "%",
            } as React.CSSProperties
          }
          onChange={(e) => change({ [k]: +e.target.value })}
        />
      </label>
    );
  };
  const color = (k: "paper" | "ink" | "rulerColor", label: string) => (
    <label>
      {label}
      <input
        type="color"
        value={p[k]}
        onChange={(e) => change({ [k]: e.target.value })}
      />
    </label>
  );
  const link = (x: string, label: string) => (
    <button className="readerRow" onClick={() => go(x)}>
      {label}
      <ChevronRight />
    </button>
  );
  const off = t("Off", "Aus"),
    system = "System",
    publisher = t("Publisher", "Verlag");
  const foot = [
    "%",
    t("Time left in chapter", "Restzeit im Kapitel"),
    t("Time left in book", "Restzeit im Buch"),
    off,
    t("Pages left", "Restseiten"),
    t("Clock", "Uhr"),
    t("Battery", "Akku"),
    t("Chapter", "Kapitel"),
    t("Finish time", "Endzeit"),
    t("Page", "Seite"),
    t("Location", "Position"),
  ];
  const tabs = [
    ["text", fixed ? t("Page", "Seite") : t("Text", "Text")],
    ["layout", "Layout"],
    ["controls", t("Controls", "Bedienung")],
  ];
  const back = (
    {
      colors: "text",
      profiles: "text",
      type: "text",
      spacing: "layout",
      footer: "layout",
      display: "controls",
      focus: "controls",
      turn: "controls",
    } as Record<string, string>
  )[section];
  const all = [...themes, [p.paper, p.ink], cream];
  const paper = (n: number) => (
    <button
      key={n}
      style={{ background: all[n][0], color: all[n][1] }}
      className="paperSample"
      aria-pressed={p.theme === n}
      aria-label={names()[n]}
      title={names()[n]}
      onClick={() => change({ theme: n, auto: 0 })}
    >
      Aa
    </button>
  );
  return (
    <>
      {back ? (
        <button className="subBack" onClick={() => go(back)}>
          <ChevronLeft />
          {tabs.find((a) => a[0] === back)?.[1]}
        </button>
      ) : (
        <div className="readingTabs">
          {tabs.map(([k, label]) => (
            <button key={k} aria-pressed={section === k} onClick={() => go(k)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <section className="readingOptions">
        {section === "text" && (
          <>
            {!fixed ? (
              <>
                <div className="paperOptions">{[0, 1, 5, 6, 3].map(paper)}</div>
                {pick(
                  "font",
                  t("Font", "Schriftart"),
                  fontNames().slice(0, fontReady ? 10 : 9),
                )}
                {slide("size", t("Font size", "Schriftgröße"), 14, 40)}
                {slide(
                  "spacing",
                  t("Line spacing", "Zeilenabstand"),
                  1.1,
                  2.4,
                  0.1,
                )}
                {link(
                  "type",
                  t("Typography & fonts", "Typografie & Schriften"),
                )}
              </>
            ) : (
              <>
                <label>
                  Zoom
                  <select
                    value={p.zoom}
                    onChange={(e) => change({ zoom: e.target.value })}
                  >
                    {[
                      "fit-page",
                      "fit-width",
                      "height",
                      "1",
                      "1.5",
                      "2",
                      "3",
                    ].map((x, i) =>
                      !comic && i === 2 ? null : (
                        <option key={x} value={x}>
                          {
                            [
                              t("Fit page", "Ganze Seite"),
                              t("Fit width", "Seitenbreite"),
                              t("Fit height", "Seitenhöhe"),
                              "100%",
                              "150%",
                              "200%",
                              "300%",
                            ][i]
                          }
                        </option>
                      ),
                    )}
                  </select>
                </label>
                {slide("contrast", t("Contrast", "Kontrast"), 60, 160, 1, "%")}
                {comic &&
                  toggle("sharp", t("Sharpen images", "Bilder schärfen"))}
                {comic &&
                  toggle(
                    "crop",
                    t("Trim white borders", "Weiße Ränder entfernen"),
                  )}
              </>
            )}
            {link(
              "colors",
              t("Page colors", "Seitenfarben") + " · " + names()[p.theme],
            )}
            {link("profiles", t("Reading profiles", "Leseprofile"))}
          </>
        )}
        {section === "colors" && (
          <>
            <div className="colorGrid">
              {all.map((_, n) => (
                <div key={n}>
                  {paper(n)}
                  <small>{names()[n]}</small>
                </div>
              ))}
            </div>
            {(p.theme === 10 || p.night === 10) && (
              <>
                {color("paper", t("Paper", "Papier"))}
                {color("ink", t("Ink", "Textfarbe"))}
              </>
            )}
            {toggle("texture", t("Paper grain", "Papierstruktur"))}
            {pick("auto", t("Night theme", "Nachtmodus"), [
              off,
              system,
              t("Schedule", "Zeitplan"),
            ])}
            {!!p.auto && pick("night", t("At night", "Nachts"), names())}
            {p.auto === 2 &&
              (["dayStart", "nightStart"] as const).map((k, i) => (
                <label key={k}>
                  {i ? t("Night", "Nacht") : t("Day", "Tag")}
                  <input
                    type="time"
                    value={p[k]}
                    onChange={(e) => change({ [k]: e.target.value })}
                  />
                </label>
              ))}
          </>
        )}
        {section === "type" && (
          <>
            {slide("weight", t("Font weight", "Schriftstärke"), 300, 900, 50)}
            {slide(
              "letters",
              t("Letter spacing", "Zeichenabstand"),
              -0.03,
              0.15,
              0.01,
              " em",
            )}
            {slide(
              "words",
              t("Word spacing", "Wortabstand"),
              -0.05,
              0.5,
              0.01,
              " em",
            )}
            {toggle("decorate", t("Decorative headings", "Kapitelverzierung"))}
            {toggle("cap", t("Drop caps", "Initialen"))}
            <label className="filePick">
              {t("Import a font", "Schrift importieren")}
              <input
                type="file"
                accept=".ttf,.otf,.woff,.woff2"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    if (file.size > 12e6) throw Error();
                    await new FontFace(
                      "Import",
                      await file.arrayBuffer(),
                    ).load();
                    await set("font:" + id, file, store);
                    refresh();
                    change({ font: 9 });
                    fail("");
                  } catch {
                    fail(
                      t(
                        "Choose a valid font under 12 MB.",
                        "Gültige Schrift unter 12 MB wählen.",
                      ),
                    );
                  }
                }}
              />
            </label>
            {error}
          </>
        )}
        {section === "profiles" && (
          <>
            {presets().map(([n, values]) => (
              <button
                className="readerRow"
                key={n}
                onClick={() => {
                  change({
                    ...defaults,
                    ...values,
                    status: values.status ?? p.status,
                    clockBesideCamera: p.clockBesideCamera,
                    lock: p.lock,
                    volume: p.volume,
                    fullscreen: p.fullscreen,
                  });
                  go("text");
                }}
              >
                {n}
                <ChevronRight />
              </button>
            ))}
            {saved.map(([n, v]) => (
              <div className="profileRow" key={n}>
                <button
                  className="readerRow"
                  onClick={() => {
                    change({ ...defaults, ...v });
                    go("text");
                  }}
                >
                  {n}
                </button>
                <button
                  title={t("Remove", "Entfernen")}
                  onClick={() => persist(saved.filter((x) => x[0] !== n))}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) {
                  persist([
                    ...saved.filter((x) => x[0] !== name.trim()),
                    [name.trim(), p],
                  ]);
                  rename("");
                }
              }}
            >
              <input
                placeholder={t("Profile name", "Profilname")}
                maxLength={32}
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
              <button disabled={!name.trim()}>{t("Save", "Speichern")}</button>
            </form>
          </>
        )}
        {section === "layout" && (
          <>
            {fixed ? (
              comic && (
                <>
                  {pick("spread", t("Page layout", "Seitenansicht"), [
                    t("Automatic", "Automatisch"),
                    t("Single", "Einzelseite"),
                    t("Spread", "Doppelseite"),
                  ])}
                  {toggle("scroll", t("Vertical strip", "Vertikaler Streifen"))}
                </>
              )
            ) : (
              <>
                {slide("margin", t("Margins", "Ränder"), 14, 72)}
                <label>
                  {t("Two columns on wide screens", "Zwei Spalten bei Platz")}
                  <input
                    type="checkbox"
                    role="switch"
                    checked={p.columns === 2}
                    onChange={(e) =>
                      change({ columns: e.target.checked ? 2 : 1 })
                    }
                  />
                </label>
                {toggle("justify", t("Justify text", "Blocksatz"))}
                {toggle(
                  "scroll",
                  t("Continuous scrolling", "Fortlaufend scrollen"),
                )}
                {link("spacing", t("Spacing & margins", "Abstände & Ränder"))}
              </>
            )}
            {link("footer", t("Reading progress", "Lesefortschritt"))}
          </>
        )}
        {section === "spacing" && (
          <>
            {slide(
              "horizontal",
              t("Side margins", "Seitenränder"),
              0,
              90,
              1,
              " px",
              "Auto",
            )}
            {slide(
              "margin",
              t("Top & bottom", "Oben & unten"),
              14,
              72,
              1,
              " px",
            )}
            {slide(
              "width",
              t("Column width", "Spaltenbreite"),
              360,
              1100,
              10,
              " px",
            )}
            {slide(
              "paragraph",
              t("Paragraph spacing", "Absatzabstand"),
              -1,
              24,
              1,
              " px",
              publisher,
            )}
            {slide(
              "indent",
              t("First line", "Einzug"),
              -1,
              48,
              1,
              " px",
              publisher,
            )}
            {toggle("hyphen", t("Hyphenation", "Silbentrennung"))}
          </>
        )}
        {section === "footer" && (
          <>
            <small>
              {t(
                "Tap the footer to cycle the left indicator. ≈ marks estimated pages of 250 words.",
                "Tippe auf die Fußzeile, um die linke Anzeige zu wechseln. ≈ steht für geschätzte Seiten mit 250 Wörtern.",
              )}
            </small>
            {pick("first", t("Left", "Links"), foot)}
            {pick("footer", t("Center", "Mitte"), foot)}
            {pick("last", t("Right", "Rechts"), foot)}
            {toggle(
              "summary",
              t("Summary when closing", "Bilanz beim Schließen"),
            )}
          </>
        )}
        {section === "controls" && (
          <>
            {android
              ? pick("status", t("Status bar", "Statusleiste"), [
                  t("Hidden", "Aus"),
                  t("Clock only", "Nur Uhr"),
                  t("Show", "Ein"),
                ])
              : toggle("fullscreen", t("Fullscreen", "Vollbild"))}
            {android && p.status === 1 && toggle(
              "clockBesideCamera",
              t("Clock beside camera", "Uhr neben Kamera"),
            )}
            {toggle("rtl", t("Right to left", "Rechts nach links"))}
            {android && (
              <>
                {toggle(
                  "volume",
                  t(
                    "Volume buttons turn pages",
                    "Mit Lautstärketasten blättern",
                  ),
                )}
                {toggle("lock", t("Lock orientation", "Ausrichtung sperren"))}
              </>
            )}
            {link("turn", t("Page turns", "Umblättern"))}
            {link("display", t("Light & screen", "Licht & Bildschirm"))}
            {link("focus", t("Focus & pacing", "Fokus & Tempo"))}
          </>
        )}
        {section === "turn" && (
          <>
            {pick("motion", t("Transition", "Übergang"), [
              t("Instant", "Sofort"),
              t("Slide", "Schieben"),
              t("Fade", "Blenden"),
              t("Curl", "Blättern"),
            ])}
            {slide("speed", t("Duration", "Dauer"), 120, 600, 20, " ms")}
            {slide("zone", t("Tap zones", "Tippbereiche"), 0, 42, 1, "%", off)}
            {toggle("left", t("Left-handed taps", "Linkshändig tippen"))}
            {android && toggle("haptic", t("Haptic feedback", "Vibration"))}
          </>
        )}
        {section === "display" && (
          <>
            {android && (
              <>
                {slide(
                  "brightness",
                  t("Brightness", "Helligkeit"),
                  0,
                  100,
                  1,
                  "%",
                  system,
                )}
                {toggle(
                  "edge",
                  t(
                    "Swipe left edge for brightness",
                    "Helligkeit am linken Rand",
                  ),
                )}
              </>
            )}
            {slide("dim", t("Extra dim", "Abdunkeln"), 0, 70, 1, "%")}
            {slide("warmth", t("Warmth", "Wärme"), 0, 45, 1, "%")}
            {slide(
              "timeout",
              t("Keep awake", "Wach halten"),
              0,
              60,
              1,
              " min",
              t("Always", "Immer"),
            )}
          </>
        )}
        {section === "focus" && (
          <>
            {slide(
              "ruler",
              t("Reading ruler", "Lesehilfe"),
              0,
              6,
              1,
              " ×",
              off,
            )}
            {color("rulerColor", t("Ruler color", "Farbe"))}
            {slide("opacity", t("Opacity", "Deckkraft"), 5, 65, 1, "%")}
            {toggle("focus", t("Dim surrounding text", "Umgebung dimmen"))}
            {(!fixed || comic) &&
              slide(
                "pace",
                t("Auto scroll", "Automatisch scrollen"),
                0,
                100,
                1,
                " px/s",
                off,
              )}
            {!fixed &&
              slide(
                "rate",
                t("Narration speed", "Vorlesetempo"),
                0.5,
                2,
                0.1,
                "×",
              )}
          </>
        )}
      </section>
    </>
  );
}
