# Using Sonora

For phone controls, downloads and installation, see the [Android guide](android.md).

## Getting started

Choose **Explore the sample library** to try nine original short excerpts narrated with the CMU SLT voice in Flite. Sample progress and bookmarks last for the preview session.

For a real library, enter your final Audiobookshelf base URL, including any reverse proxy prefix, and your local Audiobookshelf username and password. Leave off /api. Use HTTPS. Automatic redirects are disabled. Saved sessions use Windows DPAPI on Windows and Android Keystore on Android. Sign out from Settings to clear them. The last server address, player preferences and a per-account favorites cache are stored locally in the WebView profile.

On Windows, choose a library above Home. On Android, open **More** to switch libraries. Open a cover for chapters, series links, favorites and the finished toggle. Play all replaces the queue with the current list in display order. Use the list-plus button to append titles. The playback bar has a speed menu, sleep timer, book bookmarks, chapters and a queue. The mini player button in the header switches to a compact always-on-top window. Escape expands it again.

| Shortcut | Action |
| --- | --- |
| Space | Play or pause |
| Left and right | Skip by the intervals chosen in Settings |
| Ctrl K | Focus search |
| Escape | Close a panel, clear search or go back |

## Listening progress

Right-click a book or episode while connected to your server. **Remove from In Progress** hides it from the shelf and keeps your place in History. Listening again can bring it back. **Mark as listened** moves it to Finished. **Reset progress** or **Mark as unplayed** clears the saved position after confirmation. These actions leave bookmarks and downloads in place.

## Picking up where you left off

With **Remember me** enabled, Sonora saves catalog metadata on this device. After signing in, it can show saved titles with your latest server progress while the full catalog refreshes. If the first load takes more than four seconds, you can retry.

Sonora remembers the queue for each account and library on this device. At startup it checks the latest positions and skips finished titles. When offline, only downloaded titles appear in the queue. Open a series to see progress by volume, continue listening or download the rest. **Play next book in series** is optional. Your queue takes priority.

- Open **Chapters → Position history** to jump back after a seek or see where you started a sleep timer. The last 60 positions per title stay on this device.
- Under **Settings → Playback**, turn on smart rewind to choose how far to go back after short, medium and long breaks. Pauses under 30 seconds never rewind. Enable chapter progress to seek within the current chapter.
- Finish estimates assume continuous listening at your current speed. **Statistics** shows listening time recorded by Audiobookshelf.
- Search bookmarks by book, label or time. Edit the label with the pencil. Changes made offline sync after reconnecting.
- Use **Undo** within eight seconds of a progress change, queue removal or deleted bookmark. New actions can dismiss the prompt.

## Sleep and sound

Pick a preset, enter a duration in minutes or stop at a chapter ending. In Playback settings you can set a bedtime window, fade out the audio or restart the timer when you resume within 90 seconds. Android can also restart a running timer when you shake the phone.

Voice clarity emphasizes speech. Volume boost raises quiet recordings. Both start off and Android effect availability depends on the device. On Windows, hover over Sonora in the taskbar to skip back, play or pause, and skip forward.

## Settings and artwork

Choose English or Deutsch in Settings. Sonora remembers this choice on this PC. Library metadata and the Audiobookshelf web console retain their own language.

Right-click a book in search results, a shelf or a list to download the whole book or the current section and up to five more chapters. This keeps your place in search and does not start playback. Download options require a connected account with download rights. Single-file books download in full.

Open the full Settings page from the header gear or your profile. Playback continues while you change preferences. Go back or press Escape to return to the previous view, including its search and scroll position.

The main player uses a 64-pixel bar. Click or drag along its top edge to seek. Elapsed time and duration appear beside the transport controls when a title is loaded.

Click the playing cover in the bottom bar to see the artwork at a larger size. Sonora requests the original image when available. Click the artwork, click the cover again, or press Escape to dismiss it. The title beside the thumbnail still opens details.

## Administration

