import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Full system FFmpeg generates synthetic files. Only Sonora's decoder reads them.
const decoder = resolve("src-tauri/target/audio/ffmpeg.exe");
const cwd = mkdtempSync(join(tmpdir(), "sonora-decoder-"));
const options = { cwd, windowsHide: true, maxBuffer: 8 * 1024 * 1024 };
try {
  for (const ext of ["mp3", "m4b", "flac", "opus", "m3u8"]) {
    const name = "voice." + ext,
      hls = ext === "m3u8";
    execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=400:duration=8",
        ...(hls ? ["-c:a", "aac", "-hls_time", "2"] : []),
        name,
      ],
      options,
    );
    for (const [speed, tempo] of [
      [0.5, "atempo=0.5"],
      [1, "anull"],
      [3, "atempo=2,atempo=1.5"],
    ]) {
      const filter =
        (hls ? "atrim=start=3.5," : "") +
        tempo +
        ",equalizer=f=2500:t=q:w=0.8:g=4,volume=3dB,alimiter=limit=0.94:level=false";
      const bytes = execFileSync(
        decoder,
        [
          "-v",
          "error",
          ...(hls ? ["-copyts", "-start_at_zero"] : []),
          "-ss",
          "3.5",
          "-i",
          name,
          "-map",
          "0:a:0",
          "-vn",
          "-af",
          filter,
          "-ar",
          "48000",
          "-ac",
          "2",
          "-f",
          "f32le",
          "pipe:1",
        ],
        options,
      );
      const seconds = bytes.length / 384000;
      assert(
        Math.abs(seconds * speed - 4.5) < 0.12,
        ext + " seek at " + speed + "x: " + seconds,
      );
      let crossings = 0;
      for (let i = 8; i < bytes.length; i += 8)
        if (bytes.readFloatLE(i - 8) < 0 && bytes.readFloatLE(i) >= 0)
          crossings++;
      assert(
        Math.abs(crossings / seconds - 400) < 12,
        ext + " pitch at " + speed + "x",
      );
    }
    console.log(ext, "seek, duration and pitch passed");
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
