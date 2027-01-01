import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  History,
  Plane,
  Play,
  ArrowDownToLine,
  Headphones,
  Timer,
  CalendarDays,
} from "lucide-react";
import { options, seriesNext } from "./listening";
import { player as p } from "./player";
import { downloads as cache } from "./downloads";
import { android } from "./android";
import {
  api,
  lengthOf,
  clock,
  ensureDetails,
  type Book,
  type Library,
  type Connection,
} from "./library";
import { german, tr } from "./i18n";
const t = (a: string, b: string) => (german() ? b : a);
type Key = keyof typeof options;
function setting(
  key: Key,
  en: string,
  de: string,
  values?: number[],
  unit = "",
) {
  const val = options[key];
  const set = (v: number | boolean) => {
    Object.assign(options, { [key]: v });
    p.configure();
  };
  return (
    <label className="pref" key={key}>
      <span>{t(en, de)}</span>
      {typeof val === "boolean" ? (
        <input
          type="checkbox"
          checked={val}
          onChange={(e) => set(e.target.checked)}
        />
      ) : values ? (
        <select value={val} onChange={(e) => set(Number(e.target.value))}>
          {values.map((v) => (
            <option key={v} value={v}>
              {unit === "hour"
                ? String(v).padStart(2, "0") + ":00"
                : v === 0
                  ? tr("Off")
                  : v + unit}
            </option>
          ))}
        </select>
      ) : (
        <input
          type="number"
          min={1}
          max={180}
          defaultValue={val}
          onChange={(e) => {
            if (e.target.validity.valid && e.target.value) set(+e.target.value);
          }}
          onBlur={(e) => {
            e.target.value = String(val);
          }}
        />
      )}
    </label>
  );
}
const hours = Array.from({ length: 24 }, (_, i) => i),
  seconds = [0, 2, 3, 5, 10, 15, 20, 30, 45, 60];
