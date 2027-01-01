// Build-time only: render the same generated covers as the React preview.
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as lucide from "lucide-react";
const dir = "native/assets/";
mkdirSync(dir, { recursive: true });
const source = readFileSync("src/library.ts", "utf8");
const titles = JSON.parse(
  source
    .split("const titles = ")[1]
    .split(";")[0]
    .replace(/,\s*\]/g, "]"),
);
const duration = JSON.parse(readFileSync("src/durations.json", "utf8"));
titles.push(["The last train", "Sonora"]);
writeFileSync(
  dir + "samples.json",
  JSON.stringify(
    titles.map(([title, author], i) => ({
      title,
      author,
      duration: duration[i] || 0,
    })),
  ),
);
const icons =
  "House LibraryBig Layers3 GalleryVerticalEnd ListMusic Users Mic Tags Heart History ChartColumn Bookmark BookOpen ArrowDownToLine ChevronLeft ChevronRight Search RefreshCw Settings2 AudioLines Play Pause SkipBack SkipForward RotateCcw RotateCw Timer ListOrdered Volume2 VolumeX X Plus Check EyeOff CircleCheck CalendarDays Plane HardDrive KeyRound DatabaseBackup Bell Mail Globe Info ShieldCheck LogOut ChevronDown Keyboard ExternalLink NotebookPen PanelsTopLeft Podcast ListPlus ArrowUp Pencil Trash2 Headphones Ellipsis Maximize2 Minimize2 FolderOpen List LayoutGrid ArrowLeft".split(
    " ",
  );
for (const name of icons) {
  const filled = ["Play", "Pause", "SkipBack", "SkipForward"].includes(name);
  const svg = renderToStaticMarkup(
    React.createElement(lucide[name], {
      size: 24,
      color: "#ffffff",
      strokeWidth: 1.75,
      fill: filled ? "#ffffff" : "none",
    }),
  );
  writeFileSync(dir + name + ".svg", svg);
}
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 520, height: 520 } });
  await page.addStyleTag({
    content:
      readFileSync("src/style.css", "utf8") +
      "body{margin:0;background:transparent}.cover{width:512px;border-radius:20px}",
  });
  // Use the shipping CSS to render reusable backgrounds without book metadata.
  for (let i = 0; i < 9; i++) {
    await page.setContent(
      '<div class="cover art' + i + '"><i></i><em></em></div>',
    );
    await page.addStyleTag({
      content:
        readFileSync("src/style.css", "utf8") +
        "body{margin:0;background:transparent}.cover{width:320px;border-radius:0}",
    });
    await page.locator(".cover").screenshot({ path: dir + "art" + i + ".png" });
  }
  await page.addStyleTag({ content: ".cover{width:512px;border-radius:20px}" });
  for (const [i, [title, author]] of titles.entries()) {
    await page.evaluate(
      ([i, title, author]) => {
        const cover = document.createElement("div");
        cover.className = "cover art" + (i % 9);
        for (const [tag, text] of [
          ["small", author],
          ["strong", title],
          ["i", ""],
          ["em", ""],
        ]) {
          const item = document.createElement(tag);
          item.textContent = text;
          cover.append(item);
        }
        document.body.replaceChildren(cover);
      },
      [i, title, author],
    );
    await page
      .locator(".cover")
      .screenshot({ path: dir + i + ".png", omitBackground: true });
  }
} finally {
  await browser.close();
}

