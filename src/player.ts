import { options, read, rewind, atNight, type Point } from "./listening";
import { connectOutput } from "./OutputSetting";
import { android, AndroidAudio } from "./android";
import { isTauri } from "@tauri-apps/api/core";
import { WindowsAudio } from "./WindowsAudio";
import { downloads as cache } from "./downloads";
import type Hls from "hls.js";
import {
  api,
  deviceInfo,
  ensureDetails,
  type Book,
  type Chapter,
  type Progress,
} from "./library";
type Track = {
  contentUrl: string;
  startOffset: number;
  duration: number;
  title?: string;
};
type Session = {
  local?: {
    id: string;
    startedAt: number;
    startTime: number;
    timeListening: number;
  };
  id: string;
  currentTime: number;
  duration: number;
  audioTracks: Track[];
  chapters: Chapter[];
};
const audio = android
  ? new AndroidAudio()
  : isTauri()
    ? new WindowsAudio()
    : new Audio();
if (audio instanceof HTMLMediaElement) {
  audio.crossOrigin = "anonymous";
  connectOutput(audio);
}
let effects:
  { ctx: AudioContext; gain: GainNode; filter: BiquadFilterNode } | undefined;
function enhance(el: HTMLMediaElement) {
  if (!effects && (options.boost || options.clarity)) {
    const ctx = new AudioContext(),
      gain = ctx.createGain(),
      filter = ctx.createBiquadFilter();
    filter.type = "peaking";
    filter.frequency.value = 2500;
    filter.Q.value = 0.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 2;
    limiter.ratio.value = 15;
    ctx
      .createMediaElementSource(el)
      .connect(filter)
      .connect(gain)
      .connect(limiter)
      .connect(ctx.destination);
    effects = { ctx, gain, filter };
    connectOutput(
      ctx as AudioContext & { setSinkId?: (s: string) => Promise<void> },
    );
  }
  if (effects) {
    effects.gain.gain.value = 10 ** (options.boost / 20);
    effects.filter.gain.value = options.clarity ? 4 : 0;
    void effects.ctx.resume();
  }
}
export const prefs = (key: string, fallback: number) =>
  Number(localStorage.getItem(key) ?? fallback);