function fold(en: string, de: string, children: React.ReactNode) {
  return (
    <details className="pref-fold">
      <summary>
        {t(en, de)}
        <ChevronDown />
      </summary>
      {children}
    </details>
  );
}
export function ListeningSettings() {
  return (
    <div className="listen-settings">
      {setting(
        "chapterBar",
        "Show chapter progress",
        "Kapitelfortschritt anzeigen",
      )}
      {setting(
        "autoNext",
        "Play next book in series",
        "Nächsten Band abspielen",
      )}
      {fold(
        "Smart rewind",
        "Intelligentes Zurückspulen",
        <>
          {setting(
            "rewind",
            "Rewind when resuming",
            "Beim Fortsetzen zurückspulen",
          )}
          {options.rewind && (
            <>
              {setting(
                "short",
                "Paused for 30s – 5m",
                "Pause von 30 s bis 5 min",
                seconds,
                " s",
              )}
              {setting(
                "medium",
                "5 minutes – 1 hour",
                "5 Minuten bis 1 Stunde",
                seconds,
                " s",
              )}
              {setting(
                "long",
                "Over an hour",
                "Ab einer Stunde",
                seconds,
                " s",
              )}
            </>
          )}
        </>,
      )}
      {fold(
        "Sleep timer",
        "Schlaftimer",
        <>
          {setting("timer", "Default minutes", "Standarddauer (Min.)")}
          {setting("fade", "Fade out", "Ausblenden", seconds, " s")}
          {setting(
            "extend",
            "Restart if resumed within 90s",
            "Bei Fortsetzung innerhalb von 90 s neu starten",
          )}
          {android &&
            setting(
              "shake",
              "Shake to restart timer",
              "Durch Schütteln neu starten",
            )}
          {setting(
            "night",
            "Start automatically at bedtime",
            "Zur Schlafenszeit automatisch starten",
          )}
          {options.night && (
            <>
              {setting("bed", "From", "Von", hours, "hour")}
              {setting("wake", "Until", "Bis", hours, "hour")}
            </>
          )}
        </>,
      )}
      {fold(
        "Audio enhancements",
        "Klangverbesserungen",
        <>
          {setting("clarity", "Voice clarity", "Sprachverständlichkeit")}
          {setting(
            "boost",
            "Volume boost",
            "Verstärkung",
            [0, 2, 4, 6, 9],
            " dB",
          )}
        </>,
      )}
    </div>
  );
}
export function DownloadSettings() {
  return fold(
    "Download rules",
    "Downloadregeln",
    <>
      {android && setting("wifi", "Wi-Fi only", "Nur WLAN")}
      {android && setting("charging", "Only while charging", "Nur beim Laden")}
      {setting(
        "limit",
        "Storage limit",
        "Speicherlimit",
        [0, 1, 2, 5, 10, 20, 50, 100],
        " GB",
      )}
      {setting(
        "retries",
        "Retry failed transfers",
        "Fehlversuche wiederholen",
        [0, 1, 2, 3, 5],
      )}
      {setting(
        "cleanup",
        "Remove finished auto-downloads",
        "Beendete Auto-Downloads löschen",
        [0, 1, 3, 7, 14, 30],
        t(" days", " Tage"),
      )}
      <p>
        {t(
          "Pinned and manually saved books stay on this device.",
          "Angeheftete und manuell gespeicherte Bücher bleiben auf diesem Gerät.",
        )}
      </p>
    </>,
  );
}
export function finish(seconds: number) {
  const now = new Date(),
    date = new Date(+now + (1000 * Math.max(0, seconds)) / p.speed);
  return (
    t("Ends ", "Ende ") +
    date.toLocaleTimeString(german() ? "de-DE" : "en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      ...(now.toDateString() === date.toDateString()
        ? {}
        : { weekday: "short" }),
    })
  );
}
export function Sleep({ close }: { close: () => void }) {
  const [mins, set] = useState(String(options.timer));
  const start = (n: number, c = 0) => {
    p.timer(n, c);
    close();
  };
  const left = p.sleep
    ? (p.sleep - Date.now()) / 1000
    : (p.chapterEnd - p.time) / p.speed;
  return (
    <>
      {left > 0 && (
        <div className="listen-row">
          <b>{clock(left)}</b>
          <button className="secondary" onClick={() => start(left / 60 + 5)}>
            +5 min
          </button>
        </div>
      )}
      <div className="sleep-grid">
        {[5, 10, 15, 20, 30, 45, 60, 90].map((n) => (
          <button key={n} onClick={() => start(n)}>
            {n} {tr("minutes")}
          </button>
        ))}
      </div>
      <form
        className="timer-custom"
        onSubmit={(e) => {
          e.preventDefault();
          start(+mins);
        }}
      >
        <label>
          <input
            type="number"
            min="1"
            max="720"
            required
            aria-label={tr("minutes")}
            value={mins}
            onChange={(e) => set(e.target.value)}
          />{" "}
          min
        </label>
        <button className="primary">
          <Timer />
          {t("Start timer", "Timer starten")}
        </button>
      </form>
      {[1, 2, 3]
        .filter((n) => p.chapters[p.chapter + n - 1])
        .map((n) => (
          <div key={n} className="line">
            <button onClick={() => start(0, n)}>
              {n === 1
                ? tr("End of chapter")
                : t("After ", "Nach ") + n + t(" chapters", " Kapiteln")}
              <time>
                {lengthOf(
                  (p.chapters[p.chapter + n - 1].end - p.time) / p.speed,
                )}
              </time>
            </button>
          </div>
        ))}
      <button className="secondary" onClick={() => start(0)}>
        {tr("Turn off")}
      </button>
    </>
  );
}
export function Positions({ close }: { close: () => void }) {
  const points = p.points;
  return (
    <>
      <p>{p.book?.title}</p>
      {!points.length && (
        <p>
          {t(
            "Pauses, jumps and timers will appear here.",
            "Pausen, Sprünge und Timer erscheinen hier.",
          )}
        </p>
      )}
      {points.map((a, i) => (
        <button
          key={i}
          className="listen-row point"
          disabled={p.busy}
          onClick={() => {
            p.seek(a.time, true);
            close();
          }}
        >
          <History />
          <span>
            {tr(a.reason)} · {clock(a.time)}
            <small>
              {a.chapter} ·{" "}
              {new Date(a.at).toLocaleString(german() ? "de-DE" : "en-GB", {
                dateStyle: "short",
                timeStyle: "short",
              })}
            </small>
          </span>
          <Play />
        </button>
      ))}
    </>
  );
}
type Plan = { book: Book; start: number; end: number };
function SavePlan({
  plan,
  label,
  d,
}: {
  plan: Plan[];
  label: string;
  d: Library;
}) {
  const [status, set] = useState("");
  const [busy, working] = useState(false);
  const save = async () => {
    const c = cache.c;
    working(true);
    set("");
    try {
      const before = cache.jobs.length;
      for (const { book, start, end } of plan) {
        if (c !== cache.c) return;
        await ensureDetails(book);
        if (c !== cache.c) return;
        cache.enqueue(book, start, "full", false, d.progress[book.key], end);
      }
      cache.update();
      set(
        cache.jobs.length > before
          ? tr("Download queued")
          : tr("Files already saved or queued"),
      );
    } catch (e) {
      set(String(e));
    } finally {
      working(false);
    }
  };
  return cache.enabled && plan.length ? (
    <>
      <button disabled={busy} className="secondary" onClick={save}>
        <ArrowDownToLine />
        {busy ? "…" : label}
      </button>
      {status && <small role="status">{status}</small>}
    </>
  ) : null;
}
export function Travel({ d }: { d: Library }) {
  const [duration, set] = useState(5);
  const plan: Plan[] = [];
  let need = duration * 3600 * p.speed;
  let b: Book | undefined =
    p.book ||
    p.queue[0] ||
    d.all
      .filter(
        (b) => d.progress[b.key]?.currentTime && !d.progress[b.key].isFinished,
      )
      .sort(
        (a, b) => d.progress[b.key].lastUpdate - d.progress[a.key].lastUpdate,
      )[0];
  const queue = p.queue.filter((item) => item.key !== b?.key);
  const seen = new Set<string>();
  while (b && need > 0) {
    if (!seen.has(b.key)) {
      seen.add(b.key);
      const start =
        b.key === p.book?.key
          ? p.time
          : d.progress[b.key]?.isFinished
            ? 0
            : d.progress[b.key]?.currentTime || 0;
      const end = Math.min(b.duration, start + need);
      if (end > start) {
        plan.push({ book: b, start, end });
        need -= end - start;
      }
    }
    const next: Book | undefined = queue.shift() || seriesNext(d, b);
    b = next && seen.has(next.key) && !queue.length ? undefined : next;
  }
  return (
    <details className="travel listen-card">
      <summary>
        <Plane />
        {t("Travel mode", "Reisemodus")}
        <ChevronDown />
      </summary>
      <p>
        {t(
          "Pack your current book, queue and next volumes for offline listening. Single-file books download in full.",
          "Aktuelles Hörbuch, Warteschlange und Folgebände offline speichern. Einzeldateien werden komplett geladen.",
        )}
      </p>
      <div className="listen-row">
        {[2, 5, 12, 24].map((h) => (
          <button
            className="secondary"
            key={h}
            aria-pressed={duration === h}
            onClick={() => set(h)}
          >
            {h} h
          </button>
        ))}
      </div>
      {plan.map((a) => (
        <div className="listen-row" key={a.book.key}>
          <span>{a.book.title}</span>
          <b>{lengthOf((a.end - a.start) / p.speed)}</b>
        </div>
      ))}
      {need > 0 && (
        <p>
          {t(
            "Add more to the queue to cover the full trip.",
            "Für die gesamte Reise weitere Titel zur Warteschlange hinzufügen.",
          )}
        </p>
      )}
      <SavePlan
        plan={plan}
        d={d}
        label={
          t("Download ", "Herunterladen · ") +
          lengthOf(duration * 3600 - need / p.speed)
        }
      />
    </details>
  );
}
export function SeriesOverview({
  name,
  books,
  d,
  play,
}: {
  name: string;
  books: Book[];
  d: Library;
  play: (b: Book) => void;
}) {
  const pos = (b: Book) =>
    d.progress[b.key]?.isFinished
      ? b.duration
      : b.key === p.book?.key
        ? p.time
        : d.progress[b.key]?.currentTime || 0;
  const left = books.filter((b) => b.duration > 0 && pos(b) < b.duration);
  const next = left.find((b) => pos(b) > 0) || left[0];
  const remaining = left.reduce((s, b) => s + b.duration - pos(b), 0);
  const done = books.filter((b) => d.progress[b.key]?.isFinished).length;
  const numbers = books
    .map((b) => Number(b.series.find((s) => s.name === name)?.sequence))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  const gaps = numbers.flatMap((n, i) => {
    const prev = numbers[i - 1] || 0;
    return n > prev + 1
      ? [n === prev + 2 ? String(n - 1) : prev + 1 + "–" + (n - 1)]
      : [];
  });
  return (
    <div className="listen-card">
      <div className="listen-row">
        <b>
          {done} / {books.length} {t("finished", "beendet")}
        </b>
        <span>
          {lengthOf(remaining / p.speed)} {tr("left")}
        </span>
      </div>
      {gaps.length > 0 && (
        <p>
          {t("Missing from this shelf", "Fehlt in diesem Regal")} ·{" "}
          {gaps.join(", ")}
        </p>
      )}
      <div className="volumes">
        {books.map((b) => (
          <div key={b.key} title={b.title}>
            <i
              style={{
                width: Math.min(100, (100 * pos(b)) / (b.duration || 1)) + "%",
              }}
            />
          </div>
        ))}
      </div>
      {next && (
        <>
          <p>
            {t("Up next", "Als Nächstes")} · {next.title} ·{" "}
            {finish(next.duration - pos(next))}
          </p>
          <div className="listen-actions">
            <button
              className="primary"
              onClick={() => {
                if (next.key !== p.book?.key || !p.playing) play(next);
              }}
              disabled={p.busy || (next.key === p.book?.key && p.playing)}
            >
              <Play />
              {t("Continue series", "Serie fortsetzen")}
            </button>
            <SavePlan
              d={d}
              plan={left.map((book) => ({
                book,
                start: pos(book),
                end: book.duration,
              }))}
              label={t("Download remaining", "Rest herunterladen")}
            />
          </div>
        </>
      )}
      {setting(
        "autoNext",
        "Play next book in series",
        "Nächsten Band abspielen",
      )}
    </div>
  );
}

