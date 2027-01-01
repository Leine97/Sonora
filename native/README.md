# Sonora for Windows

The Windows player uses Rust, Slint, winit and the software renderer. The separate ebook reader starts WebView2 when a book is opened. Both players share Sonora's FFmpeg and CPAL audio engine. The Android entry point stays in the Tauri project.

The native Windows interface uses Slint 1.19.1 by the Slint Developers under GPL-3.0-only. https://github.com/slint-ui/slint

### Running

Launch `sonora.exe` and sign in to Audiobookshelf. Windows protects the remembered account with DPAPI. The native app keeps its settings, catalog, covers and downloads under `%LOCALAPPDATA%\SonoraNative`. Each account has its own directory.

- Right-click a title for downloads, queue, favorites and progress actions.
- Use Settings for language, playback, output device and download preferences. Admin accounts can request scans and backups or open the server console in the default browser.
- Use Books for server ebooks or open a local file from Settings. Closing the reader releases its browser processes.
- The player prefers downloaded tracks. Downloads run one at a time. The Downloads page shows queued titles and how many tracks are saved. The five-chapter setting advances as you listen. Refresh after reconnecting to reconcile progress and upload offline changes.

`--sample` opens the bundled demo. When no native account has been saved, `--library` lets the Windows build use the existing desktop sign-in for a session. The installed player retains responsibility for renewal in that mode. Both normal and `--library` launches support playback and server writes.

### Build

Use the repository's Windows build prerequisites including the decoder from `scripts/build-audio.sh`. Chrome generates the sample artwork at build time. FontTools and Brotli convert the Inter fonts. From the repository root in PowerShell 7.3 or later run

```powershell
npm ci
python -m pip install fonttools brotli
./native/build.ps1
```

The standalone executable goes in `%LOCALAPPDATA%\SonoraNative\Windows`. Select another folder with `-OutputDirectory`. The updater checks stable GitHub releases for `sonora.exe`. The reader is embedded and extracted on demand.

### Tests

```powershell
$target = Join-Path $env:TEMP 'sonora-native/target'
cargo test --locked --release --manifest-path native/Cargo.toml --target-dir $target
$env:SONORA_UI_TEST = (New-Item -ItemType Directory -Force "$env:TEMP/sonora-native/screens").FullName
cargo run --locked --release --manifest-path native/Cargo.toml --target-dir $target --features ui-test
```

The server fixture runs on loopback with temporary storage. It holds the server response open to check that cached content reaches the UI first. The UI test uses a memory-only Slint window. It exercises navigation, both languages, settings and queue actions.

For side-by-side testing, set `SONORA_UI_CATALOG` to an existing native account's `catalog.json` before running the UI test. This also exercises title and chapter clicks, hover states and the audio output dropdown using simulated pointer events. Run `npm run build` and `node native/compare.mjs` from the repository root with the same environment variables to render the desktop reference in headless Chrome. The script intercepts requests and uses local artwork and simulated stats. The `web` directory under `SONORA_UI_TEST` contains reference images and layout measurements. Keep the output outside Git because screenshots can include private library and profile information.