import ts from "typescript";
const sourceFile = ts.createSourceFile(
  "i18n.ts",
  readFileSync("src/i18n.ts", "utf8"),
  ts.ScriptTarget.Latest,
);
const translations = {};
for (const statement of sourceFile.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const d of statement.declarationList.declarations) {
    if (d.name.text === "de")
      for (const entry of d.initializer.properties) {
        if (entry.name && ts.isStringLiteral(entry.initializer))
          translations[entry.name.text] = entry.initializer.text;
      }
  }
}
Object.assign(translations, {
  "Show chapter progress": "Kapitelfortschritt anzeigen",
  "Audio output": "Audioausgabe",
  "System default": "Systemstandard",
  "Play next book in series": "Nächstes Buch der Serie abspielen",
  "Smart rewind": "Automatisch zurückspringen",
  "After 30 seconds paused": "Nach 30 Sekunden Pause",
  "Skip forward": "Vorspringen",
  "Voice clarity": "Sprachverständlichkeit",
  "Volume boost": "Lautstärke verstärken",
  Choose: "Auswählen",
  "Download limit": "Speicherlimit",
  "Daily average": "Tagesdurchschnitt",
  "Current streak": "Tage in Folge",
  "Active days": "Aktive Tage",
  "Best day": "Bester Tag",
  "Year in review unavailable.": "Jahresrückblick nicht verfügbar.",
  Sessions: "Sitzungen",
  "Books finished": "Bücher beendet",
  "Top author": "Meistgehörter Autor",
  "Top genre": "Meistgehörtes Genre",
  "Top narrator": "Meistgehörter Sprecher",
  "Last 365 days": "Letzte 365 Tage",
  active: "aktiv",
  "Recent sessions": "Letzte Sitzungen",
  "Show less": "Weniger",
  "Most listened · All time": "Meistgehört · Insgesamt",
  "No listening sessions yet.": "Noch keine Hörsitzungen.",
  "Open a book to create a collection on this device.":
    "Öffne ein Buch, um eine lokale Sammlung zu erstellen.",
  "Most listened": "Am meisten gehört",
  "Last 7 days": "Letzte 7 Tage",
  "Travel mode": "Reisemodus",
  "Only play downloads": "Nur Downloads abspielen",
  "Open a local book": "Lokales Buch öffnen",
  Open: "Öffnen",
  "Cancel download": "Download abbrechen",
  "Automatic update checks": "Automatische Updatesuche",
  On: "Ein",
  Off: "Aus",
  Check: "Prüfen",
  "Full book": "Ganzes Buch",
  "5 chapters": "5 Kapitel",
  "Keyboard shortcuts": "Tastenkürzel",
  "Play / pause": "Abspielen / Pause",
  "Skip back / forward": "Zurück / vor",
  "Show all": "Alle anzeigen",
  "More options": "Weitere Optionen",
  "CONTINUE LISTENING": "WEITERHÖREN",
  "CONTINUE READING": "WEITERLESEN",
  AUDIOBOOK: "HÖRBUCH",
  Read: "Lesen",
  "Mark as listened": "Als gehört markieren",
  "Remove from in progress": "Aus „Angefangen“ entfernen",
  "Keep position": "Position behalten",
  "Remove download": "Download löschen",
  "Last 30 days": "Letzte 30 Tage",
  "All libraries": "Alle Bibliotheken",
  Confirm: "Bestätigen",
  Remove: "Entfernen",
  "Download and restart": "Herunterladen und neu starten",
  "Update available": "Update verfügbar",
  "Open server console": "Serverkonsole öffnen",
  "Scan library": "Bibliothek scannen",
  "Confirm backup": "Sicherung bestätigen",
  "Confirm scan": "Scan bestätigen",
  "No titles here yet.": "Noch keine Titel vorhanden.",
  "Previous page": "Vorherige Seite",
  "Next page": "Nächste Seite",
  "Choose folder": "Ordner wählen",
  "Chapters load during playback": "Kapitel werden beim Abspielen geladen",
  "Reset progress": "Fortschritt zurücksetzen",
  "Delete bookmark": "Lesezeichen löschen",
  "Save bookmark": "Lesezeichen speichern",
  "Added to queue": "Zur Warteschlange hinzugefügt",
  "Remove from queue": "Aus der Warteschlange entfernen",
  "Read ebook": "E-Book lesen",
  "Sign in": "Anmelden",
  "Server URL": "Serveradresse",
  Username: "Benutzername",
  Password: "Passwort",
  "Sample library": "Beispielbibliothek",
  "Connect to Audiobookshelf": "Mit Audiobookshelf verbinden",
  "Extend by 5 minutes": "Um 5 Minuten verlängern",
  "Turn off": "Ausschalten",
  "End of chapter": "Kapitelende",
  "Open local book": "Lokales Buch öffnen",
  "Timer settings": "Timer-Einstellungen",
  "Default minutes": "Standarddauer (Min.)",
  "Fade out": "Ausblenden",
  "Restart if resumed within 90s": "Bei Fortsetzung in 90 s neu starten",
  "Start automatically at bedtime": "Zur Schlafenszeit starten",
  From: "Von",
  Until: "Bis",
  "Check for updates": "Nach Updates suchen",
  "EPUB, PDF or CBZ": "EPUB, PDF oder CBZ",
  Slower: "Langsamer",
  Faster: "Schneller",
  Series: "Serien",
});
Object.assign(translations, {
  "Download rules": "Downloadregeln",
  "Retry failed transfers": "Fehlversuche wiederholen",
  "Remove finished auto-downloads": "Beendete Auto-Downloads löschen",
  "Pinned and manually saved books stay on this device.":
    "Angeheftete und manuell gespeicherte Bücher bleiben auf diesem Gerät.",
  "Queue preload saves the opening or resume section and up to five chapters ahead. Files stay on this device until you remove them or enable automatic cleanup.":
    "Die Warteschlange lädt ab dem Start oder deiner letzten Position bis zu fünf Kapitel voraus. Dateien bleiben gespeichert, bis du sie löschst oder die automatische Bereinigung aktivierst.",
  Series: "Serien",
  "Download remaining": "Rest herunterladen",
  "Continue series": "Serie fortsetzen",
  "Missing from this shelf": "Fehlt in diesem Regal",
  "Up next": "Als Nächstes",
  "After ": "Nach ",
  " chapters": " Kapiteln",
  Select: "Auswählen",
  "Storage limit": "Speicherlimit",
  "Preload the next queued title":
    "Nächsten Titel in der Warteschlange vorladen",
  "Current and next five chapters": "Aktuelles und fünf weitere Kapitel",
  "Voice clarity": "Sprachverständlichkeit",
  "Volume boost": "Verstärkung",
  "Show chapter progress": "Kapitelfortschritt anzeigen",
  "Audio enhancements": "Audioverbesserungen",
  "Default minutes": "Standarddauer (Min.)",
  "Fade out": "Ausblenden",
  "Restart if resumed within 90s":
    "Bei Fortsetzung innerhalb von 90 s neu starten",
  "Start automatically at bedtime": "Zur Schlafenszeit automatisch starten",
  "Rewind when resuming": "Beim Fortsetzen zurückspulen",
  "Paused for 30s – 5m": "Pause von 30 s bis 5 min",
  "5 minutes – 1 hour": "5 Minuten bis 1 Stunde",
  "Over an hour": "Ab einer Stunde",
  "Pack your current book, queue and next volumes for offline listening. Single-file books download in full.":
    "Aktuelles Hörbuch, Warteschlange und Folgebände offline speichern. Einzeldateien werden komplett geladen.",
  "Add more to the queue to cover the full trip.":
    "Für die gesamte Reise weitere Titel zur Warteschlange hinzufügen.",
  "Download for trip": "Für die Reise laden",
  "Finish download": "Download abschließen",
  "On this device": "Auf diesem Gerät",
  "Listening ahead": "Vorausladen",
  "Pin download": "Download anheften",
  "Unpin download": "Download lösen",
  "Year in review": "Jahresrückblick",
  "Days listened": "Hörtage",
  "Minutes listened": "Gehörte Minuten",
  "Items listened to": "Gehörte Titel",
  Notebook: "Notizbuch",
  "Copy as Markdown": "Als Markdown kopieren",
  "Your bookmarks and highlights will appear here.":
    "Hier erscheinen deine Lesezeichen und Markierungen.",
  "Collections on this device": "Sammlungen auf diesem Gerät",
  "New collection": "Neue Sammlung",
  "Mark unread": "Als ungelesen markieren",
  "Mark as read": "Als gelesen markieren",
  "No books here yet.": "Noch keine Bücher vorhanden.",
  "No books found.": "Keine Bücher gefunden.",
  "Last read": "Zuletzt gelesen",
  "All books": "Alle Bücher",
  "Next in your series": "Weiter in deiner Serie",
  "Series order": "Bandreihenfolge",
  "Shelf order": "Regalreihenfolge",
  "Continue reading": "Weiterlesen",
  "Search books, authors, series…": "Bücher, Autoren, Serien suchen…",
});
for (const n of [5, 10, 15, 20, 30, 45, 60])
  translations[n + " seconds"] = n + " Sekunden";
