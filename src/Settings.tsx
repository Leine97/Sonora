import { ListeningSettings, DownloadSettings } from "./ListeningViews";
import { OutputSetting } from "./OutputSetting";
import { UpdateSettings } from "./Updates";
import { compact } from "./android";
import { tr, useLanguage, setLanguage } from "./i18n";
import {
  AudioLines,
  ArrowDownToLine,
  Keyboard,
  Globe,
  ChevronDown,
  Info,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { AutoDownload, StorageSettings } from "./DownloadView";
import { downloads } from "./downloads";
import { player as p } from "./player";
import type { Connection } from "./library";

export function SpeedControl() {
  return (
    <>
      <p>
        {tr("Playback speed")} · {p.speed}×
      </p>
      <input
        aria-label={tr("Playback speed")}
        type="range"
        min=".5"
        max="3"
        step=".05"
        value={p.speed}
        onChange={(e) => p.set("speed", +e.target.value)}
      />
      <div className="chips speed-options">
        {[0.75, 1, 1.25, 1.5, 1.75, 2].map((n) => (
          <button
            key={n}
            aria-pressed={p.speed === n}
            onClick={() => p.set("speed", n)}
          >
            {n}×
          </button>
        ))}
      </div>
    </>
  );
}
export function Settings({
  c,
  username,
  admin,
  navigate,
  logout,
}: {
  c: Connection;
  username: string;
  admin: boolean;
  navigate: (name: string) => void;
  logout: () => void;
}) {
  const language = useLanguage();
  const mobile = compact();
  const actions = (
    <>
      <button className="secondary" onClick={() => navigate("About")}>
        <Info />
        {tr("About Sonora")}
      </button>
      {admin && (
        <button
          className="secondary manage"
          onClick={() => navigate("Server management")}
        >
          <ShieldCheck />
          {tr("Server management")}
        </button>
      )}
      <button className="secondary" onClick={logout}>
        <LogOut />
        {c.media ? tr("Sign out") : tr("Exit preview")}
      </button>
    </>
  );
  return (
    <div className="preferences">
      <h1>{tr("Settings")}</h1>
      <section className="account-strip">
        <span className="avatar">{username.slice(0, 1).toUpperCase()}</span>
        <div>
          <strong>{username}</strong>
          <p>{c.media ? c.server : tr(c.server)}</p>
        </div>
        <div className="account-actions">
          <label className="language" title={tr("Language")}>
            <Globe aria-hidden="true" />
            {mobile && <span>{tr("Language")}</span>}
            <select
              className="secondary"
              aria-label={tr("Language")}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="en" lang="en">
                English
              </option>
              <option value="de" lang="de">
                Deutsch
              </option>
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {!mobile && actions}
        </div>
      </section>
      <div className="pref-grid">
        <div>
          <section>
            <h2>
              <AudioLines />
              {tr("Playback")}
            </h2>
            <OutputSetting />
            <SpeedControl />
            <div className="skips">
              {(["back", "forward"] as const).map((k) => (
                <label key={k}>
                  {tr(k === "back" ? "Skip back" : "Skip forward")}
                  <select
                    value={p[k]}
                    onChange={(e) => p.set(k, +e.target.value)}
                  >
                    {[5, 10, 15, 20, 30, 45, 60].map((n) => (
                      <option value={n} key={n}>
                        {n} {tr("seconds")}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <ListeningSettings />
          </section>
          {!mobile && (
            <section>
              <h2>
                <Keyboard />
                {tr("Keyboard shortcuts")}
              </h2>
              {[
                ["Play or pause", "Space"],
                ["Skip back or forward", "←", "→"],
                ["Search library", "Ctrl", "K"],
                ["Close or go back", "Esc"],
              ].map(([label, ...keys]) => (
                <div className="shortcut" key={tr(label)}>
                  <span>{tr(label)}</span>
                  {keys.map((key) => (
                    <kbd key={key}>{tr(key)}</kbd>
                  ))}
                </div>
              ))}
            </section>
          )}
          {!mobile && <UpdateSettings />}
        </div>
        {c.media && (
          <section>
            <h2>
              <ArrowDownToLine />
              {tr("Downloads")}
              <button onClick={() => navigate("Downloads")}>
                {tr("View downloads")}
              </button>
            </h2>
            {downloads.enabled ? (
              <>
                <AutoDownload />
                <DownloadSettings />
              </>
            ) : (
              <p>
                {c.offline
                  ? tr("Reconnect to download more titles.")
                  : tr(
                      "This account does not have permission to download audio.",
                    )}
              </p>
            )}
            {(downloads.enabled || downloads.saved.size > 0) && (
              <StorageSettings />
            )}
          </section>
        )}
        {mobile && (
          <>
            <UpdateSettings />
            <section className="account-links">{actions}</section>
          </>
        )}
      </div>
    </div>
  );
}