type Stats = {
  recentSessions?: {
    id: string;
    updatedAt: number;
    libraryItemId: string;
    displayTitle?: string;
    mediaMetadata?: { title?: string };
    timeListening: number;
  }[];
  totalTime: number;
  days: Record<string, number>;
  items: Record<
    string,
    {
      timeListening: number;
      mediaMetadata?: { title: string; author?: string; authorName?: string };
    }
  >;
};
function dates(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - n + 1 + i);
    return {
      day,
      key: [
        day.getFullYear(),
        String(day.getMonth() + 1).padStart(2, "0"),
        String(day.getDate()).padStart(2, "0"),
      ].join("-"),
    };
  });
}
function example(d?: Library): Stats {
  const days = Object.fromEntries(
    dates(30).map(({ key }, i) => [
      key,
      [800, 0, 1800, 3900, 1500, 4400, 3300, 5100, 2400][i % 9],
    ]),
  );
  const totalTime = Object.values(days).reduce((a, b) => a + b, 0);
  return {
    days,
    totalTime,
    items: Object.fromEntries(
      (d?.books || [])
        .slice(0, 4)
        .map((b, i) => [
          b.id,
          { timeListening: totalTime * [0.4, 0.3, 0.2, 0.1][i] },
        ]),
    ),
  };
}
type Review = {
  totalListeningTime: number;
  totalListeningSessions: number;
  numBooksFinished: number;
  topAuthors?: { name: string }[];
  topGenres?: { genre: string }[];
  mostListenedNarrator?: { name: string };
};
function YearReview() {
  const year = new Date().getFullYear() - 1;
  const [expanded, toggle] = useState(false);
  const [review, set] = useState<Review | null>();
  useEffect(() => {
    if (!expanded || review) return;
    let active = true;
    api("me/stats/year/" + year)
      .then((r) => {
        if (active) set(Number.isFinite(r?.totalListeningTime) ? r : null);
      })
      .catch(() => {
        if (active) set(null);
      });
    return () => {
      active = false;
    };
  }, [expanded, year]);
  return (
    <section className="year-review">
      <button
        className="listen-row"
        aria-expanded={expanded}
        onClick={() => toggle(!expanded)}
      >
        <CalendarDays />
        <b>
          {t("Year in review", "Jahresrückblick")} · {year}
        </b>
        <ChevronDown />
      </button>
      {expanded &&
        (!review ? (
          <p>
            {review === null
              ? t(
                  "Year in review unavailable.",
                  "Jahresrückblick nicht verfügbar.",
                )
              : tr("Loading")}
          </p>
        ) : (
          <div className="review-grid">
            <span>
              {t("Listening time", "Hörzeit")}
              <b>{lengthOf(review.totalListeningTime)}</b>
            </span>
            <span>
              {t("Sessions", "Sitzungen")}
              <b>{review.totalListeningSessions}</b>
            </span>
            <span>
              {t("Books finished", "Bücher beendet")}
              <b>{review.numBooksFinished}</b>
            </span>
            {review.topAuthors?.length ? (
              <span>
                {t("Top author", "Meistgehörter Autor")}
                <b>{review.topAuthors[0].name}</b>
              </span>
            ) : null}
            {review.topGenres?.length ? (
              <span>
                {t("Top genre", "Meistgehörtes Genre")}
                <b>{review.topGenres[0].genre}</b>
              </span>
            ) : null}
            {review.mostListenedNarrator?.name && (
              <span>
                {t("Top narrator", "Meistgehörter Sprecher")}
                <b>{review.mostListenedNarrator.name}</b>
              </span>
            )}
          </div>
        ))}
    </section>
  );
}

