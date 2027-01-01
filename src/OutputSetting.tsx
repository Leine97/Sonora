import { useEffect, useState } from "react";
import { android } from "./android";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { tr } from "./i18n";

type Output = { id: string; label: string };
const key = "mediaOutput";
const system = { id: "", label: "" };
type Sink = { sinkId?: string; setSinkId?: (id: string) => Promise<void> };
const players = new Set<Sink>();
const devices = navigator.mediaDevices;
function saved(): Output {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (typeof value?.id === "string" && typeof value.label === "string")
      return value;
  } catch {}
  return system;
}
let selected = saved();
let current = selected;
let outputs: Output[] = [];
let hidden = false;
let generation = 0;
const changes = new EventTarget();
const native = isTauri() && !android;
const routes = new EventTarget();
export const outputLabel = () => current.label;
export function watchOutput(fn: () => void) {
  routes.addEventListener("route", fn);
}

async function route(el: Sink) {
  const id = current.id;
  if (!el.setSinkId) return;
  try {
    if (el.sinkId !== id) await el.setSinkId(id);
  } catch {
    if (id && current.id === id && players.has(el)) {
      current = system;
      await el.setSinkId("").catch(() => {});
      changes.dispatchEvent(new Event("change"));
    }
  }
  if (players.has(el) && current.id !== id && el.sinkId !== current.id)
    await route(el);
}

export function connectOutput(el: Sink) {
  players.add(el);
  return {
    ready: current.id ? route(el) : Promise.resolve(),
    release: () => {
      players.delete(el);
    },
  };
}

async function refresh() {
  const serial = ++generation;
  try {
    if (native) {
      const names = await invoke<string[]>("windows_audio", {
        payload: { action: "outputs" },
      });
      if (serial !== generation) return;
      outputs = [...new Set(names)].map((label) => ({ id: label, label }));
      const migrated = outputs.find((d) => d.label === selected.label);
      if (migrated && migrated.id !== selected.id) {
        selected = migrated;
        localStorage.setItem(key, JSON.stringify(selected));
      }
      hidden = false;
    } else {
      const list = (await devices.enumerateDevices()).filter(
        (d) =>
          d.kind === "audiooutput" &&
          d.deviceId !== "default" &&
          d.deviceId !== "communications",
      );
      if (serial !== generation) return;
      outputs = list
        .filter((d) => d.deviceId && d.label)
        .map((d) => ({ id: d.deviceId, label: d.label }));
      hidden = !outputs.length || list.some((d) => !d.label);
    }
  } catch {
    if (serial !== generation) return;
    hidden = !native;
  }
  const next =
    outputs.find((d) => d.id === selected.id) ??
    (hidden && selected.id && !outputs.length ? selected : system);
  if (current.id !== next.id) {
    current = next;
    routes.dispatchEvent(new Event("route"));
    await Promise.all([...players].map(route));
  } else current = next;
  changes.dispatchEvent(new Event("change"));
}
if (native || (!android && typeof devices?.enumerateDevices === "function")) {
  devices?.addEventListener?.("devicechange", refresh);
  if (selected.id) void refresh();
}

export function OutputSetting() {
  const [, render] = useState(0);
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (android || (!native && !devices)) return;
    const update = () => render((n) => n + 1);
    changes.addEventListener("change", update);
    void refresh();
    return () => changes.removeEventListener("change", update);
  }, []);
  if (
    android ||
    (!native &&
      (!devices?.enumerateDevices || !HTMLMediaElement.prototype.setSinkId))
  )
    return null;
  function choose(device: Output) {
    selected = device;
    localStorage.setItem(key, JSON.stringify(device));
    fail(false);
    void refresh();
  }
  async function discover() {
    fail(false);
    try {
      // Only after an explicit click. WebView2 can withhold output names
      // until capture permission is granted. Never keep a capture stream.
      const stream = await devices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      await refresh();
      fail(!outputs.length);
    } catch {
      fail(true);
    }
  }
  return (
    <div className="outputSetting">
      <label>
        {tr("Audio output")}
        <select
          value={selected.id}
          onChange={(e) =>
            choose(outputs.find((d) => d.id === e.target.value) ?? system)
          }
        >
          <option value="">{tr("Windows default")}</option>
          {selected.id && !outputs.some((d) => d.id === selected.id) && (
            <option value={selected.id}>{selected.label}</option>
          )}
          {outputs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </label>
      {selected.id && !current.id && (
        <p role="status">{tr("Device unavailable. Using Windows default.")}</p>
      )}
      {hidden && (
        <>
          <p>
            {tr(
              "To list speakers, WebView2 may need microphone access. The app closes the microphone immediately.",
            )}
          </p>
          <button type="button" className="secondary" onClick={discover}>
            {tr("Allow microphone access to list devices")}
          </button>
        </>
      )}
      {failed && <p role="status">{tr("Could not list audio devices.")}</p>}
    </div>
  );
}
