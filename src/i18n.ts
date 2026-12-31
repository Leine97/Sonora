import { useSyncExternalStore } from "react";
const de: Record<string, string> = {
  "Statistics": "Statistik",
  "Position history": "Positionsverlauf",
  "Edit bookmark": "Lesezeichen bearbeiten",
  "Rename bookmark": "Lesezeichen umbenennen",
  "Search bookmarks": "Lesezeichen suchen",
  "Paused": "Pausiert",
  "Stopped": "Gestoppt",
  "Timer started": "Timer gestartet",
  "Timer ended": "Timer abgelaufen",
  "Before rewind": "Vor dem Zurückspulen",
  "Queue cleared": "Warteschlange geleert",
  "Removed from queue": "Aus der Warteschlange entfernt",
  "Undo": "Rückgängig",
  "Bookmarks saved locally. Refresh to retry.": "Lesezeichen lokal gespeichert. Zum Abgleich aktualisieren.",
  "Pin download": "Download anheften",
  "Unpin download": "Download lösen",
  "Waiting for Wi-Fi": "Warte auf WLAN",
  "Waiting for charging": "Warte auf Stromversorgung",
  "Retrying download…": "Erneuter Downloadversuch…",
  "Resume downloads": "Downloads fortsetzen",
  "Pause after current file": "Nach dieser Datei pausieren",

  "Audio output": "Audioausgabe",
  "Windows default": "Windows-Standard",
  "Device unavailable. Using Windows default.": "Gerät nicht verfügbar. Windows-Standard wird verwendet.",
  "To list speakers, WebView2 may need microphone access. The app closes the microphone immediately.": "WebView2 benötigt eventuell Mikrofonzugriff, um Lautsprecher aufzulisten. Die App schließt das Mikrofon sofort wieder.",
  "Allow microphone access to list devices": "Mikrofonzugriff für Geräteliste erlauben",
  "Could not list audio devices.": "Audiogeräte konnten nicht geladen werden.",
  Updates: "Updates",
  "Checking…": "Suche läuft…",
  "Sonora is up to date.": "Sonora ist aktuell.",
  "No public release available.": "Keine öffentliche Version verfügbar.",
  "Could not check for updates.": "Suche nach Updates fehlgeschlagen.",
  "Could not open the browser.": "Browser konnte nicht geöffnet werden.",
  Dismiss: "Schließen",
  "Downloading update…": "Update wird geladen…",
  "Opening Android installer…": "Android-Installation wird geöffnet…",
  "Restarting Sonora…": "Sonora wird neu gestartet…",
  "Update verification failed. Nothing was installed.":
    "Update-Prüfung fehlgeschlagen. Es wurde nichts installiert.",
  "Allow installs from Sonora, then try again.":
    "Erlaube Installationen aus Sonora und versuche es erneut.",
  "Update installed. Please reopen Sonora.":
    "Update installiert. Bitte öffne Sonora erneut.",
  "Check free space and folder permissions, then try again.":
    "Prüfe Speicherplatz und Schreibrechte und versuche es erneut.",
  "Could not start the installer.":
    "Installation konnte nicht gestartet werden.",
  "Download failed. Please try again.":
    "Download fehlgeschlagen. Bitte versuche es erneut.",
  "Download in Sonora, then confirm installation in Android.":
    "Lade das Update in Sonora herunter und bestätige die Installation in Android.",
  "Sonora will save your place, update and restart.":
    "Sonora speichert deinen Fortschritt, installiert das Update und startet neu.",
  "Install update": "Update installieren",
  "Update and restart": "Aktualisieren und neu starten",
  "Download update": "Update laden",
  Portable: "Portabel",
  Later: "Später",
  "Check GitHub at startup": "Beim Start auf GitHub nach Updates suchen",
  "Check now": "Jetzt prüfen",
  "Favorites could not sync. Refresh to retry.":
    "Favoriten konnten nicht synchronisiert werden. Zum Wiederholen aktualisieren.",
  "About Sonora": "Über Sonora",
  "Original development by Leine97": "Ursprünglich entwickelt von Leine97",
  "Source code": "Quellcode",
  "Third-party notices": "Lizenzen Dritter",
  "Copyright and attribution": "Urheberrecht und Namensnennung",
  "Open this link in your browser": "Öffne diesen Link im Browser",
  "Could not load document.": "Dokument konnte nicht geladen werden.",
  "You may redistribute and modify Sonora under GNU GPL version 3. It comes without warranty.":
    "Du darfst Sonora unter der GNU GPL Version 3 weitergeben und verändern. Sonora wird ohne Gewährleistung bereitgestellt.",
  "Remove from In Progress": "Aus „Angefangen“ entfernen",
  "Mark as listened": "Als gehört markieren",
  "Mark as unplayed": "Als ungehört markieren",
  "Reset listening progress?": "Hörfortschritt zurücksetzen?",
  "This clears your saved position and marks this title as unplayed. Your bookmarks and downloads stay.":
    "Die gespeicherte Position wird gelöscht und der Titel als ungehört markiert. Lesezeichen und Downloads bleiben erhalten.",
  "Removed from In Progress. Your place is saved.":
    "Aus „Angefangen“ entfernt. Deine Position bleibt gespeichert.",
  "Progress reset": "Hörfortschritt zurückgesetzt",
  "Marked as listened": "Als gehört markiert",
  "Refresh the library and try again.":
    "Aktualisiere die Bibliothek und versuche es erneut.",
  More: "Mehr",
  "Now playing": "Aktuelle Wiedergabe",
  Details: "Details",
  "Play saved": "Gespeicherten Titel abspielen",
  Podcasts: "Podcasts",
  cover: "Cover",
  Language: "Sprache",
  "Media type":"Medientyp",
  "All audiobooks":"Alle Hörbücher",
  "All books":"Alle Bücher",
  "Reading stats":"Lesestatistik",
  "Search ebooks, authors, series…":"E-Books, Autoren, Serien suchen…",
  Notebook:"Notizbuch",
  Ebooks: "E-Books",
  Read: "Lesen",
  Home: "Startseite",
  Library: "Bibliothek",
  Audiobooks: "Hörbücher",
  Series: "Serien",
  Collections: "Sammlungen",
  Playlists: "Wiedergabelisten",
  Authors: "Autoren",
  Narrators: "Sprecher",
  Genres: "Genres",
  Favorites: "Favoriten",
  History: "Verlauf",
  Bookmarks: "Lesezeichen",
  EXPLORE: "ENTDECKEN",
  "YOUR SHELF": "MEIN REGAL",
  "In progress": "Angefangen",
  "Recently added": "Zuletzt hinzugefügt",
  "From your library": "Aus deiner Bibliothek",
  "CONTINUE LISTENING": "WEITERHÖREN",
  "RECENTLY ADDED": "ZULETZT HINZUGEFÜGT",
  "PODCAST EPISODE": "PODCAST-FOLGE",
  AUDIOBOOK: "HÖRBUCH",
  "Show all": "Alle anzeigen",
  "Show more": "Mehr anzeigen",
  Search: "Suche",
  "Search titles, authors, series…": "Titel, Autoren, Serien suchen…",
  "Clear search": "Suche löschen",
  "Refresh library": "Bibliothek aktualisieren",
  "Go back": "Zurück",
  All: "Alle",
  Unplayed: "Ungehört",
  Finished: "Beendet",
  Default: "Standard",
  Title: "Titel",
  Author: "Autor",
  Newest: "Neueste",
  Duration: "Dauer",
  Progress: "Fortschritt",
  Sort: "Sortierung",
  "Sort and filter": "Sortieren und filtern",
  Done: "Fertig",
  Reset: "Zurücksetzen",
  "Change layout": "Ansicht wechseln",
  title: "Titel",
  titles: "Titel",
  episodes: "Folgen",
  left: "übrig",
  "Read by": "Gelesen von",
  "Unknown author": "Unbekannter Autor",
  Settings: "Einstellungen",
  Playback: "Wiedergabe",
  "Playback speed": "Wiedergabegeschwindigkeit",
  "Skip back": "Zurückspringen",
  "Skip forward": "Vorspringen",
  seconds: "Sekunden",
  "Keyboard shortcuts": "Tastenkürzel",
  "Play or pause": "Wiedergabe oder Pause",
  "Skip back or forward": "Zurück oder vor",
  "Search library": "Bibliothek durchsuchen",
  "Close or go back": "Schließen oder zurück",
  Space: "Leertaste",
  Ctrl: "Strg",
  "Ctrl K": "Strg K",
  "Sign out": "Abmelden",
  "Exit preview": "Vorschau verlassen",
  Preview: "Vorschau",
  "Sample library": "Beispielbibliothek",
  "Local preview": "Lokale Vorschau",
  Play: "Abspielen",
  Pause: "Pause",
  "Play again": "Erneut abspielen",
  Resume: "Weiterhören",
  "Play all": "Alle abspielen",
  "No audio": "Keine Audiodatei",
  Queue: "Warteschlange",
  "Add to queue": "Zur Warteschlange hinzufügen",
  "Add all to queue": "Alle zur Warteschlange hinzufügen",
  "Clear queue": "Warteschlange leeren",
  "Move up": "Nach oben",
  Remove: "Entfernen",
  "Add a title or use Play all to build your queue.":
    "Füge einen Titel hinzu oder wähle „Alle abspielen“.",
  "Add to favorites": "Zu Favoriten hinzufügen",
  "Remove from favorites": "Aus Favoriten entfernen",
  "Mark finished": "Als beendet markieren",
  "Reset progress": "Fortschritt zurücksetzen",
  "Delete bookmark": "Lesezeichen löschen",
  "Bookmark saved": "Lesezeichen gespeichert",
  "Bookmark removed": "Lesezeichen entfernt",
  "Bookmark name": "Name des Lesezeichens",
  "Save at": "Speichern bei",
  Chapters: "Kapitel",
  Chapter: "Kapitel",
  "Previous chapter": "Vorheriges Kapitel",
  "Next chapter or title": "Nächstes Kapitel oder nächster Titel",
  "End of chapter": "Kapitelende",
  Close: "Schließen",
  "Turn off": "Ausschalten",
  "Sleep timer": "Einschlaftimer",
  minutes: "Minuten",
  "Nothing playing": "Keine Wiedergabe",
  Volume: "Lautstärke",
  "Mute or unmute": "Ton ein- oder ausschalten",
  Seek: "Wiedergabeposition",
  Back: "Zurück",
  Forward: "Vor",
  "Expand artwork": "Cover vergrößern",
  "Collapse artwork": "Cover verkleinern",
  "Close artwork": "Cover schließen",
  "Now playing artwork": "Aktuelles Cover",
  "Mini player": "Miniplayer",
  "Full player": "Großer Player",
  "Offline · Reconnect": "Offline · Neu verbinden",
  Downloads: "Downloads",
  Download: "Herunterladen",
  "Download full book": "Ganzes Hörbuch herunterladen",
  "Download full episode": "Ganze Folge herunterladen",
  "View downloads": "Downloads anzeigen",
  "Next 5 chapters": "Nächste 5 Kapitel",
  "Download next 5 chapters": "Nächste 5 Kapitel herunterladen",
  "Downloading…": "Wird heruntergeladen…",
  Downloaded: "Heruntergeladen",
  "Preparing download…": "Download wird vorbereitet…",
  "Download queued": "Download eingereiht",
  "Already saved": "Bereits gespeichert",
  "Files already saved or queued":
    "Dateien bereits gespeichert oder eingereiht",
  "Automatic downloads": "Automatische Downloads",
  Off: "Aus",
  "Current and next file": "Aktuelle und nächste Datei",
  "Stay five chapters ahead": "Fünf Kapitel im Voraus laden",
  "Entire title on play": "Beim Abspielen alles laden",
  "Preload the next queued title":
    "Nächsten Titel in der Warteschlange vorladen",
  "Queue preload saves the opening or resume section and five chapters ahead. Files stay on this device until you remove them. A single-file book downloads in full.":
    "Sonora lädt ab dem Anfang oder der letzten Hörposition fünf Kapitel im Voraus. Die Dateien bleiben auf diesem Gerät, bis du sie entfernst. Hörbücher aus einer einzigen Datei werden komplett geladen.",
  "One audio file covers the whole title.":
    "Der gesamte Titel ist in einer Datei enthalten.",
  "On this device": "Auf diesem Gerät",
  "Cancel all": "Alle abbrechen",
  of: "von",
  files: "Dateien",
  "files left": "Dateien ausstehend",
  "Open a title to save it here. Enable automatic downloads in Settings to keep upcoming chapters ready.":
    "Öffne einen Titel, um ihn hier zu speichern. Aktiviere in den Einstellungen automatische Downloads, um die nächsten Kapitel vorzuladen.",
  Waiting: "Warten",
  "Finish download": "Download abschließen",
  Keep: "Behalten",
  "Stop and remove": "Stoppen und entfernen",
  "Remove files": "Dateien entfernen",
  "Stop playback and remove from this device":
    "Wiedergabe stoppen und vom Gerät entfernen",
  "Remove from this device": "Von diesem Gerät entfernen",
  "Listening ahead": "Vorausladen",
  "Folder changed. Some old files were still in use and could not be removed.":
    "Ordner geändert. Einige alte Dateien waren noch in Verwendung und konnten nicht entfernt werden.",
  "Download folder updated.": "Downloadordner aktualisiert.",
  "Download folder": "Downloadordner",
  "Checking folder…": "Ordner wird geprüft…",
  "free ·": "frei ·",
  saved: "gespeichert",
  "Finish or cancel your downloads before switching folders.":
    "Beende die Downloads oder brich sie ab, bevor du den Ordner wechselst.",
  "Move saved audio to this folder? Playback will stop. Keep Sonora open while the files move.":
    "Gespeicherte Audiodateien in diesen Ordner verschieben? Die Wiedergabe wird gestoppt. Lass Sonora währenddessen geöffnet.",
  "Moving…": "Wird verschoben…",
  "Use this folder": "Diesen Ordner verwenden",
  Cancel: "Abbrechen",
  "Change folder": "Ordner ändern",
  "Restore default": "Standard wiederherstellen",
  "Reconnect to download more titles.":
    "Verbinde dich erneut, um weitere Titel herunterzuladen.",
  "This account does not have permission to download audio.":
    "Dieses Konto darf keine Audiodateien herunterladen.",
  "Server management": "Serververwaltung",
  General: "Allgemein",
  Libraries: "Bibliotheken",
  Users: "Benutzer",
  "API keys": "API-Schlüssel",
  "Listening sessions": "Hörsitzungen",
  Backups: "Sicherungen",
  "Server logs": "Serverprotokolle",
  Notifications: "Benachrichtigungen",
  Email: "E-Mail",
  "Metadata tools": "Metadatenwerkzeuge",
  "RSS feeds": "RSS-Feeds",
  Authentication: "Authentifizierung",
  "Backup requested. Check Backups for the result.":
    "Sicherung angefordert. Das Ergebnis findest du unter Sicherungen.",
  "Scan requested. Refresh your library when the scan finishes.":
    "Scan angefordert. Aktualisiere die Bibliothek, sobald der Scan fertig ist.",
  Refresh: "Aktualisieren",
  "Open sessions": "Offene Sitzungen",
  "Server console": "Serverkonsole",
  "Web client version": "Webclient-Version",
  "Auto-detect": "Automatisch erkennen",
  "Current · /settings": "Aktuell · /settings",
  "Classic · /config": "Klassisch · /config",
  "The console opens in your browser. You may need to sign in again.":
    "Die Konsole öffnet sich im Browser. Eventuell musst du dich erneut anmelden.",
  "Open the full Audiobookshelf console in a private Sonora window. Your server controls which actions are available.":
    "Öffne die vollständige Audiobookshelf-Konsole in einem privaten Sonora-Fenster. Dein Server legt fest, welche Aktionen verfügbar sind.",
  "Quick actions": "Schnellaktionen",
  "Scan library": "Bibliothek scannen",
  "Server backup": "Serversicherung",
  "Create backup": "Sicherung erstellen",
  Accounts: "Konten",
  "Find a user": "Benutzer suchen",
  Active: "Aktiv",
  Disabled: "Deaktiviert",
  "Manage users": "Benutzer verwalten",
  "YOUR AUDIOBOOKSHELF PLAYER": "DEIN AUDIOBOOKSHELF-PLAYER",
  "Find your place.": "Deine Hörbücher.",
  "Press play.": "Einfach loshören.",
  "Books, podcasts and playlists, all in one place.":
    "Bücher, Podcasts und Wiedergabelisten an einem Ort.",
  "Connect to your server": "Mit dem Server verbinden",
  "Sign in with your Audiobookshelf account.":
    "Melde dich mit deinem Audiobookshelf-Konto an.",
  "Server URL": "Serveradresse",
  "HTTP sends your password unencrypted. Use HTTPS outside a trusted local network.":
    "HTTP überträgt dein Passwort unverschlüsselt. Verwende außerhalb eines vertrauenswürdigen lokalen Netzwerks HTTPS.",
  Username: "Benutzername",
  Password: "Passwort",
  "Remember me on this device": "Auf diesem Gerät angemeldet bleiben",
  "Connecting…": "Verbindung wird hergestellt…",
  "Sign in": "Anmelden",
  "Explore the sample library": "Beispielbibliothek ansehen",
  "No libraries are available to this account.":
    "Für dieses Konto sind keine Bibliotheken verfügbar.",
  "Loading your library…": "Bibliothek wird geladen…",
  "Could not load this library. Try refreshing.":
    "Die Bibliothek konnte nicht geladen werden. Versuche sie zu aktualisieren.",
  "Retry chapter and download details":
    "Kapitel und Downloadinfos erneut laden",
  "Loading chapters…": "Kapitel werden geladen…",
  "This library is empty.": "Diese Bibliothek ist leer.",
  "No matching titles or lists in this library.":
    "Keine passenden Titel oder Listen in dieser Bibliothek.",
  "Retry loading": "Erneut laden",
  Loading: "Laden",
  "Cancel active downloads first.": "Brich zuerst laufende Downloads ab.",
  "Audio files changed. Remove the old download first.":
    "Audiodateien geändert. Entferne zuerst den alten Download.",
  "Offline progress is saved. Refresh to retry syncing.":
    "Offline-Fortschritt gespeichert. Aktualisiere zum erneuten Synchronisieren.",
  "Could not preload this title.":
    "Dieser Titel konnte nicht vorgeladen werden.",
  "Could not preload the next title.":
    "Der nächste Titel konnte nicht vorgeladen werden.",
  "This part is unavailable offline or the codec needs server transcoding.":
    "Dieser Abschnitt ist offline nicht verfügbar oder muss vom Server konvertiert werden.",
  "Cannot play this audio. Check the server connection and codec support.":
    "Wiedergabe fehlgeschlagen. Prüfe Serververbindung und Codec-Unterstützung.",
  "Progress sync failed.": "Fortschritt konnte nicht synchronisiert werden.",
  "This part is not downloaded. Open Downloads and play a saved section.":
    "Dieser Abschnitt ist nicht heruntergeladen. Wähle einen gespeicherten Abschnitt unter Downloads.",
  "Back online": "Wieder online",
  "Could not save listening history.":
    "Der Hörverlauf konnte nicht gespeichert werden.",
  "Listening saved on this device. Sonora will retry automatically.":
    "Hörverlauf auf diesem Gerät gespeichert. Sonora versucht es automatisch erneut.",
  "Connection interrupted. Tap Play to reconnect.":
    "Verbindung unterbrochen. Tippe auf Wiedergabe, um die Verbindung wiederherzustellen.",
  "Android playback is unavailable. Tap Play to retry.":
    "Android-Wiedergabe nicht verfügbar. Tippe auf Wiedergabe, um es erneut zu versuchen.",
  "Playing from downloads. Sonora will sync automatically.":
    "Lokale Wiedergabe. Sonora synchronisiert automatisch.",
  "No playable tracks found.": "Keine abspielbaren Dateien gefunden.",
  "This section has not been downloaded yet.":
    "Dieser Abschnitt wurde noch nicht heruntergeladen.",
  "Server transcoding failed.": "Konvertierung auf dem Server fehlgeschlagen.",
  "Sign in again or check your credentials.":
    "Melde dich erneut an oder überprüfe deine Zugangsdaten.",
  "Please sign in.": "Bitte anmelden.",
  "This account no longer has administrator access.":
    "Dieses Konto hat keine Administratorrechte mehr.",
  "Downloads are disabled for this account.":
    "Downloads sind für dieses Konto deaktiviert.",
  "Not enough disk space. Choose a different download folder in Settings.":
    "Nicht genügend Speicherplatz. Wähle in den Einstellungen einen anderen Downloadordner.",
};
let language = localStorage.getItem("language") === "de" ? "de" : "en";
document.documentElement.lang = language;
const listeners = new Set<() => void>();
export function setLanguage(next: string) {
  language = next === "de" ? "de" : "en";
  document.documentElement.lang = language;
  localStorage.setItem("language", language);
  listeners.forEach((fn) => fn());
}
export function useLanguage() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => language,
  );
}
export function german() {
  return language === "de";
}
export function tr(key: string) {
  if (!german()) return key;
  if (Object.hasOwn(de, key)) return de[key];
  for (const message of [
    "Progress sync failed.",
    "Server transcoding failed.",
  ]) {
    if (key.startsWith(message + " "))
      return de[message] + key.slice(message.length);
  }
  return key;
}
