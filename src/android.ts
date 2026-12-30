import { invoke, isTauri } from "@tauri-apps/api/core";
import { options } from "./listening";
import type { Book } from "./library";

export const android = isTauri() && /Android/i.test(navigator.userAgent);
export const compact = () =>
  android ||
  (!isTauri() && matchMedia("(max-width: 899px), (pointer: coarse)").matches);
if (android) document.documentElement.classList.add("android");

// The shared player owns chapters, sessions and queue order. Android owns the
// decoder, audio focus and media controls. Ignore callbacks from older tracks.
export class AndroidAudio {
  private generation = 0;
  private sent = Promise.resolve();
  private source = "";
  private title = "";
  private author = "";
  private cover?: string;
  private deadline = 0;
  private boundary = 0;
  currentTime = 0;
  playbackRate = 1;
  volume = 1;
  paused = true;
  ended = false;
  readyState = 0;
  seeking = false;
  onpause = () => {};
  onplaying = () => {};
  onended = () => {};
  onerror = (_network = false) => {};
  ontimeupdate = () => {};
  onSleep = () => {};
  onExtend = () => {};
  onResume = () => {};
  onSkip = (_delta: number) => {};
  onNativeSeek = () => {};
  back = 15;
  forward = 30;
  onfailure = () => {};
  constructor() {
    window.addEventListener("sonora-audio", (event) => {
      const d = (event as CustomEvent).detail;
      if (d.generation !== this.generation || !this.source) return;
      this.currentTime = d.time;
      if (d.event === "error") {
        this.paused = true;
        this.onerror(d.network === true);
        return;
      }
      this.readyState = 4;
      if (d.event === "extend") this.onExtend();
      if (d.event === "playing") {
        if (this.paused) this.onResume();
        this.paused = this.ended = false;
        this.onplaying();
      }
      if (d.event === "pause") {
        this.paused = true;
        this.onpause();
      }
      if (d.event === "time") this.ontimeupdate();
      if (d.event === "skip") this.onSkip(d.delta);
      if (d.event === "seek") this.onNativeSeek();
      if (d.event === "sleep") this.onSleep();
      if (d.event === "ended") {
        this.ended = this.paused = true;
        this.onended();
      }
    });
  }
  private send(action: string, params: object = {}) {
    const generation = this.generation;
    const payload = { action, generation, ...params };
    this.sent = this.sent
      .then(() => invoke<void>("phone_audio", { payload }))
      .catch(() => {
        if (this.generation === generation && this.source) {
          this.paused = true;
          this.onfailure();
        }
      });
    return this.sent;
  }
  track(
    book: Book,
    url: string,
    time: number,
    play: boolean,
    speed: number,
    volume: number,
  ) {
    this.generation++;
    this.source = url;
    this.currentTime = time;
    this.title = book.title;
    this.author = book.author;
    this.cover = book.cover;
    this.deadline = this.boundary = 0;
    this.ended = false;
    this.paused = !play;
    this.readyState = 0;
    this.playbackRate = speed;
    this.volume = volume;
    void this.send("load", this.snapshot(play));
  }
  // The WebView can outlive MediaSessionService. A resume must be sufficient
  // to reconstruct the current track without a second trip through the queue.
  private snapshot(play: boolean) {
    return {
      ...this.preferences(),
      url: this.source,
      title: this.title,
      author: this.author,
      cover: this.cover,
      time: this.currentTime,
      play,
      speed: this.playbackRate,
      volume: this.volume,
      back: this.back,
      forward: this.forward,
      deadline: this.deadline,
      boundary: this.boundary,
    };
  }
  setTimer(deadline: number, boundary: number) {
    boundary = Math.round(boundary * 1000);
    if (
      !this.source ||
      (this.deadline === deadline && this.boundary === boundary)
    )
      return;
    this.deadline = deadline;
    this.boundary = boundary;
    void this.send("timer", { deadline, boundary });
  }
  seek(time: number) {
    this.currentTime = time;
    void this.send("seek", { time });
  }
  private preferences() {
    return {
      boost: options.boost,
      clarity: options.clarity,
      shake: options.shake,
      fade: options.fade,
      minutes: options.timer,
    };
  }
  settings() {
    if (this.source)
      void this.send("settings", {
        ...this.preferences(),
        speed: this.playbackRate,
        volume: this.volume,
        back: this.back,
        forward: this.forward,
      });
  }
  play() {
    this.paused = false;
    return this.send("play", this.snapshot(true));
  }
  pause() {
    if (!this.paused) {
      this.paused = true;
      void this.send("pause");
    }
  }
  getAttribute(_name: string) {
    return this.source;
  }
  removeAttribute(_name: string) {
    if (this.source) void this.send("stop");
    this.source = this.title = this.author = "";
    this.cover = undefined;
    this.readyState = 0;
    this.ended = false;
    this.paused = true;
  }
  load() {}
  canPlayType(mime: string) {
    return mime.startsWith("audio/") ? "probably" : "";
  }
}
