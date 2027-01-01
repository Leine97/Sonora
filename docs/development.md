# Building Sonora on Windows

Use Windows x64 with the Rust MSVC toolchain, Visual Studio C++ build tools, WebView2 and Node.js 24.

Build the audio decoder once before the first Windows build and again after clearing `src-tauri/target`. In Ubuntu on WSL install `build-essential curl xz-utils nasm gcc-mingw-w64-x86-64-posix`. From the repository root run `wsl bash scripts/build-audio.sh`. This checks the source archive hash and builds `src-tauri/target/audio/ffmpeg.exe`. The app embeds this executable, so users do not need WSL or a separate FFmpeg installation. For distribution, include the matching FFmpeg source archive and build script with the release sources.

Install Chrome and Python with FontTools and Brotli. From the repository root, build the [native Windows player](../native/README.md) and its NSIS installer with PowerShell 7.

```powershell
npm ci
python -m pip install fonttools brotli
./scripts/build.ps1 windows
cargo test --locked --release --manifest-path native/Cargo.toml
```

The remaining commands exercise shared code and the web interface used by Android and the legacy Windows test harness.

```powershell
npm run build
cargo test --release --manifest-path src-tauri/Cargo.toml
node tests/layout.mjs
node tests/account-layout.mjs
node tests/updates.mjs
node tests/favorites.mjs
node tests/listening.mjs
node tests/mobile.mjs
node tests/android-resume.mjs
node tests/output.mjs
node tests/decoder.mjs
npm test
```

The build produces src-tauri/target/release/sonora.exe and the installer in src-tauri/target/release/bundle/nsis. Layout tests use installed Chrome. The Windows test builds an example executable from the same app code with separate temporary session and WebView2 directories, muted output and a local HTTP fixture using synthetic credentials. It requires FFmpeg for the HLS fixture. The test substitutes a temporary folder for the native folder picker.

Local checks cover a simulated 2,000-title paged library, role restrictions, server actions, download selection, playback from disk, offline reload and sync, storage migration and reset, automatic preloading, session refresh, series, collections, playlists, HLS playback, preview and mini mode. Layout tests cover seven window sizes. A real user server, the native picker dialog, physical media keys, audio quality and the installer workflow remain unverified.

## How the player works

Rust and Tauri handle authentication, token refresh, catalog expansion and a loopback-only streaming proxy that forwards HTTP range requests. The React and TypeScript interface uses WebView2 audio, Media Session controls and hls.js for server-transcoded streams. Direct playback uses one timeline across files. The app submits playback position and elapsed listening time during playback, on pause and when closing a session. Positions are saved locally for retry when sync fails. Refresh the library to pick up server changes. Startup requests library membership and the current account concurrently. The player reuses that progress response and loads compact catalog pages of up to 500 titles. The first page becomes available while later pages load. The filter dictionary helps distinguish commas in contributor and series names. If it is unavailable or slow, the player falls back to the compact display strings. Chapters and download tracks are requested on demand and reused for that title until refresh. Opening Collections and Playlists loads each list separately. Podcast libraries and older servers missing book duration may still need batch expansion.

## Design references

- [Audiobookshelf introduction](https://audiobookshelf.org/docs/documentation/introduction/) describes per-user sync, audiobooks and podcasts.
- [Collections and playlists](https://audiobookshelf.org/docs/documentation/libraries/common-content/playlists/) explains which lists are private and how they differ.
- [Audiobookshelf API](https://api.audiobookshelf.org/) and [server implementation reviewed](https://github.com/advplyr/audiobookshelf/tree/9d005176c705f6d7bc6df0a0eb1533583acb93ff/server) informed authentication, playback sessions, progress and metadata handling.
- [KoalaShelf](https://github.com/Shik3i/KoalaShelf) and [YAABSA](https://github.com/Vito0912/yaabsa) were feature references for chapter controls, speed, sleep timers and queue behavior.

## Release builds and samples

Run the build helper from PowerShell 7. It remaps Rust paths for the build account and workspace. Keep signing material outside the checkout. Check final binaries for personal paths, verify the Android signing certificate against the previous release and publish checksums alongside the installers.

The nine sample stories are original to Sonora. Run `python scripts/samples.py` with FFmpeg (including libflite) and FFprobe on your path to regenerate their CMU SLT narration and durations. See [Flite's license](https://github.com/festvox/flite/blob/master/COPYING) and the [bundled notices](../THIRD-PARTY-NOTICES.txt).

## GitHub builds

For an optional remote build, run **Build Sonora** from the Actions tab. Pushing a tag does not start a build. The Windows and Android jobs have read-only repository access. Download both artifacts from the same successful run and check its commit against the tag. The artifacts expire after seven days.

Extract the artifacts into an empty staging directory outside the repository. Verify the app ID, version, native architectures and contents before signing. With the Android SDK and local signing key configured as described in the [Android guide](android.md), run the following command from the matching checkout. Set `$stage` to the staging directory.

```powershell
./sign-android.ps1 -Apk "$stage/app-universal-release-unsigned.apk" -OutputDirectory $stage
```

Publish the signed APK, Windows installer, portable executable and checksums. GitHub provides source archives for the release tag. The workflow never receives the keystore or password.
