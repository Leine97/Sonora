import { tr, german } from "./i18n";
import { invoke } from "@tauri-apps/api/core";
import React, { useEffect, useState } from "react";
import {
  FolderOpen,
  ArrowDownToLine,
  Play,
  Trash2,
  Check,
  HardDrive,
  CloudOff,
} from "lucide-react";
import { bytes, downloads as d, selectTracks, type Mode } from "./downloads";
import { player as p } from "./player";
import { clock, type Book, type Progress } from "./library";

export function AutoDownload() {
  return (
    <>
      <label>
        {tr("Automatic downloads")}
        <select
          value={d.mode}
          onChange={(e) => {
            d.configure(e.target.value as Mode, d.queueNext);
            p.prefetch();
          }}
        >
          <option value="off">{tr("Off")}</option>
          <option value="next">{tr("Current and next file")}</option>
          <option value="five">{tr("Stay five chapters ahead")}</option>
          <option value="full">{tr("Entire title on play")}</option>
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={d.queueNext}
          onChange={(e) => {
            d.configure(d.mode, e.target.checked);
            p.prefetch();
          }}
        />
        {tr("Preload the next queued title")}
      </label>
      <p>
        {tr(
          "Queue preload saves the opening or resume section and five chapters ahead. Files stay on this device until you remove them. A single-file book downloads in full.",
        )}
      </p>
    </>
  );
}
export function DownloadActions({
  book,
  time,
  progress,
}: {
  book: Book;
  time: number;
  progress?: Progress;
}) {
  const count = selectTracks(book, time, "five").length;
  const state = d.status(book);
  const busy = d.jobs.some((j) => j.book.key === book.key);
  if (!book.tracks.length || !d.enabled) return null;
  return (
    <div className="downloadOptions">
      {state === "Downloaded" ? (
        <span className="success">
          <Check />
          {tr("Downloaded")}
        </span>
      ) : (
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => d.enqueue(book, time, "full", false, progress)}
          >
            <ArrowDownToLine />
            {busy
              ? tr("Downloading…")
              : tr(
                  book.episode ? "Download full episode" : "Download full book",
                )}
          </button>
          {!book.episode && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => d.enqueue(book, time, "five", false, progress)}
            >
              {tr("Next 5 chapters")}
            </button>
          )}
          <p>
            {book.tracks.length === 1
              ? tr("One audio file covers the whole title.")
              : german()
                ? "Aktueller Abschnitt und bis zu fünf weitere Kapitel in " +
                  count +
                  " von " +
                  book.tracks.length +
                  " Dateien."
                : "Includes the current section and up to five more chapters across " +
                  count +
                  " of " +
                  book.tracks.length +
                  " files."}
          </p>
        </>
      )}
    </div>
  );
}
export function DownloadView({ open }: { open: (book: Book) => void }) {
  const [remove, ask] = useState("");
  const job = d.jobs[0];
  return (
    <div className="management">
      <div className="eyebrow">
        {d.c?.offline ? (
          <>
            <CloudOff />
            Offline
          </>
        ) : (
          <>
            <HardDrive />
            {tr("On this device")}
          </>
        )}
      </div>
      <h1>
        {tr("Downloads")} <sub>{bytes(d.used)}</sub>
      </h1>
      {d.error && <p className="warning">{tr(d.error)}</p>}
      {d.waiting && <p>{tr(d.waiting)}</p>}
      {job && (
        <section className="transfer">
          <div className="operation">
            <ArrowDownToLine />
            <strong>{job.book.title}</strong>
            <button className="secondary" onClick={() => d.cancel()}>
              {tr("Cancel all")}
            </button>
          </div>
          <button className="secondary" onClick={() => d.pause(!d.paused)}>
            {tr(d.paused ? "Resume downloads" : "Pause after current file")}
          </button>
          <progress
            max={d.current.total || 1}
            value={d.current.total ? d.current.received : undefined}
          />
          <p>
            {bytes(d.current.received)}{" "}
            {d.current.total ? tr("of") + " " + bytes(d.current.total) : ""} ·{" "}
            {d.jobs.length} {tr("files left")}
          </p>
        </section>
      )}
      {!d.saved.size && (
        <p>
          {tr(
            "Open a title to save it here. Enable automatic downloads in Settings to keep upcoming chapters ready.",
          )}
        </p>
      )}
      {[...d.saved.values()].map(({ book, sizes, progress }) => {
        const time =
          progress && !progress.isFinished ? progress.currentTime : 0;
        const first = sizes.findIndex(Boolean);
        const start = d.available(book, time)
          ? time
          : book.tracks[first]?.startOffset || 0;
        const active = d.jobs.some((j) => j.book.key === book.key);
        return (
          <section className="saved" key={book.key}>
            <div className="operation">
              {book.cover && (
                <img
                  className="saved-cover"
                  key={book.cover}
                  src={book.cover}
                  alt=""
                  loading="lazy"
                  onError={(e) => {
                    e.currentTarget.hidden = true;
                  }}
                />
              )}
              <button
                className="round"
                disabled={first < 0}
                aria-label={tr("Play saved") + " " + book.title}
                onClick={() => p.start(book, d.c?.offline ? start : undefined)}
              >
                <Play />
              </button>
              <strong>
                <button onClick={() => open(book)}>{book.title}</button>
                <p>
                  {book.author} · {tr(d.status(book) || "Waiting")} ·{" "}
                  {bytes(sizes.reduce((a, b) => a + b, 0))}
                </p>
                <button className="pin-download" onClick={() => d.pin(book)}>
                  {tr(
                    d.saved.get(book.key)?.pinned
                      ? "Unpin download"
                      : "Pin download",
                  )}
                </button>
              </strong>
              {remove !== book.key &&
                d.enabled &&
                !active &&
                sizes.some((n) => !n) && (
                  <button
                    className="secondary"
                    onClick={() => d.enqueue(book, 0, "full")}
                  >
                    {tr("Finish download")}
                  </button>
                )}
              {remove === book.key ? (
                <>
                  <button className="secondary" onClick={() => ask("")}>
                    {tr("Keep")}
                  </button>
                  <button
                    className="secondary remove-files"
                    onClick={async () => {
                      ask("");
                      if (p.book?.key === book.key) await p.stop();
                      d.remove(book).catch((e) => p.warn(String(e)));
                    }}
                  >
                    {p.book?.key === book.key
                      ? tr("Stop and remove")
                      : tr("Remove files")}
                  </button>
                </>
              ) : (
                <button
                  className="icon"
                  aria-label={tr("Remove") + " " + book.title}
                  disabled={active}
                  title={
                    p.book?.key === book.key
                      ? tr("Stop playback and remove from this device")
                      : tr("Remove from this device")
                  }
                  onClick={() => ask(book.key)}
                >
                  <Trash2 />
                </button>
              )}
            </div>
            {first >= 0 && sizes.some((n) => !n) && (
              <div className="chips">
                {sizes.map((size, i) =>
                  size ? (
                    <button
                      key={i}
                      onClick={() => p.start(book, book.tracks[i].startOffset)}
                    >
                      {clock(book.tracks[i].startOffset)}
                    </button>
                  ) : null,
                )}
              </div>
            )}
          </section>
        );
      })}
      {d.enabled && (
        <>
          <h2>{tr("Listening ahead")}</h2>
          <AutoDownload />
        </>
      )}
    </div>
  );
}

