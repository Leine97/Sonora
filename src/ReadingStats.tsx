import { useEffect, useState } from "react";
import { api } from "./library";
import { t, dayKey, days } from "./bookStore";
import { ChevronLeft, ChevronRight } from "lucide-react";
export function ReadingStats({
  id,
  total,
  online,
}: {
  id: string;
  total: number;
  online: boolean;
}) {
  const now = new Date(),
    today = dayKey(now),
    log = days(id);
  const [month, move] = useState(0),
    [goal, set] = useState(Number(localStorage.getItem("goal:" + id)) || 20),
    [audio, setAudio] = useState<number>();
  useEffect(() => {
    if (online)
      api("me/listening-stats")
        .then((x) => setAudio(x?.totalTime))
        .catch(() => {});
  }, [online, id]);
  const date = new Date(now.getFullYear(), now.getMonth() + month, 1),
    start = (date.getDay() + 6) % 7;
  const locale = t("en-GB", "de-DE"),
    minutes = (v: number) => Math.floor(v / 60) + " min";
  const cursor = new Date();
  if (!log[today]) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (log[dayKey(cursor)]) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  const entries = Array.from(
    { length: new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() },
    (_, i) => dayKey(new Date(date.getFullYear(), date.getMonth(), 1 + i)),
  );
  return (
    <section className="readingCalendar">
      <div>
        <button
          aria-label={t("Previous month", "Vormonat")}
          onClick={() => move(month - 1)}
        >
          <ChevronLeft />
        </button>
        <b>
          {date.toLocaleDateString(locale, { month: "long", year: "numeric" })}
        </b>
        <button
          aria-label={t("Next month", "Folgemonat")}
          disabled={!month}
          onClick={() => move(month + 1)}
        >
          <ChevronRight />
        </button>
      </div>
      <section>
        {t("M T W T F S S", "M D M D F S S")
          .split(" ")
          .map((x, i) => (
            <small key={i}>{x}</small>
          ))}
        {entries.map((d, i) => (
          <span
            key={d}
            title={minutes(log[d] || 0)}
            style={{
              gridColumn: i ? undefined : start + 1,
              background: log[d]
                ? "rgba(181,245,99," +
                  Math.min(1, 0.22 + (0.78 * log[d]) / (goal * 60)) +
                  ")"
                : undefined,
              color: log[d] >= goal * 30 ? "#141713" : undefined,
              outline: d === today ? "1px solid var(--green)" : undefined,
            }}
          >
            {i + 1}
          </span>
        ))}
      </section>
      <div>
        {minutes(entries.reduce((n, x) => n + (log[x] || 0), 0))} · {streak}{" "}
        {streak === 1
          ? t("day in a row", "Tag in Folge")
          : t("days in a row", "Tage in Folge")}
      </div>
      <div>
        {t("Today", "Heute")} · {minutes(log[today] || 0)}
        <label>
          {t("Daily goal", "Tagesziel")}
          <select
            value={goal}
            onChange={(e) => {
              set(+e.target.value);
              localStorage.setItem("goal:" + id, e.target.value);
            }}
          >
            {[5, 10, 15, 20, 30, 45, 60, 90, 120].map((v) => (
              <option key={v} value={v}>
                {v} min
              </option>
            ))}
          </select>
        </label>
      </div>
      <progress
        aria-label={t("Daily goal", "Tagesziel")}
        max={goal * 60}
        value={log[today] || 0}
      />
      {Number.isFinite(audio) && (
        <small>
          {t("Server listening", "Hören (Server)")} · {minutes(audio!)}
          <br />
          {t(
            "With reading on this device",
            "Mit Lesezeit auf diesem Gerät",
          )} · {minutes(total + audio!)}
        </small>
      )}
    </section>
  );
}
