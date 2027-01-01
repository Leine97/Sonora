import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { zipSync, strToU8 } from "fflate";
import Reader from "../../src/Reader";
import "@fontsource-variable/inter";
import "../../src/style.css";
import "../../src/books.css";

function sample() {
  const chapters = [
    [
      "The last train",
      "At four in the morning the sky was still the color of an unripe plum. A single light moved along the far shore. Mara watched it from the bench by the ticket office, her hands wrapped around a paper cup of tea.",
      "In the village they still called this the last train, even though it was now the only train. It left at dawn on Thursdays and came back just before dusk with two crates of bread and a sack of post.",
      "There was no station clock. In its place someone had put up a photograph of the old one, stopped at seventeen minutes past five. The picture had faded until the minute hand was barely visible.",
      "She heard the rails begin to sing. In the pocket of her coat was a ticket punched on a Thursday many years ago. She had carried it through three cities, two marriages and a winter spent learning to mend watches.",
    ],
    [
      "South",
      "The conductor knew her name. He took the ticket without a word, turned it over and punched a neat half moon beside the first one.",
      "Beyond the glass, a lighthouse leaned into the wind. The beam turned once, twice, and on the third turn she saw her sister standing on the rocks in a yellow coat.",
      "Mara pressed her palm to the cold window. For the length of one breath the train seemed to slow. Then the land gave way to a bridge and all she could see was water.",
    ],
  ];
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ),
    "package.opf": strToU8(
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The last train</dc:title><dc:identifier id="id">sonora-train</dc:identifier><dc:language>en</dc:language></metadata><manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/><item href="0.xhtml" id="a" media-type="application/xhtml+xml"/><item href="1.xhtml" id="b" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    ),
    "nav.xhtml": strToU8(
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="0.xhtml">The last train</a></li><li><a href="1.xhtml">South</a></li></ol></nav></body></html>',
    ),
  };
  chapters.forEach(
    ([heading, ...paragraphs], i) =>
      (files[i + ".xhtml"] = strToU8(
        '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>' +
          heading +
          "</title></head><body><h1>" +
          heading +
          "</h1>" +
          paragraphs.map((p) => "<p>" + p + "</p>").join("") +
          "</body></html>",
      )),
  );
  return new File([new Uint8Array(zipSync(files))], "The last train.epub", {
    type: "application/epub+zip",
  });
}
import { setLanguage } from "../../src/i18n";
let info: {
  id: string;
  title: string;
  author: string;
  account: string;
  german: boolean;
  progress: import("../../src/library").Progress;
} | null;
const session = {
  server: "",
  media: "",
  libraries: [],
  scope: "native-preview",
  offline: true,
};
function Window({ local, initial }: { local: boolean; initial?: File }) {
  const [file, set] = useState<File | undefined>(
    () => initial ?? (local ? undefined : sample()),
  );
  const [attempt, retry] = useState(0);
  const close = () => void invoke("close_reader");
  if (!file)
    return (
      <section style={{ padding: 60 }}>
        <h1>Open a book</h1>
        <p>Choose an EPUB, PDF or CBZ on this computer.</p>
        <input
          type="file"
          accept=".epub,.pdf,.cbz"
          onChange={(e) => set(e.target.files?.[0])}
        />
      </section>
    );
  return (
    <Reader
      key={attempt}
      fullFile
      localFile={file}
      onLocalMarks={
        info
          ? (marks) => {
              void invoke("reading_marks", { marks });
            }
          : undefined
      }
      onLocalPosition={
        info
          ? (location, fraction, at) => {
              void invoke("reading_position", { location, fraction, at });
            }
          : undefined
      }
      s={session}
      book={{
        Id: info?.id ?? file.name + "-" + file.size,
        progress: info?.progress,
        Name: info?.title ?? file.name.replace(/\.[^.]+$/, ""),
        format: file.name.split(".").pop()!.toLowerCase(),
        author: info?.author ?? (local ? "Local book" : "Sonora"),
        Genres: [],
        Overview: "",
        ProductionYear: "",
        DateCreated: 0,
      }}
      read={() => {}}
      close={close}
      retry={() => retry(attempt + 1)}
    />
  );
}
async function launch() {
  info = await invoke("book_info");
  if (info) {
    session.scope = info.account;
    setLanguage(info.german ? "de" : "en");
  }
  const name = await invoke<string | null>("book_name");
  const initial = name
    ? new File([await invoke<ArrayBuffer>("read_book")], name)
    : undefined;
  const local = await invoke<boolean>("pick_local");
  createRoot(document.getElementById("root")!).render(
    <Window local={local} initial={initial} />,
  );
}
launch().catch(() => {
  document.getElementById("root")!.textContent = "Unable to open the book.";
});