writeFileSync(dir + "de.json", JSON.stringify(translations));

const waves = Array.from({ length: 37 }, (_, i) => {
  const height = 15 + Math.abs(Math.cos(i * 0.32) * Math.sin(i * 0.86)) * 155;
  return (
    '<rect x="' +
    (i * 19.5 - 11) +
    '" y="' +
    (150 - height / 2) +
    '" width="10" height="' +
    height +
    '" rx="5" fill="url(#ink)"/>'
  );
});
writeFileSync(
  dir + "Welcome.svg",
  '<svg xmlns="http://www.w3.org/2000/svg" width="690" height="300"><defs><linearGradient id="ink" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#cafa88"/><stop offset="1" stop-color="#a7dc6d" stop-opacity=".33"/></linearGradient></defs><g transform="rotate(-9 345 150)">' +
    waves.join("") +
    "</g></svg>",
);

writeFileSync(
  dir + "Hero.svg",
  '<svg xmlns="http://www.w3.org/2000/svg" width="1063" height="315" preserveAspectRatio="none"><defs><linearGradient id="base" x1="0" x2="1" y1="0" y2=".6"><stop stop-color="#224136"/><stop offset="1" stop-color="#1a2425"/></linearGradient><radialGradient id="light" cx=".09" cy=".05" r=".89"><stop stop-color="#456b5c"/><stop offset="1" stop-color="#456b5c" stop-opacity="0"/></radialGradient></defs><rect width="1063" height="315" fill="url(#base)"/><rect width="1063" height="315" fill="url(#light)"/></svg>',
);