function Activity({ stats, loc }: { stats: Stats; loc: string }) {
  const year = dates(365);
  const [selected, choose] = useState(364);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (grid.current) grid.current.scrollLeft = grid.current.scrollWidth;
  }, []);
  const selectedDay = year[selected];
  const start = (year[0].day.getDay() + 6) % 7;
  const count = year.filter(({ key }) => stats.days?.[key] > 0).length;
  return (
    <section className="listen-card activity">
      <b>
        {t("Last 365 days", "Letzte 365 Tage")} · {count} {t("active", "aktiv")}
      </b>
      <div
        ref={grid}
        className="activity-grid"
        role="group"
        aria-label={t("Listening activity", "Höraktivität")}
      >
        {year.map(({ key, day }, i) => {
          const value = Number(stats.days?.[key]) || 0;
          const label = day.toLocaleDateString(loc) + " · " + lengthOf(value);
          return (
            <button
              key={key}
              aria-label={label}
              title={label}
              tabIndex={i === selected ? 0 : -1}
              aria-pressed={i === selected}
              onClick={() => choose(i)}
              onKeyDown={(e) => {
                const delta = (
                  {
                    ArrowUp: -1,
                    ArrowDown: 1,
                    ArrowRight: 7,
                    ArrowLeft: -7,
                  } as Record<string, number>
                )[e.key];
                if (!delta) return;
                e.preventDefault();
                const next = Math.max(0, Math.min(364, i + delta));
                choose(next);
                (
                  e.currentTarget.parentElement?.children[next] as HTMLElement
                )?.focus();
              }}
              style={{
                gridRowStart: i === 0 ? start + 1 : undefined,
                background: value
                  ? `rgba(187,255,104,${Math.min(1, 0.24 + value / 7200)})`
                  : undefined,
              }}
            />
          );
        })}
      </div>
      <small>
        {selectedDay.day.toLocaleDateString(loc, { dateStyle: "long" })} ·{" "}
        {lengthOf(stats.days?.[selectedDay.key] || 0)}
      </small>
    </section>
  );
}

