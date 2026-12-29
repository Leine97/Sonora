import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { RefreshCw, X } from "lucide-react";
import { version } from "../package.json";
import { player } from "./player";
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
  const [progress, setProgress] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const updating = progress !== null;

  async function check(manual: boolean) {
    if (busy.current) return;
    busy.current = true;
    setStatus("Checking…");
    try {
      const result = await invoke<string | null>("check_update");
      if (result !== latest) setReady(false);
      setLatest(result || "");
      setStatus(result ? "" : "Sonora is up to date.");
      show(
        !!result && (manual || localStorage.getItem("checkUpdates") !== "off"),
      );
    } catch (e) {
      setLatest("");
      show(false);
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
  async function download() {
    if (busy.current || !latest) return;
    busy.current = true;
    setProgress(0);
    setStatus("Downloading update…");
    let installing = false;
    try {
      const channel = new Channel<number>();
      channel.onmessage = (n) => {
        if (!installing) setProgress(n);
      };
      await invoke("download_update", { version: latest, progress: channel });
      installing = true;
      setReady(true);
      setProgress(100);
      setStatus(android ? "Opening Android installer…" : "Restarting Sonora…");
      if (player.book)
        await Promise.race([
          android ? player.sync() : player.stop(),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
      await invoke("install_update", { version: latest });
      show(false);
      setStatus("");
    } catch (e) {
      if (e === "Verification failed") {
        setReady(false);
        setStatus("Update verification failed. Nothing was installed.");
      } else if (String(e).includes("Install permission required"))
        setStatus("Allow installs from Sonora, then try again.");
      else if (e === "Restart failed")
        setStatus("Update installed. Please reopen Sonora.");
      else if (e === "Cannot replace" || e === "Update storage unavailable")
        setStatus("Check free space and folder permissions, then try again.");
      else
        setStatus(
          installing
            ? "Could not start the installer."
            : "Download failed. Please try again.",
        );
    } finally {
      installing = true;
      setProgress(null);
      busy.current = false;
    }
  }
  return {
    automatic,
    toggle,
    check,
    status,
    latest,
    visible,
    show,
    download,
    updating,
    progress,
    ready,
  };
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
            hidden={u.updating}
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
                (android
                  ? "Download in Sonora, then confirm installation in Android."
                  : "Sonora will save your place, update and restart."),
            )}
          </p>
          {u.progress !== null ? (
            <div className="update-progress">
              <progress value={u.progress} max={100} />
              <span>{u.progress}%</span>
            </div>
          ) : (
            <div>
              <button className="primary" onClick={() => u.download()}>
                {tr(
                  android
                    ? u.ready
                      ? "Install update"
                      : "Download update"
                    : "Update and restart",
                )}
              </button>
              <button onClick={() => u.show(false)}>{tr("Later")}</button>
            </div>
          )}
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
          disabled={u.updating || u.status === "Checking…"}
          onClick={() => u.check(true)}
        >
          {tr("Check now")}
        </button>
        {u.latest && (
          <button onClick={() => u.show(true)}>
            v{u.latest} · {tr(u.ready ? "Install update" : "Download update")}
          </button>
        )}
      </div>
      <p role="status">{tr(u.status)}</p>
    </section>
  );
}
