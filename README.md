<p align="center"><img src="public/sonora.svg" width="82" alt=""></p>
<h1 align="center">Sonora</h1>
<p align="center">An independent <a href="https://www.audiobookshelf.org/">Audiobookshelf</a> player for Windows and Android.</p>
<p align="center"><a href="https://github.com/Leine97/Sonora/releases/latest"><strong>Download Sonora</strong></a> · <a href="docs/listening.md">Listening guide</a> · <a href="https://github.com/Leine97/Sonora/issues/new/choose">Report a bug or suggest a feature</a></p>

![Sonora on Windows with the sample library open and The Quiet Orbit playing](docs/images/windows.png)

<p align="center">
  <img src="docs/images/android-home.png" width="31%" alt="Continue listening on Android">
  <img src="docs/images/android-player.png" width="31%" alt="Android player with chapter controls">
  <img src="docs/images/android-settings.png" width="31%" alt="Language and playback settings on Android">
</p>

## What you can do

- Start a book at your desk and pick up where you left off on your phone.
- Browse series, authors, narrators, collections and playlists. Language tags help you spot the right edition.
- Stream books and podcasts, download a whole book or keep the next five chapters ready.
- Sync favorites across devices, queue your next listen and bookmark a passage.
- Adjust playback speed, jump between chapters or set a sleep timer.
- Keep a mini player on top in Windows or listen from the Android lock screen.
- Switch between English and German. Admins can also scan libraries and create server backups.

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