class Player {
  book?: Book;
  session?: Session;
  queue: Book[] = [];
  chapters: Chapter[] = [];
  media = "";
  time = 0;
  duration = 0;
  playing = false;
  busy = false;
  speed = prefs("speed", 1);
  volume = prefs("volume", 0.85);
  back = prefs("back", 15);
  forward = prefs("forward", 30);
  sleep = 0;
  chapterEnd = 0;
  update = () => {};
  warn = (_message: string) => {};
  progress = (_book: Book, _p: Progress) => {};
  resume = (_book: Book) => 0;
  scope = "preview";
  nextVolume = (_b: Book): Book | undefined => undefined;
  queueKey = "";
  offlineKeys?: Set<string>;
  saveQueue() {
    if (!this.queueKey) return;
    const ids = this.queue.map((x) => x.key);
    // Keep unavailable volumes in their original slots when editing offline.
    if (this.offlineKeys) {
      read<string[]>(this.queueKey, []).forEach((id, i) => {
        if (!this.offlineKeys!.has(id)) ids.splice(i, 0, id);
      });
    }
    localStorage.setItem(this.queueKey, JSON.stringify(ids));
  }
  get pointsKey() {
    return "points:" + this.scope + ":" + this.book?.key;
  }
  get points() {
    return read<Point[]>(this.pointsKey, []);
  }
  private lastSeek = 0;
  checkpoint(reason: string, time = this.time) {
    if (!this.book || !this.session || time < 0) return;
    const now = Date.now();
    if (reason === "Seek") {
      const fast = now - this.lastSeek < 1200;
      this.lastSeek = now;
      if (fast) return;
    }
    const list = this.points;
    if (list[0]?.reason === reason && Math.abs(list[0].time - time) < 1) return;
    list.unshift({
      time,
      reason,
      at: now,
      chapter: this.chapters[this.chapter]?.title || "",
    });
    localStorage.setItem(this.pointsKey, JSON.stringify(list.slice(0, 60)));
  }
  private slept = 0;
  private armNight() {
    if (!this.sleep && !this.chapterEnd && atNight(new Date().getHours()))
      this.timer(options.timer);
  }
  timer(minutes: number, chapters = 0) {
    if (minutes || chapters) this.checkpoint("Timer started");
    this.chapterEnd = chapters
      ? this.chapters[this.chapter + chapters - 1]?.end || this.duration
      : 0;
    this.sleep = minutes ? Date.now() + Math.round(minutes * 60000) : 0;
    this.slept = 0;
    this.fade();
    this.updateTimer();
    this.update();
  }
  private expire() {
    this.checkpoint("Timer ended");
    this.sleep = this.chapterEnd = 0;
    this.slept = Date.now();
    audio.pause();
    this.fade();
    this.update();
  }
  private fade() {
    if (android) return;
    const remaining = this.sleep
      ? (this.sleep - Date.now()) / 1000
      : this.chapterEnd
        ? (this.chapterEnd - this.time) / this.speed
        : Infinity;
    audio.volume =
      this.volume *
      (options.fade ? Math.min(1, Math.max(0, remaining / options.fade)) : 1);
  }
  configure() {
    localStorage.setItem("listening", JSON.stringify(options));
    if (audio instanceof AndroidAudio || audio instanceof WindowsAudio)
      audio.settings();
    else enhance(audio);
    this.fade();
    this.update();
  }
  private ahead = "";
  prefetch() {
    const b = this.book;
    if (!b || !cache.enabled || b.sample) return;
    if (cache.mode !== "off")
      void ensureDetails(b)
        .then(() => {
          if (this.book === b && cache.enabled)
            cache.enqueue(b, this.time, cache.mode, true, {
              currentTime: this.time,
              duration: this.duration,
              isFinished: false,
              lastUpdate: Date.now(),
            });
        })
        .catch(() => this.warn("Could not preload this title."));
    const next =
      this.queue[0] ?? (options.autoNext ? this.nextVolume(b) : undefined);
    if (next && cache.queueNext)
      void ensureDetails(next)
        .then(() => {
          if (
            cache.enabled &&
            cache.queueNext &&
            (this.queue[0] ??
              (options.autoNext ? this.nextVolume(b) : undefined)) === next
          )
            cache.enqueue(next, this.resume(next), "five", true);
        })
        .catch(() => this.warn("Could not preload the next title."));
  }
  private sampleUrl = "";
  private stopAtBoundary = false;
  private hls?: Hls;
  private track = -1;
  private listened = 0;
  private lastTick = 0;
  private dirty = false;
  private pending = Promise.resolve();
  private generation = 0;
  private transcoding = false;
  private pausedAt = 0;
  private interrupted = false;
  get chapter() {
    return this.chapters.findLastIndex((c) => c.start <= this.time + 0.01);
  }
  constructor() {
    audio.volume = this.volume;
    if (audio instanceof AndroidAudio) {
      audio.back = this.back;
      audio.forward = this.forward;
      audio.onSkip = (delta) => {
        const track = this.session?.audioTracks[this.track];
        if (track && !this.busy)
          void this.seek(track.startOffset + audio.currentTime + delta);
      };
      audio.onNativeSeek = () => {
        const before = this.time;
        if (audio instanceof AndroidAudio) {
          const offset =
            this.session?.audioTracks[this.track]?.startOffset || 0;
          if (!this.busy && Math.abs(audio.currentTime + offset - before) > 1)
            this.checkpoint("Seek", before);
          audio.ontimeupdate();
        }
        if (
          audio.paused &&
          !this.busy &&
          this.session &&
          Math.abs(this.time - before) > 0.1
        ) {
          this.dirty = true;
          void this.sync();
        }
      };
      window.addEventListener("offline", () => {
        if (this.session) this.interrupted = true;
      });
      audio.onfailure = () => {
        this.playing = false;
        this.update();
        this.warn("Android playback is unavailable. Tap Play to retry.");
      };
      audio.onSleep = () => this.expire();
      audio.onExtend = () => this.timer(options.timer);
      audio.onResume = () => this.beforeResume();
    }
    audio.onplaying = () => {
      this.pausedAt = 0;
      this.interrupted = false;
      this.playing = true;
      this.lastTick = performance.now();
      this.update();
    };
    audio.onpause = () => {
      if (this.playing && !this.busy && !audio.ended && this.session) {
        this.pausedAt = Date.now();
        this.checkpoint("Paused");
        localStorage.setItem(this.pointsKey + ":pause", String(this.pausedAt));
      }
      if (audio instanceof AndroidAudio && this.session && this.track >= 0) {
        if (this.playing) this.dirty = true;
        this.pausedAt = Date.now();
        this.time =
          audio.currentTime + this.session.audioTracks[this.track].startOffset;
      }
      this.tick();
      this.playing = false;
      this.update();
      if (!audio.ended && !this.busy) this.sync();
    };
    audio.ontimeupdate = () => {
      if (!this.session || this.track < 0 || !audio.readyState) return;
      this.tick();
      this.time =
        audio.currentTime + this.session.audioTracks[this.track].startOffset;
      if (this.playing) {
        this.dirty = true;
        const step = [
          this.book?.key,
          this.chapter,
          this.track,
          this.queue[0]?.key,
          cache.mode,
          cache.queueNext,
          options.autoNext,
        ].join(":");
        if (step !== this.ahead) {
          this.ahead = step;
          this.prefetch();
        }
      }
      if (this.chapterEnd && this.time >= this.chapterEnd) {
        this.stopAtBoundary = audio.ended;
        this.expire();
      }
      this.update();
    };
    audio.onended = () => {
      if (!this.session) return;
      const next = this.session.audioTracks[this.track + 1];
      if (
        this.stopAtBoundary ||
        (this.chapterEnd && this.chapterEnd <= this.time + 0.2)
      ) {
        this.stopAtBoundary = false;
        if (this.chapterEnd) this.expire();
        if (next) this.seek(next.startOffset, false);
        else {
          this.time = this.duration;
          this.dirty = true;
          this.sync();
        }
        this.update();
        return;
      }
      if (next) {
        this.seek(next.startOffset, true);
        return;
      }
      this.time = this.duration;
      this.dirty = true;
      this.sync();
      const volume =
        options.autoNext && this.book ? this.nextVolume(this.book) : undefined;
      if (this.queue.length) this.next();
      else if (volume) void this.start(volume);
      else {
        this.playing = false;
        this.update();
      }
    };
    audio.onerror = (network: unknown) => {
      if (!this.session || !audio.getAttribute("src")) return;
      if (
        network === true &&
        !this.book?.sample &&
        this.session.id !== "offline"
      ) {
        this.interrupted = true;
        this.playing = false;
        this.update();
        this.warn("Connection interrupted. Tap Play to reconnect.");
        return;
      }
      if (this.session.id === "offline") {
        this.playing = false;
        this.update();
        this.warn(
          "This part is unavailable offline or the codec needs server transcoding.",
        );
        return;
      }
      if (!this.transcoding && !this.book?.sample)
        this.start(this.book!, this.time, true);
      else
        this.warn(
          "Cannot play this audio. Check the server connection and codec support.",
        );
    };
    setInterval(() => {
      if (this.sleep || this.chapterEnd) {
        this.fade();
        if (this.sleep && Date.now() >= this.sleep) this.expire();
        this.update();
      }
    }, 1000);
    setInterval(() => {
      if (this.playing) this.sync();
    }, 10000);
    if (audio instanceof HTMLMediaElement && navigator.mediaSession) {
      const handlers: Partial<
        Record<MediaSessionAction, MediaSessionActionHandler>
      > = {
        play: () => this.play(),
        pause: () => audio.pause(),
        seekbackward: () => this.seek(this.time - this.back),
        seekforward: () => this.seek(this.time + this.forward),
        previoustrack: () => this.previous(),
        nexttrack: () => this.advance(),
        seekto: (d) => this.seek(d.seekTime || 0),
      };
      for (const [name, fn] of Object.entries(handlers))
        try {
          navigator.mediaSession.setActionHandler(
            name as MediaSessionAction,
            fn,
          );
        } catch {}
    }
  }
  private tick() {
    const now = performance.now();
    if (this.playing && !audio.seeking && audio.readyState >= 2)
      this.listened += Math.min(2, (now - this.lastTick) / 1000);
    this.lastTick = now;
  }
  sync(close = false) {
    const s = this.session,
      b = this.book;
    if (!s || !b || (!this.dirty && !close)) return this.pending;
    this.tick();
    const data = {
      currentTime: this.time,
      duration: this.duration,
      timeListened: Math.floor(this.listened),
    };
    this.listened -= data.timeListened;
    const timestamp = Date.now();
    const position = {
      ...data,
      lastUpdate: timestamp,
      isFinished: this.time >= this.duration - 0.05,
    };
    if (this.dirty) cache.store(b, position, true);
    if (this.dirty) this.progress(b, position);
    const send = this.dirty || data.timeListened;
    this.dirty = false;
    const scope = cache.c?.scope;
    const saveLocal = () => {
      if (!scope || cache.c?.scope !== scope || !send) return;
      const record = (s.local ??= {
        id: crypto.randomUUID(),
        startedAt: timestamp - data.timeListened * 1000,
        startTime: Math.max(
          0,
          data.currentTime - data.timeListened * this.speed,
        ),
        timeListening: 0,
      });
      record.timeListening += data.timeListened;
      if (record.timeListening > 0)
        cache.recordListening(b, {
          ...record,
          updatedAt: timestamp,
          currentTime: data.currentTime,
          duration: data.duration,
        });
    };
    if (s.id === "offline") saveLocal();
    else if (!b.sample)
      this.pending = this.pending.then(async () => {
        if (s.local) {
          saveLocal();
          return;
        }
        try {
          await api(
            "session/" + s.id + (close ? "/close" : "/sync"),
            "POST",
            send ? data : null,
          );
          if (send) cache.clearPending(b, timestamp);
        } catch (e) {
          if (send && cache.available(b, data.currentTime)) {
            saveLocal();
            this.warn(
              "Listening saved on this device. Sonora will retry automatically.",
            );
          } else {
            if (!close && this.session === s) {
              this.dirty = true;
              this.listened += data.timeListened;
            }
            this.warn("Progress sync failed. " + String(e));
          }
        }
      });
    return this.pending;
  }
  async stop() {
    if (this.book && this.session && this.time < this.duration - 0.05) {
      this.checkpoint("Stopped");
      if (this.playing)
        localStorage.setItem(this.pointsKey + ":pause", String(Date.now()));
    }
    this.generation++;
    this.ahead = "";
    audio.pause();
    const closing = this.sync(true);
    this.pausedAt = 0;
    this.interrupted = false;
    this.session = undefined;
    this.track = -1;
    this.hls?.destroy();
    this.hls = undefined;
    if (this.sampleUrl) URL.revokeObjectURL(this.sampleUrl);
    this.sampleUrl = "";
    this.stopAtBoundary = false;
    audio.removeAttribute("src");
    audio.load();
    if (audio instanceof HTMLMediaElement && navigator.mediaSession)
      navigator.mediaSession.metadata = null;
    this.book = undefined;
    this.time = this.duration = this.listened = this.chapterEnd = 0;
    this.chapters = [];
    this.playing = false;
    this.busy = false;
    this.update();
    await closing;
  }
  async start(
    b: Book,
    at?: number,
    forceTranscode = false,
    renew = false,
    autoplay = true,
  ) {
    if (this.busy && (!forceTranscode || renew)) return;
    // Keep the paused player and position available if reconnection fails.
    const previous = renew ? this.session : undefined;
    const closing = previous ? undefined : this.stop();
    const token = this.generation;
    this.busy = true;
    this.book = b;
    this.update();
    try {
      await closing;
      if (token !== this.generation) return;
      if (b.needsDetails && cache.saved.has(b.key)) {
        const saved = cache.saved.get(b.key)!.book;
        b.tracks = saved.tracks;
        b.chapters = saved.chapters;
      }
      const offline = (): Session => {
        const time = at ?? this.resume(b);
        if (!cache.available(b, time))
          throw Error(
            "This part is not downloaded. Open Downloads and play a saved section.",
          );
        return {
          id: "offline",
          local: {
            id: crypto.randomUUID(),
            startedAt: Date.now(),
            startTime: time,
            timeListening: 0,
          },
          currentTime: time,
          duration: b.duration,
          chapters: b.chapters,
          audioTracks: b.tracks,
        };
      };
      const s: Session = b.sample
        ? {
            id: "sample",
            currentTime: this.resume(b),
            duration: b.duration,
            chapters: b.chapters,
            audioTracks: [
              { contentUrl: b.sample, startOffset: 0, duration: b.duration },
            ],
          }
        : cache.c?.offline
          ? offline()
          : await api(
              "items/" + b.id + "/play" + (b.episode ? "/" + b.episode : ""),
              "POST",
              {
                deviceInfo: deviceInfo(),
                mediaPlayer: "html5",
                forceTranscode,
                supportedMimeTypes: [
                  "audio/mpeg",
                  "audio/mp3",
                  "audio/mp4",
                  "audio/m4a",
                  "audio/x-m4a",
                  "audio/x-m4b",
                  "audio/aac",
                  "audio/flac",
                  "audio/ogg",
                  "audio/webm",
                  "audio/wav",
                ].filter((m) => audio.canPlayType(m)),
              },
            ).catch((e) => {
              if (
                !forceTranscode &&
                cache.available(b, at ?? this.resume(b)) &&
                /sending request|timed out|connect|50[0234]/i.test(String(e))
              ) {
                this.warn(
                  "Playing from downloads. Sonora will sync automatically.",
                );
                return offline();
              }
              throw e;
            });
      if (token !== this.generation) {
        if (!b.sample && s.id !== "offline")
          await api("session/" + s.id + "/close", "POST");
        return;
      }
      if (!s.audioTracks?.length) throw Error("No playable tracks found.");
      if (previous) {
        if (previous.id !== s.id) void this.sync(true);
        // Keep any seek made while the replacement session was opening.
        if (previous.id !== "offline") at = this.time;
        this.track = -1;
        this.interrupted = false;
        this.pausedAt = 0;
      }
      this.session = s;
      this.duration =
        s.duration ||
        b.duration ||
        s.audioTracks.reduce((n, t) => n + t.duration, 0);
      this.chapters = s.chapters?.length
        ? s.chapters
        : b.chapters.length
          ? b.chapters
          : s.audioTracks.map((t, i) => ({
              start: t.startOffset,
              end: t.startOffset + t.duration,
              title: t.title || "Track " + (i + 1),
            }));
      this.transcoding =
        forceTranscode || s.audioTracks[0].contentUrl.includes(".m3u8");
      if (audio instanceof HTMLMediaElement && navigator.mediaSession)
        navigator.mediaSession.metadata = new MediaMetadata({
          title: b.title,
          artist: b.author,
          album: "Sonora",
          artwork: b.cover ? [{ src: b.cover }] : [],
        });
      let start = at ?? s.currentTime ?? 0;
      if (!renew && at == null && autoplay && options.rewind) {
        const paused = Number(localStorage.getItem(this.pointsKey + ":pause"));
        const delta = paused ? rewind(Date.now() - paused) : 0;
        if (
          delta &&
          start > 0 &&
          (s.id !== "offline" || cache.available(b, Math.max(0, start - delta)))
        ) {
          this.checkpoint("Before rewind", start);
          start = Math.max(0, start - delta);
        }
      }
      if (autoplay && !renew) this.armNight();
      this.seek(start, autoplay, false);
    } catch (e) {
      if (token === this.generation) {
        this.warn(String(e));
        if (!previous) this.book = undefined;
      }
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.update();
      }
    }
  }
  async seek(pos: number, play = !audio.paused, remember = true) {
    const s = this.session;
    if (!s) return;
    const target = Math.max(
      0,
      Math.min(pos, Math.max(0, this.duration - 0.01)),
    );
    if (s.id === "offline" && !cache.available(this.book!, target)) {
      audio.pause();
      // Stay on disk after reconnect until we actually reach a missing track.
      // Keep the old session usable if opening the online one fails.
      if (cache.c && !cache.c.offline && this.book && !this.busy) {
        await this.start(this.book, target, false, true, play);
        return;
      }
      this.warn("This section has not been downloaded yet.");
      return;
    }
    if (remember && !this.busy && Math.abs(this.time - target) > 1)
      this.checkpoint("Seek");
    this.pausedAt = 0;
    this.time = target;
    const index = Math.max(
      0,
      s.audioTracks.findLastIndex((t) => t.startOffset <= this.time),
    );
    const track = s.audioTracks[index],
      offset = this.time - track.startOffset;
    if (audio instanceof WindowsAudio) {
      this.track = index;
      audio.track(
        this.book?.sample
          ? "sample:" + this.book.sample
          : this.media + track.contentUrl,
        offset,
        track.duration,
        this.speed,
        play,
      );
      this.update();
      if (!play) {
        this.dirty = true;
        this.sync();
      }
      return;
    }
    if (audio instanceof AndroidAudio) {
      if (index !== this.track) {
        this.track = index;
        audio.track(
          this.book!,
          this.book?.sample
            ? "asset://" + this.book.sample
            : this.media + track.contentUrl,
          offset,
          play,
          this.speed,
          this.volume,
        );
      } else {
        audio.seek(offset);
        if (play && audio.paused) this.play();
      }
      this.update();
      if (!play) {
        this.dirty = true;
        this.sync();
      }
      return;
    }
    if (index !== this.track) {
      this.hls?.destroy();
      this.hls = undefined;
      this.track = index;
      let url = this.media + track.contentUrl;
      if (this.book?.sample) {
        try {
          const blob = await (await fetch(this.book.sample)).blob();
          if (s !== this.session) return;
          url = this.sampleUrl = URL.createObjectURL(blob);
        } catch (e) {
          this.warn(String(e));
          return;
        }
      }
      if (url.includes(".m3u8")) {
        try {
          const H = (await import("hls.js")).default;
          if (s !== this.session) return;
          const h = (this.hls = new H({ startPosition: offset }));
          h.on(H.Events.ERROR, (_, event) => {
            if (event.fatal)
              this.warn("Server transcoding failed. " + event.details);
          });
          h.loadSource(url);
          h.attachMedia(audio);
        } catch (e) {
          this.warn(String(e));
          return;
        }
      } else {
        audio.src = url;
        audio.currentTime = offset;
      }
    } else audio.currentTime = offset;
    audio.playbackRate = this.speed;
    this.update();
    if (play) this.play();
    else {
      this.dirty = true;
      this.sync();
    }
  }
  private beforeResume() {
    const elapsed = Date.now() - this.pausedAt;
    const delta = this.pausedAt ? rewind(elapsed) : 0;
    if (this.slept && options.extend && Date.now() - this.slept < 90000)
      this.timer(options.timer);
    this.slept = 0;
    if (
      delta &&
      this.session &&
      (this.session.id !== "offline" ||
        cache.available(this.book!, Math.max(0, this.time - delta)))
    ) {
      this.checkpoint("Before rewind");
      this.pausedAt = 0;
      void this.seek(Math.max(0, this.time - delta), false, false);
    }
  }
  play() {
    if (android && this.busy) return;
    if (audio instanceof HTMLMediaElement) enhance(audio);
    const reconnect =
      this.interrupted ||
      !!(this.pausedAt && Date.now() - this.pausedAt >= 5 * 60000);
    this.beforeResume();
    if (
      (android || audio instanceof WindowsAudio) &&
      this.session &&
      this.book &&
      !this.book.sample &&
      this.session.id !== "offline" &&
      reconnect &&
      (this.transcoding || !cache.available(this.book, this.time))
    ) {
      void this.start(this.book, this.time, this.transcoding, true);
      return;
    }
    if (this.session)
      audio.play().catch((e) => {
        if (e.name !== "AbortError" && e.name !== "NotSupportedError")
          this.warn(e.message);
      });
  }
  updateTimer() {
    if (audio instanceof AndroidAudio) {
      const offset = this.session?.audioTracks[this.track]?.startOffset || 0;
      audio.setTimer(this.sleep, Math.max(0, this.chapterEnd - offset));
    }
  }
  toggle() {
    if (!audio.paused) audio.pause();
    else if (this.time >= this.duration - 0.05) this.seek(0, true);
    else this.play();
  }
  previous() {
    const c = this.chapters[this.chapter];
    this.seek(
      c && this.time - c.start > 4
        ? c.start
        : this.chapters[this.chapter - 1]?.start || 0,
    );
  }
  advance() {
    const c = this.chapters[this.chapter + 1];
    if (c) this.seek(c.start);
    else if (this.queue.length) this.next();
    else if (options.autoNext && this.book) {
      const next = this.nextVolume(this.book);
      if (next) void this.start(next);
    }
  }
  async next(index = 0) {
    if (this.busy || !this.queue[index]) return;
    const queue = this.queue;
    const [book] = queue.splice(index, 1);
    const opening = this.start(book);
    const generation = this.generation;
    await opening;
    // A failed session request should leave the title available for retry.
    if (
      !this.session &&
      this.generation === generation &&
      this.queue === queue
    ) {
      queue.splice(index, 0, book);
      this.update();
    }
    if (this.queue === queue) this.saveQueue();
  }
  private lastVolume = prefs("lastVolume", 0.85);
  toggleMute() {
    this.set("volume", this.volume ? 0 : this.lastVolume);
  }
  set(key: "speed" | "volume" | "back" | "forward", n: number) {
    if (key === "volume" && !n && this.volume) {
      this.lastVolume = this.volume;
      localStorage.setItem("lastVolume", String(this.lastVolume));
    }
    this[key] = n;
    localStorage.setItem(key, String(n));
    audio.playbackRate = this.speed;
    audio.volume = this.volume;
    if (audio instanceof AndroidAudio) {
      audio.back = this.back;
      audio.forward = this.forward;
      audio.settings();
    }
    this.update();
  }
}
export const player = new Player();
