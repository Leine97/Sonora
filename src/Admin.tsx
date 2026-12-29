import { android } from "./android";
import { tr } from "./i18n";
import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ShieldCheck,
  ArrowUpRight,
  Users,
  LibraryBig,
  DatabaseBackup,
  Settings2,
  KeyRound,
  Clock3,
  ScrollText,
  Bell,
  Mail,
  Tags,
  Rss,
  Lock,
  RefreshCw,
} from "lucide-react";
import type { Connection } from "./library";
type Overview = {
  users: { id: string; username: string; type: string; active: boolean }[];
  online: number;
  sessions: number;
  backups: number;
};
const sections = [
  ["general", "General", Settings2],
  ["libraries", "Libraries", LibraryBig],
  ["users", "Users", Users],
  ["api-keys", "API keys", KeyRound],
  ["listening-sessions", "Listening sessions", Clock3],
  ["backups", "Backups", DatabaseBackup],
  ["logs", "Server logs", ScrollText],
  ["notifications", "Notifications", Bell],
  ["email", "Email", Mail],
  ["item-metadata-utils", "Metadata tools", Tags],
  ["rss-feeds", "RSS feeds", Rss],
  ["authentication", "Authentication", Lock],
] as const;
export function Admin({ c }: { c: Connection }) {
  const [info, set] = useState<Overview>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [notice, tell] = useState(""),
    [filter, search] = useState(""),
    [version, choose] = useState("auto");
  async function run(action: string, id = "") {
    wait(true);
    warn("");
    tell("");
    try {
      const result = await invoke<Overview>("manage", {
        action,
        id,
        legacy: version === "auto" ? null : version === "classic",
      });
      if (action === "overview") set(result);
      if (action === "backup")
        tell("Backup requested. Check Backups for the result.");
      if (action === "scan")
        tell("Scan requested. Refresh your library when the scan finishes.");
    } catch (e) {
      warn(String(e));
      if (String(e).includes("administrator access")) set(undefined);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    run("overview");
  }, []);
  return (
    <div className="management">
      <div className="eyebrow">
        <ShieldCheck /> {c.role === "root" ? "Root" : "Administrator"} ·{" "}
        {c.username}
      </div>
      <h1>{tr("Server management")}</h1>
      <div className="tools">
        <p>{c.server}</p>
        <div className="spacer" />
        <button
          className="secondary"
          disabled={busy}
          onClick={() => run("overview")}
        >
          <RefreshCw className={busy ? "spin" : ""} />
          {tr("Refresh")}
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          {tr(error)}
        </p>
      )}
      {notice && <p className="success">{tr(notice)}</p>}
      {info && (
        <div className="metrics">
          {[
            ["Users", info.users.length],
            ["Online", info.online],
            ["Open sessions", info.sessions],
            ["Backups", info.backups],
          ].map(([label, n]) => (
            <div key={label}>
              <span>{tr(String(label))}</span>
              <strong>{n ?? "—"}</strong>
            </div>
          ))}
        </div>
      )}
      <h2>
        {tr("Server console")}
        <select
          aria-label={tr("Web client version")}
          value={version}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="auto">{tr("Auto-detect")}</option>
          <option value="modern">{tr("Current · /settings")}</option>
          <option value="classic">{tr("Classic · /config")}</option>
        </select>
      </h2>
      <p>
        {tr(
          android
            ? "The console opens in your browser. You may need to sign in again."
            : "Open the full Audiobookshelf console in a private Sonora window. Your server controls which actions are available.",
        )}
      </p>
      <div className="tiles">
        {sections.map(([key, name, I]) => (
          <button key={key} disabled={busy} onClick={() => run("open", key)}>
            <I />
            {tr(name)}
            <ArrowUpRight />
          </button>
        ))}
      </div>
      <h2>{tr("Quick actions")}</h2>
      {c.libraries.map((l) => (
        <div className="operation" key={l.id}>
          <LibraryBig />
          <strong>{l.name}</strong>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => run("scan", l.id)}
          >
            {tr("Scan library")}
          </button>
        </div>
      ))}
      <div className="operation">
        <DatabaseBackup />
        <strong>{tr("Server backup")}</strong>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => run("backup")}
        >
          {tr("Create backup")}
        </button>
      </div>
      {info && (
        <>
          <h2>
            {tr("Accounts")}
            <input
              placeholder={tr("Find a user")}
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
          </h2>
          {info.users
            .filter((u) =>
              u.username.toLowerCase().includes(filter.toLowerCase()),
            )
            .map((u) => (
              <div className="operation" key={u.id}>
                <Users />
                <strong>{u.username}</strong>
                <span>
                  {u.type} · {u.active ? tr("Active") : tr("Disabled")}
                </span>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => run("open", "users")}
                >
                  {tr("Manage users")}
                </button>
              </div>
            ))}
        </>
      )}
    </div>
  );
}
