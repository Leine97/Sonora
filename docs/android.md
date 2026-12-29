# Sonora for Android

Android uses the same Rust client, library, queue, downloads and progress sync as Windows. Media3 handles audio focus, background playback and system media controls. Saved sessions use Android Keystore.

- Use the bottom tabs or **More** to browse the library. Tap the three dots on a book for downloads, queue and progress actions.
- Tap the mini player to open the full player. Use Android Back to close a panel or return to the library.
- Downloads live in app storage. In Settings you can move them to an available app-specific storage volume. Uninstalling Sonora removes its local files.
- Admins can scan libraries and create backups from Settings. The full console opens in your browser and may require another sign-in.

## Build on Windows

Use Node.js, Rust, JDK 21, the Android SDK with platforms 36 and 37, build tools 37.0.0, and the Android NDK. Set JAVA_HOME, ANDROID_HOME and NDK_HOME. Enable Developer Mode for symlinks. The Android project under `src-tauri/gen/android` contains native code, so skip Tauri initialization.

```powershell
npm ci
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
./scripts/build.ps1 android
```

The unsigned APK is under `src-tauri/gen/android/app/build/outputs/apk/universal/release`. Sign it using Android Studio or apksigner. Use the same key for every update.

The optional `./sign-android.ps1` helper expects an existing PKCS12 keystore named `sonora.p12` with alias `sonora` and a matching `password.dpapi` produced by PowerShell's ConvertFrom-SecureString under the same Windows account. Keep both outside the project. Its default directory is `$HOME/.android/sonora-signing`. Keep the signing key and password recoverable if you change machines.

## Check the UI

Run `npm run build`, then `node tests/mobile.mjs` and `node tests/layout.mjs` with Chrome installed. These tests use the sample library. Run `node tests/android-resume.mjs` to simulate a long pause, a failed connection and a retry without contacting an Audiobookshelf server. Check native playback separately on Android, including background playback, headset controls and reconnecting after using downloads offline.
