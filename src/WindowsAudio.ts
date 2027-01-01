import { invoke } from "@tauri-apps/api/core";
import { options } from "./listening";
import { outputLabel, watchOutput } from "./OutputSetting";

type Status = {
  state: "playing" | "waiting" | "device" | "error" | "ended";
  time: number;
};

// Match the transport used by Player. Position comes from rendered PCM, never
// from wall time or the decoder's read-ahead position.
export class WindowsAudio {
  private url = "";
  private duration = 0;
  private generation = 0;
  private serial = Promise.resolve();
  private timer = 0;
  private gain = 1;
  private rate = 1;
  private started = false;
  private fallback = false;
  currentTime = 0;
  paused = true;
  ended = false;
  readyState = 0;
  seeking = false;
  onpause = () => {};
  onplaying = () => {};
  onended = () => {};
  onerror = (_network = false) => {};
  ontimeupdate = () => {};

  constructor() {
    watchOutput(() => {
      this.fallback = false;
      this.settings();
    });
  }
  private command(
    action: string,
    args: object = {},
    done?: (s: Status) => void,
  ) {
    const generation = this.generation;
    this.serial = this.serial
      .then(async () => {
        if (generation !== this.generation && action !== "stop") return;
        const s = await invoke<Status>("windows_audio", {
          payload: { action, ...args },
        });
        if (generation === this.generation) done?.(s);
      })
      .catch(() => {
        if (generation === this.generation && action !== "stop")
          this.fail(false);
      });
  }
  private cancel() {
    clearTimeout(this.timer);
    this.generation++;
    this.readyState = 0;
    this.seeking = false;
    this.command("stop");
  }
  private fail(network: boolean) {
    this.cancel();
    this.paused = true;
    this.onpause();
    this.onerror(network);
  }
  private poll() {
    this.command("status", {}, (s) => {
      if (s.state === "device" && !this.fallback) {
        this.fallback = true;
        this.settings();
        return;
      }
      if (s.state === "error" || s.state === "device")
        return this.fail(this.started);
      if (
        s.state === "ended" &&
        this.duration > 0 &&
        s.time + 2 < this.duration
      )
        return this.fail(this.started);
      const gen = this.generation;
      if (s.state === "waiting") this.readyState = 1;
      else {
        this.currentTime = s.time;
        this.seeking = false;
        this.readyState = 4;
        if (!this.started) {
          this.started = true;
          this.onplaying();
        }
        if (s.state === "ended") {
          this.cancel();
          this.ended = this.paused = true;
          this.readyState = 4;
          this.ontimeupdate();
          if (this.generation === gen + 1) this.onended();
          return;
        }
        this.ontimeupdate();
      }
      if (gen === this.generation)
        this.timer = window.setTimeout(() => this.poll(), 120);
    });
  }
  private start() {
    this.cancel();
    this.paused = false;
    this.started = false;
    this.seeking = true;
    this.command(
      "open",
      {
        url: this.url,
        seconds: this.currentTime,
        speed: this.rate,
        volume: this.gain,
        output: this.fallback ? "" : outputLabel(),
        clarity: options.clarity,
        boost: options.boost,
      },
      () => this.poll(),
    );
  }
  track(
    url: string,
    seconds: number,
    duration: number,
    speed: number,
    play: boolean,
  ) {
    this.url = url;
    this.currentTime = seconds;
    this.duration = duration;
    this.rate = speed;
    this.ended = false;
    this.fallback = false;
    if (play) this.start();
    else {
      this.pause();
      this.readyState = 1;
    }
  }
  settings() {
    if (!this.paused) this.start();
  }
  async play() {
    if (!this.url || !this.paused) return;
    if (this.ended) this.currentTime = 0;
    this.ended = false;
    this.start();
  }
  pause() {
    if (this.paused) return;
    this.cancel();
    this.paused = true;
    this.onpause();
  }
  get volume() {
    return this.gain;
  }
  set volume(n: number) {
    if (n === this.gain) return;
    this.gain = n;
    if (!this.paused) this.command("volume", { volume: n });
  }
  get playbackRate() {
    return this.rate;
  }
  set playbackRate(n: number) {
    if (n === this.rate) return;
    this.rate = n;
    this.settings();
  }
  canPlayType(_type: string) {
    return "probably";
  }
  getAttribute(_name: string) {
    return this.url;
  }
  removeAttribute(_name: string) {
    this.pause();
    this.url = "";
  }
  load() {
    this.readyState = 0;
    this.ended = false;
    this.currentTime = 0;
  }
}
