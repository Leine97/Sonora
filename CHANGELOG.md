# Changelog

## [0.8.3](https://github.com/Leine97/Sonora/releases/tag/v0.8.3)

- Restored the floating Windows update prompt with download progress and dismissal controls.

## [0.8.2](https://github.com/Leine97/Sonora/releases/tag/v0.8.2)

- Fixed a freeze that could stop page turns and chapter links from working after tapping across an EPUB chapter boundary.

## [0.8.1](https://github.com/Leine97/Sonora/releases/tag/v0.8.1)

- Fixed missed page turns when tapping the same screen edge repeatedly in the Android ebook reader.

## [0.8.0](https://github.com/Leine97/Sonora/releases/tag/v0.8.0)

- The Windows player now uses a native interface. WebView2 starts only when you open an ebook.
- Pause keeps your decoder ready to resume. A spinner shows when audio is loading.
- Choose whether to download the next file, stay five chapters ahead, or save the whole book.
- The native player uses a separate Windows profile. You may need to sign in again, reapply preferences and download offline titles again.

## [0.7.0](https://github.com/Leine97/Sonora/releases/tag/v0.7.0)

- Sonora now plays audio through its own Windows audio session so you can control it separately in the volume mixer.
- Choose a Windows output device without granting microphone access.
- Use the native player for downloads, direct streams and transcoded audio, with pitch-preserving playback speed and voice controls.

## [0.6.9](https://github.com/Leine97/Sonora/releases/tag/v0.6.9)

- Switch between Audiobooks and Books (Hörbücher and Bücher in German).
- Open supported EPUBs before the full download finishes and reuse the last opened book.
- Cache cover images across launches on Windows and Android.
- Show Audiobookshelf listening statistics, recent sessions and year in review in both tabs.

## [0.6.8](https://github.com/Leine97/Sonora/releases/tag/v0.6.8)

- Remove the extra Ebooks heading so both home screens start with your current book.

## [0.6.7](https://github.com/Leine97/Sonora/releases/tag/v0.6.7)

- Extend the Android reader background behind the front camera while keeping text and controls clear.
- Choose whether the reading clock sits beside or below the camera in Appearance → Controls.

## [0.6.6](https://github.com/Leine97/Sonora/releases/tag/v0.6.6)

- Keep the reading footer the same color and size when switching progress indicators.
- Remove the redundant Back and Forward buttons from Reading tools.

## [0.6.5](https://github.com/Leine97/Sonora/releases/tag/v0.6.5)

- Fit more text on phone screens with smaller default margins and tighter spacing.
- Turn pages with wider tap zones and tap the center for controls, including on illustrated pages.
- Add a Classic reading profile with cream paper, justified text and time left in the book.

## [0.6.4](https://github.com/Leine97/Sonora/releases/tag/v0.6.4)

- Fix a reader crash when EPUB chapters have no subchapters.
- Offer a retry when a book fails to open or takes too long to load.
- Keep book details and collection controls within narrow phone screens.

## [0.6.3](https://github.com/Leine97/Sonora/releases/tag/v0.6.3)

- Switch between grid and list views in ebook search and library results. Sonora remembers your choice.

## [0.6.2](https://github.com/Leine97/Sonora/releases/tag/v0.6.2)

- Switch between audiobooks and ebooks beside Search on Android.
- Keep Search readable on narrow screens with compact offline controls.

## [0.6.1](https://github.com/Leine97/Sonora/releases/tag/v0.6.1)

- Keep reading and listening controls separate, even when a title has both formats.
- Fix the Resume button overlapping other controls on narrow phone screens.

## [0.6.0](https://github.com/Leine97/Sonora/releases/tag/v0.6.0)

- Browse audiobooks and ebooks separately across libraries and open matching editions.
- Read EPUB, PDF and CBZ files offline on Windows and Android.
- Customize fonts, colors, spacing and fullscreen controls with saved reading profiles.
- Tap the footer to switch between time remaining, page number and location.
- Bookmark pages, highlight passages, keep notes and track daily reading goals.

## [0.5.0](https://github.com/Leine97/Sonora/releases/tag/v0.5.0)

- Resume with optional smart rewind, position history and a saved queue.
- Continue a series, see estimated finish times and switch to chapter progress.
- Search and edit bookmarks offline, undo recent changes and see Audiobookshelf listening statistics.
- Set bedtime timers, fade out playback and adjust speech clarity or volume.
- Prepare downloads for a trip, pin books and set storage and cleanup rules.
- Control playback from the Windows taskbar.
- Show saved titles with fresh progress while the library refreshes. Retry a slow first load after four seconds.

## [0.4.2](https://github.com/Leine97/Sonora/releases/tag/v0.4.2)

- Choose your speakers or headphones in Playback settings on Windows.

## [0.4.1](https://github.com/Leine97/Sonora/releases/tag/v0.4.1)

- The German navigation and search field now use “Serien” for series.

## 0.4.0

First release of Sonora for Windows and Android.

- Browse Audiobookshelf libraries, stream audio and download books for offline listening.
- Sync listening progress and favorites across devices. Favorites use a personal playlist named **Fav** in each library.
- See language badges when book metadata includes the language.
- Use the Windows mini player or Android background playback and media controls.
- Choose English or German and manage playback, downloads and update checks in Settings.
- Install one Android APK for ARM64, ARMv7, x86 or x86-64.