Open **Settings → Server management** with an admin or root account. Sonora shows account, connection, listening session and backup counts. You can scan libraries and create server backups directly. These actions run on the connected server. Use the twelve console shortcuts for detailed administration. The server supplies the official web interface in a separate private Sonora window and enforces its own role restrictions. Sonora checks /api/me for each dashboard command. If automatic detection picks the wrong client, select Classic (/config) or Current (/settings) and open the desired shortcut again.

The console is restricted to the configured server and base path. It gets an access token only, using the web client's session cookie or classic private web storage. Close and reopen the console if that token expires. External navigation, popups and third-party authentication flows may be restricted.

## Downloads and offline use

Open **Downloads → Travel mode** to prepare 2, 5, 12 or 24 hours at your current speed. The plan follows your current book, queue and subsequent volumes. Check the transfer list before disconnecting. A single file can cover more than the chosen time.

In **Settings → Downloads → Download rules**, set a limit for audio files, retry failed transfers or automatically remove finished auto-downloads after a delay. Cleanup runs when you load the library online. It skips pinned books and manual downloads. Android can wait for Wi-Fi or charging before each audio file. These rules start off.

- Open a title for **Download full book** or **Next 5 chapters**. Episodes can be saved too. The server must grant the download permission.
- The chapter option saves the file covering the current position plus files covering the next five chapters. Without chapter metadata it uses file boundaries. A single M4B downloads in full.
- In Settings, choose automatic downloads for the current and next file, a rolling five-chapter lookahead, or the whole title. Enable queue preload separately to fetch the next title near its resume position. Both are off initially. Previous files stay on disk until removed. Use Downloads to check progress, finish a partial book, cancel transfers or remove saved files.
- Sonora saves cover art with your downloads. After updating, open Sonora online to fetch missing covers for existing downloads. You don't need to download the audio again.
- On Windows, under **Settings → Download folder**, choose a parent directory. Sonora creates an account-specific directory inside Sonora Downloads. Confirm to move completed files and change the active path. Keep Sonora open and both drives connected while moving files. Restore default moves files back under the Windows local app data directory. Audio files are stored unencrypted. Session credentials and local metadata stay in the Windows profile.
- Enable Remember me before going offline. On startup, a network failure or temporary server outage opens the saved account's Downloads view. Sonora retries automatically after five seconds, then backs off to once a minute. Select **Offline · Reconnect** to try immediately. Resume positions are reconciled on library load. A newer server position takes precedence. Your device must support the original audio format for offline playback. Windows uses WebView2 and Android uses Media3. Formats requiring server transcoding still need a connection. Sonora saves offline listening sessions on this device and uploads them to your account when the server is available again. Seeking changes your position without adding skipped time to your statistics.

## Favorites

Use the heart on a title to save it. Sonora uses your personal **Fav** playlist in each Audiobookshelf library. If you already have a playlist with that exact name, its entries become favorites. If you have two, rename one and refresh. Sonora leaves ambiguous playlists alone.

Sonora creates the playlist when it has a favorite to add, including favorites saved locally in an earlier build. Removing a heart removes that playlist entry. It leaves the book in your library. Changes made offline are saved on this device. Open the corresponding library online to sync them. Refresh to see changes from another device or retry a failed sync.

## Updates

At startup Sonora asks GitHub for the latest stable release. This request goes directly to GitHub with the app version and platform. It contains no Audiobookshelf credentials, server address or listening data. Turn off **Settings → Updates → Check GitHub at startup** to stop automatic checks. **Check now** still works.

Choose **Later** to keep listening. Sonora downloads updates in the app and checks the file size and SHA-256 digest against GitHub's release metadata before installing. Only install releases from a repository you trust.

- **Windows** — Choose **Update and restart**. The installed version runs the installer with a progress bar. The portable version replaces the executable in its existing folder, which must be writable.
- **Android** — Choose **Download update** and confirm the system installation prompt. Android may ask you to allow Sonora to install apps the first time. Keep your existing installation to preserve downloads and settings.

## A few limits

Initial sign-in, server administration and streaming require connectivity. The player has no built-in OpenID login or e-reader. Bookmarks are available for audiobooks. The Windows builds are unsigned. The Android APK is signed.
