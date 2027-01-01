<p align="center"><img src="public/sonora.svg" width="82" alt=""></p>
<h1 align="center">Sonora</h1>
<p align="center">An independent audiobook, podcast and ebook app for <a href="https://www.audiobookshelf.org/">Audiobookshelf</a> on Windows and Android.</p>
<p align="center"><a href="https://github.com/Leine97/Sonora/releases/latest"><strong>Download Sonora</strong></a> · <a href="docs/listening.md">Listening guide</a> · <a href="https://github.com/Leine97/Sonora/issues/new/choose">Report a bug or suggest a feature</a></p>

![Sonora on Windows with the sample library open and The Quiet Orbit playing](docs/images/windows.png)

<p align="center">
  <img src="docs/images/android-home.png" width="31%" alt="Continue listening on Android">
  <img src="docs/images/android-player.png" width="31%" alt="Android player with chapter controls">
  <img src="docs/images/android-search.png" width="31%" alt="Search results and filter controls on Android">
</p>

## What you can do

- Start a book at your desk and pick up where you left off on your phone.
- Read EPUB, PDF and CBZ books offline, highlight passages and keep notes.
- Customize fonts and page colors, and see your Audiobookshelf listening stats across devices.
- Find books by title, author or narrator, or browse your series, collections and playlists.
- Download a whole book for a trip or let Sonora keep the next five chapters ready.
- Sync favorites across devices, queue your next listen and bookmark a passage.
- Continue a series automatically, rewind after a break or fall asleep at the end of a chapter.
- Pack your queue for a trip and see your listening stats.
- Keep a mini player on top in Windows or listen from the Android lock screen.
- Switch between English and German.

If you run the server, you can also scan libraries, create backups and open the Audiobookshelf console from Settings.

## Get started

Choose a file from the [latest release](https://github.com/Leine97/Sonora/releases/latest).

| Platform | Download |
| --- | --- |
| Windows x64 | `Sonora_*_x64-setup.exe` to install, or `sonora.exe` to run it directly |
| Android 8 or later | `Sonora_*_android.apk` for ARM and x86 devices, both 32-bit and 64-bit |

Sign in with your Audiobookshelf server address and local account, or choose **Explore the sample library** to try Sonora without a server.

Sonora checks GitHub for updates at startup. You can dismiss an update or turn off checks in **Settings → Updates**. Windows requires [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/) and may warn you about the unsigned installer and portable app.

## Development

Sonora uses Rust, Tauri and React. See the [Windows build guide](docs/development.md), [Android build guide](docs/android.md) and [security policy](SECURITY.md).

## License

© 2026 Leine97 · [GPL-3.0-only](LICENSE) · [Required attribution](NOTICE) · [Third-party notices](THIRD-PARTY-NOTICES.txt)
