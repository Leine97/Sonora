import type { View } from "foliate-js/view.js";
import { t } from "./bookStore";
import literata from "@fontsource-variable/literata/files/literata-latin-wght-normal.woff2?url";
import lora from "@fontsource-variable/lora/files/lora-latin-wght-normal.woff2?url";
import merri from "@fontsource-variable/merriweather/files/merriweather-latin-wght-normal.woff2?url";
import atkinson from "@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2?url";
import dyslexic from "@fontsource/opendyslexic/files/opendyslexic-latin-400-normal.woff2?url";

export const themes = [
  ["#faf8f2", "#25221e"],
  ["#f2dfbe", "#423222"],
  ["#202226", "#e1ded9"],
  ["#000000", "#d5d5d5"],
  ["#231b18", "#e7bd92"],
  ["#dcebd9", "#203329"],
  ["#182720", "#dbe8d9"],
  ["#ffffff", "#151515"],
  ["#e2edf2", "#26363e"],
  ["#eae4ef", "#382e40"],
];
export const cream = ["#fbefdc", "#514332"];
export const names = () => [
  t("Paper", "Papier"),
  "Sepia",
  t("Dark", "Dunkel"),
  "OLED",
  "Warm",
  t("Sage", "Salbei"),
  t("Pine", "Kiefer"),
  t("White", "Weiß"),
  t("Mist", "Nebel"),
  t("Dusk", "Flieder"),
  t("Custom", "Eigene Farben"),
  t("Cream", "Creme"),
];
export const phoneLayout = matchMedia("(max-width: 650px), (pointer: coarse) and (max-height: 520px)").matches;
export const defaults = {
  theme: 0,
  font: 0,
  size: phoneLayout ? 17 : 20,
  spacing: phoneLayout ? 1.4 : 1.6,
  margin: phoneLayout ? 18 : 36,
  columns: 2,
  scroll: false,
  justify: false,
  rtl: false,
  zoom: "fit-page",
  progressVersion: 1,
  footer: 3,
  rate: 1,
  volume: false,
  lock: false,
  paper: "#dcebd9",
  ink: "#203329",
  auto: 0,
  night: 6,
  dayStart: "07:00",
  nightStart: "20:00",
  texture: false,
  weight: 400,
  letters: 0,
  words: 0,
  paragraph: phoneLayout ? 6 : -1,
  indent: -1,
  width: 700,
  horizontal: 0,
  hyphen: true,
  decorate: false,
  cap: false,
  motion: 0,
  speed: 260,
  zone: phoneLayout ? 34 : 24,
  layoutVersion: 2,
  left: false,
  haptic: false,
  brightness: 0,
  dim: 0,
  warmth: 0,
  timeout: 0,
  edge: false,
  ruler: 0,
  rulerColor: "#98c75b",
  opacity: 22,
  focus: false,
  pace: 0,
  first: 1,
  last: 0,
  spread: 0,
  crop: false,
  contrast: 100,
  sharp: false,
  summary: false,
  fullscreen: true,
  status: 0,
  clockBesideCamera: true,
};
export type Prefs = typeof defaults;
export function palette(p: Prefs, now: Date, dark: boolean) {
  const hour = now.toTimeString().slice(0, 5);
  const night =
    p.nightStart > p.dayStart
      ? hour >= p.nightStart || hour < p.dayStart
      : hour >= p.nightStart && hour < p.dayStart;
  const i = (p.auto === 1 ? dark : p.auto === 2 && night) ? p.night : p.theme;
  if (i === 11) return cream;
  return i === 10 ? [p.paper, p.ink] : themes[i] || themes[0];
}
const sources = [literata, "", "", "", "", lora, merri, atkinson, dyslexic];
export function filterResources(v: View, font: number) {
  // Foliate resolves every @font-face before rendering, even for overridden fonts.
  const usePublisher =
    font === 4 || v.book.rendition?.layout === "pre-paginated";
  const embeddedFont =
    /^(font\/|application\/(?:x-)?(?:font-|vnd\.ms-opentype|vnd\.ms-fontobject))/i;
  v.book.transformTarget?.addEventListener("load", (e) => {
    const d = (e as CustomEvent).detail;
    if (d.isScript || (!usePublisher && embeddedFont.test(d.type)))
      d.allow = false;
  });
}
export const fontNames = () => [
  "Literata",
  "Georgia",
  "Arial",
  "Mono",
  t("Publisher", "Verlag"),
  "Lora",
  "Merriweather",
  "Atkinson Hyperlegible",
  "OpenDyslexic",
  t("Imported", "Importiert"),
];
export function style(
  v: View,
  p: Prefs,
  paper: string,
  ink: string,
  customFont: string,
) {
  const r = v.renderer;
  if (!r) return;
  if (v.book.rendition?.layout === "pre-paginated") {
    r.setAttribute("zoom", p.zoom === "height" ? "fit-page" : p.zoom);
    return;
  }
  const attr = (k: string, x: string) => {
    if (r.getAttribute(k) !== x) r.setAttribute(k, x);
  };
  attr("max-column-count", String(p.columns));
  attr("max-inline-size", p.width + "px");
  attr("margin", p.margin + "px");
  attr(
    "gap",
    (p.horizontal
      ? Math.min(36, (200 * p.horizontal) / innerWidth)
      : Math.min(16, p.margin / 4)) + "%",
  );
  attr("flow", p.scroll ? "scrolled" : "paginated");
  const url = p.font === 9 ? customFont : sources[p.font];
  const family = url
    ? "SonoraReader, Georgia, serif"
    : ["Georgia,serif", "Georgia,serif", "Arial,sans-serif", "monospace", ""][
        p.font
      ] || "";
  const css = `${url ? '@font-face{font-family:SonoraReader;src:url("' + new URL(url, location.href) + '");' + ([0, 5, 6].includes(p.font) ? "font-weight:100 900;" : "") + "}" : ""}
 html,body{touch-action:manipulation;background:${paper}!important;color:${ink}!important;font-size:${p.size}px!important}
 body,body :is(p,li,div,blockquote,span,h1,h2,h3,h4){${family ? "font-family:" + family + "!important;" : ""}color:inherit!important;background-color:transparent!important;line-height:${p.spacing}!important}
 body,p,li,blockquote{font-weight:${p.weight}!important;letter-spacing:${p.letters}em!important;word-spacing:${p.words}em!important}
 p{text-align:${p.justify ? "justify" : "start"}!important;hyphens:${p.hyphen ? "auto" : "none"}!important;${p.paragraph >= 0 ? "margin-block:" + p.paragraph + "px!important;" : ""}${p.indent >= 0 ? "text-indent:" + p.indent + "px!important;" : ""}}
 ${p.decorate ? 'h1,h2{text-align:center!important;font-variant:small-caps;letter-spacing:.04em}h1:after,h2:after{display:block;content:"✧";font-size:.65em;margin:.6em auto;opacity:.6}' : ""}
 ${p.cap ? "h1+p:first-letter,h2+p:first-letter,body>p:first-child:first-letter{float:left;font-size:3em;line-height:1;margin-right:.08em}" : ""}
 a{color:inherit!important;text-decoration:underline}::selection{background:#95cc5066}`;
  if (styles.get(r) !== css) {
    styles.set(r, css);
    r.setStyles?.(css);
  }
}
const styles = new WeakMap<HTMLElement, string>();
export function presets(): [string, Partial<Prefs>][] {
  return [
    [
      t("Classic", "Klassisch"),
      {
        theme: 11,
        size: 17,
        spacing: 1.3,
        margin: 18,
        paragraph: 10,
        justify: true,
        first: 2,
        status: 1,
      },
    ],
    [t("Comfortable", "Bequem"), { theme: 5, spacing: 1.7 }],
    [
      t("Compact", "Kompakt"),
      {
        size: 16,
        spacing: 1.3,
        margin: 18,
        horizontal: 16,
        width: 850,
        paragraph: 4,
      },
    ],
    [t("Bedtime", "Nachts"), { theme: 3, size: 23, dim: 20, warmth: 12 }],
    [
      t("Paperback", "Taschenbuch"),
      {
        theme: 1,
        font: 5,
        justify: true,
        indent: 22,
        paragraph: 0,
        decorate: true,
      },
    ],
    [t("Focus", "Fokus"), { size: 22, spacing: 1.9, ruler: 2 }],
    [
      t("Dyslexia friendly", "Lesefreundlich"),
      {
        font: 8,
        size: 21,
        spacing: 1.9,
        letters: 0.04,
        words: 0.12,
        hyphen: false,
      },
    ],
  ];
}
