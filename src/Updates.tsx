import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { RefreshCw, X } from "lucide-react";
import { version } from "../package.json";
import { android } from "./android";
import { tr, useLanguage } from "./i18n";

function useUpdates() {
  const [automatic, setAutomatic] = useState(
    localStorage.getItem("checkUpdates") !== "off",
  );
  const [latest, setLatest] = useState("");
  const [status, setStatus] = useState("");
  const [visible, show] = useState(false);
  const busy = useRef(false);

  async function check(manual: boolean) {
    if (busy.current) return;
    busy.current = true;
    setStatus("Checking…");
    try {
      const result = await invoke<string | null>("check_update");
      setLatest(result || "");
      setStatus(result ? "" : "Sonora is up to date.");
      show(
        !!result && (manual || localStorage.getItem("checkUpdates") !== "off"),
      );
    } catch (e) {
      setStatus(
        e === "Unavailable"
          ? "No public release available."
          : "Could not check for updates.",
      );
    } finally {
      busy.current = false;
    }
  }

  useEffect(() => {
    if (isTauri() && localStorage.getItem("checkUpdates") !== "off")
      void check(false);
  }, []);

  function toggle(enabled: boolean) {
    localStorage.setItem("checkUpdates", enabled ? "on" : "off");
    setAutomatic(enabled);
  }
  async function download(portable = false) {
    try {
      await invoke("download_update", { version: latest, portable });
      show(false);
      setStatus("");
    } catch {
      setStatus("Could not open the browser.");
    }
  }
  return { automatic, toggle, check, status, latest, visible, show, download };
}

const Updates = createContext<ReturnType<typeof useUpdates> | null>(null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  useLanguage();
  const u = useUpdates();
  return (
    <Updates.Provider value={u}>
      {children}
      {u.visible && (
        <div className="update-prompt" role="status">
          <button
            className="dismiss"
            aria-label={tr("Dismiss")}
            onClick={() => u.show(false)}
          >
            <X />
          </button>
          <strong>Sonora v{u.latest}</strong>
          <p>
            {tr(
              u.status ||
                "An update is available. Open the download to install it.",
            )}
          </p>
          <div>
            <button className="primary" onClick={() => u.download()}>
              {tr("Download update")}
            </button>
            {!android && (
              <button onClick={() => u.download(true)}>{tr("Portable")}</button>
            )}
            <button onClick={() => u.show(false)}>{tr("Later")}</button>
          </div>
        </div>
      )}
    </Updates.Provider>
  );
}

export function UpdateSettings() {
  const u = useContext(Updates)!;
  return (
    <section className="updates">
      <h2>
        <RefreshCw />
        {tr("Updates")} <small>v{version}</small>
      </h2>
      <label className="check">
        <input
          type="checkbox"
          checked={u.automatic}
          onChange={(e) => u.toggle(e.target.checked)}
        />
        {tr("Check GitHub at startup")}
      </label>
      <div>
        <button
          className="secondary"
          disabled={u.status === "Checking…"}
          onClick={() => u.check(true)}
        >
          {tr("Check now")}
        </button>
        {u.latest && (
          <button onClick={() => u.show(true)}>
            v{u.latest} · {tr("Download update")}
          </button>
        )}
      </div>
      <p role="status">{tr(u.status)}</p>
    </section>
  );
}