export function Statistics({
  c,
  d,
  cover,
  open,
}: {
  c: Connection;
  d?: Library;
  cover: (b: Book) => React.ReactNode;
  open: (b: Book) => void;
}) {
  const [stats, set] = useState<Stats>(),
    [n, count] = useState(7),
    [selected, selectDay] = useState<number>(),
    [error, fail] = useState(false),
    [all, showAll] = useState(false);
  useEffect(() => {
    let current = true;
    fail(false);
    set(undefined);
    if (!c.media) set(example(d));
    else if (!c.offline)
      api("me/listening-stats")
        .then((s) => {
          if (current) set(s);
        })
        .catch(() => {
          if (current) fail(true);
        });
    return () => {
      current = false;
    };
  }, [c, d]);
  const days = dates(n).map(({ day, key }) => ({
    day,
    value: Number(stats?.days?.[key]) || 0,
  }));
  const max = Math.max(60, ...days.map((a) => a.value)),
    sum = days.reduce((a, b) => a + b.value, 0);
  const loc = german() ? "de-DE" : "en-GB";
  const sessions = stats?.recentSessions || [];
  const streak = dates(Object.keys(stats?.days || {}).length + 1)
    .reverse()
    .findIndex(({ key }) => !stats?.days?.[key]);
  const top = Object.entries(stats?.items || {})
    .filter(([, v]) => v.timeListening > 0)
    .sort((a, b) => b[1].timeListening - a[1].timeListening)
    .slice(0, 5);
  return (
    <div className="stats">
      <div className="eyebrow">
        <Headphones />
        {c.media ? c.username : t("Sample data", "Beispieldaten")}
      </div>
      <h1>{tr("Statistics")}</h1>
      {error || c.offline ? (
        <p>
          {t(
            "Reconnect and refresh to load listening statistics.",
            "Verbindung herstellen und aktualisieren, um Statistiken zu laden.",
          )}
        </p>
      ) : !stats ? (
        <p>{tr("Loading")}</p>
      ) : (
        <>
          {c.media && <YearReview />}
          <div className="account-totals">
            <span>
              <b>{Object.keys(stats.items || {}).length.toLocaleString(loc)}</b>
              {t("Items listened to", "Gehörte Medien")}
            </span>
            <span>
              <b>{Object.keys(stats.days || {}).length.toLocaleString(loc)}</b>
              {t("Days listened", "Gehörte Tage")}
            </span>
            <span>
              <b>{Math.round(stats.totalTime / 60).toLocaleString(loc)}</b>
              {t("Minutes listened", "Gehörte Minuten")}
            </span>
          </div>
          <div className={sessions.length ? "stats-columns" : ""}>
            <div className="listen-card">
              <div className="listen-row">
                <b>{t("Listening time", "Hörzeit")}</b>
                <select
                  aria-label={t("Period", "Zeitraum")}
                  value={n}
                  onChange={(e) => {
                    selectDay(undefined);
                    count(+e.target.value);
                  }}
                >
                  {[7, 30].map((i) => (
                    <option key={i} value={i}>
                      {t("Last ", "Letzte ")}
                      {i}
                      {t(" days", " Tage")}
                    </option>
                  ))}
                </select>
              </div>
              <div className="listen-row">
                <strong>{lengthOf(sum)}</strong>
                {selected !== undefined && (
                  <span aria-live="polite">
                    {days[selected].day.toLocaleDateString(loc, {
                      day: "numeric",
                      month: "short",
                    })}{" "}
                    · {lengthOf(days[selected].value)}
                  </span>
                )}
              </div>
              <div className="week">
                {days.map(({ day, value }, i) => (
                  <button
                    key={i}
                    aria-pressed={i === selected}
                    onClick={() => selectDay(i === selected ? undefined : i)}
                    aria-label={
                      day.toLocaleDateString(loc) + " · " + lengthOf(value)
                    }
                    title={
                      day.toLocaleDateString(loc) + " · " + lengthOf(value)
                    }
                  >
                    <i
                      style={{ height: Math.max(2, (value / max) * 100) + "%" }}
                    />
                    {n === 7 && (
                      <small>
                        {day.toLocaleDateString(loc, { weekday: "short" })}
                      </small>
                    )}
                  </button>
                ))}
              </div>
              <div className="listen-row totals">
                <span>
                  <CalendarDays />
                  {t("Active days", "Aktive Tage")}{" "}
                  <b>
                    {days.filter((a) => a.value).length}/{n}
                  </b>
                </span>
                <span>
                  {t("Daily average", "Tagesdurchschnitt")}{" "}
                  <b>{lengthOf(sum / n)}</b>
                </span>
                <span>
                  {t("Best day", "Bester Tag")}{" "}
                  <b>{lengthOf(Math.max(...days.map((a) => a.value)))}</b>
                </span>
                <span>
                  {t("Current streak", "Serie")}{" "}
                  <b>
                    {streak}{" "}
                    {t(
                      streak === 1 ? "day" : "days",
                      streak === 1 ? "Tag" : "Tage",
                    )}
                  </b>
                </span>
              </div>
            </div>
            {sessions.length > 0 && (
              <section className="listen-card recent-sessions">
                <div className="listen-row">
                  <b>{t("Recent sessions", "Letzte Sitzungen")}</b>
                  {sessions.length > 5 && (
                    <button onClick={() => showAll(!all)}>
                      {all ? t("Show less", "Weniger") : tr("Show all")}
                    </button>
                  )}
                </div>
                {sessions.slice(0, all ? 10 : 5).map((s) => (
                  <div className="listen-row" key={s.id}>
                    <span>
                      {s.displayTitle ||
                        s.mediaMetadata?.title ||
                        stats.items?.[s.libraryItemId]?.mediaMetadata?.title ||
                        tr("Audiobook")}
                      <small>
                        {new Date(s.updatedAt).toLocaleString(loc, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </small>
                    </span>
                    <b>{clock(Number(s.timeListening))}</b>
                  </div>
                ))}
              </section>
            )}
          </div>
          <Activity stats={stats} loc={loc} />
          <h2>{t("Most listened · All time", "Meistgehört · Insgesamt")}</h2>
          {!top.length && (
            <p>{t("No listening sessions yet.", "Noch keine Hörsitzungen.")}</p>
          )}
          {top.map(([id, v], i) => {
            const b = d?.all.find((x) => x.key === id || x.id === id);
            return (
              <button
                key={id}
                className="listen-row rank"
                onClick={() => b && open(b)}
                aria-disabled={!b}
              >
                <small>{i + 1}</small>
                {b ? cover(b) : <Headphones />}
                <span>
                  {b?.title || v.mediaMetadata?.title || tr("Audiobook")}
                  <small>
                    {b?.author ||
                      v.mediaMetadata?.authorName ||
                      v.mediaMetadata?.author}
                  </small>
                </span>
                <b>{lengthOf(v.timeListening)}</b>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