type StorageInfo = {
  path: string;
  custom: boolean;
  free: number | null;
  leftovers?: number;
};
export function StorageSettings() {
  const [info, set] = useState<StorageInfo>(),
    [proposal, offer] = useState<StorageInfo>(),
    [busy, wait] = useState(false),
    [message, tell] = useState("");
  const active = d.jobs.length > 0;
  useEffect(() => {
    invoke<StorageInfo>("storage", { action: "status" })
      .then(set)
      .catch((e) => tell(String(e)));
  }, [active]);
  async function choose(action: string) {
    wait(true);
    tell("");
    try {
      if (action === "apply" && p.book) await p.stop();
      const result = await invoke<StorageInfo | null>("storage", { action });
      if (action === "apply" && result) {
        set(result);
        offer(undefined);
        tell(
          result.leftovers
            ? tr(
                "Folder changed. Some old files were still in use and could not be removed.",
              )
            : tr("Download folder updated."),
        );
      } else if (result) offer(result);
    } catch (e) {
      tell(String(e));
      offer(undefined);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="storage">
      <h3>{tr("Download folder")}</h3>
      <div className="folder">
        <FolderOpen />
        <span>{(proposal || info)?.path || tr("Checking folder…")}</span>
      </div>
      {(proposal || info)?.free != null && (
        <p>
          {bytes((proposal || info)!.free!)} {tr("free ·")} {bytes(d.used)}{" "}
          {tr("saved")}
        </p>
      )}
      {active ? (
        <p>{tr("Finish or cancel your downloads before switching folders.")}</p>
      ) : proposal ? (
        <>
          <p>
            {tr(
              "Move saved audio to this folder? Playback will stop. Keep Sonora open while the files move.",
            )}
          </p>
          <div className="chips">
            <button disabled={busy} onClick={() => choose("apply")}>
              {busy ? tr("Moving…") : tr("Use this folder")}
            </button>
            <button disabled={busy} onClick={() => offer(undefined)}>
              {tr("Cancel")}
            </button>
          </div>
        </>
      ) : (
        <div className="chips">
          <button disabled={busy} onClick={() => choose("choose")}>
            {tr("Change folder")}
          </button>
          {info?.custom && (
            <button disabled={busy} onClick={() => choose("default")}>
              {tr("Restore default")}
            </button>
          )}
        </div>
      )}
      {message && <p role="status">{tr(message)}</p>}
    </div>
  );
}
