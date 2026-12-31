import { useEffect, useMemo, useState } from "react";
import type { Location, View, Toc } from "foliate-js/view.js";
import { t } from "./bookStore";

// Count content in spine order, independent of screen size and font settings.
export function countWords(text: string) {
  return (
    text.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu,
    )?.length ?? 0
  );
}
// Adjacent paragraphs have no separator in textContent. Index the blocks once,
// then count only the partial block when a page moves.
const documents = new WeakMap<
  Document,
  { offsets: WeakMap<Node, number>; total: number }
>();
function measure(doc: Document) {
  const cached = documents.get(doc);
  if (cached) return cached;
  const offsets = new WeakMap<Node, number>();
  let total = 0;
  function visit(n: Node) {
    offsets.set(n, total);
    if (n.nodeType === 3) {
      total += countWords(n.textContent || "");
      return;
    }
    if (n.nodeType === 1 && (n as Element).matches("script,style,[hidden]"))
      return;
    n.childNodes.forEach(visit);
  }
  visit(doc.body);
  const result = { offsets, total };
  documents.set(doc, result);
  return result;
}
function before(doc: Document, node: Node, offset: number) {
  const { offsets, total } = measure(doc);
  if (node.nodeType === 3)
    return (
      (offsets.get(node) || 0) +
      countWords(node.textContent?.slice(0, offset) || "")
    );
  if (offset === 0) return offsets.get(node) || 0;
  if (node.childNodes[offset]) return offsets.get(node.childNodes[offset]) || 0;
  let next: Node | null = node;
  while (next && next !== doc.body && !next.nextSibling) next = next.parentNode;
  return next?.nextSibling ? (offsets.get(next.nextSibling) ?? total) : total;
}
type Index = { starts: number[]; chapters: number[]; total: number };
async function indexBook(v: View, signal: AbortSignal) {
  const anchors = new Map<number, ((doc: Document) => Range | Element)[]>();
  function walk(toc: Toc[]) {
    for (const item of toc) {
      const target = item.href ? v.resolveNavigation(item.href) : null;
      if (target && typeof target.anchor === "function") {
        const list = anchors.get(target.index) || [];
        list.push(target.anchor);
        anchors.set(target.index, list);
      }
      if (item.subitems) walk(item.subitems);
    }
  }
  walk(v.book.toc || []);
  const starts: number[] = [],
    chapters: number[] = [];
  let total = 0;
  for (const [i, s] of v.book.sections.entries()) {
    if (signal.aborted) return;
    starts.push(total);
    if (s.linear === "no") continue;
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 12));
    if (signal.aborted) return;
    const doc = await s.createDocument?.();
    if (!doc?.body) return;
    doc.body
      .querySelectorAll("script,style,[hidden]")
      .forEach((n) => n.remove());
    for (const resolve of anchors.get(i) || []) {
      const el = resolve(doc);
      if (!el) chapters.push(total);
      else if (
        typeof el === "object" &&
        "nodeType" in el &&
        doc.body.contains(el)
      )
        chapters.push(total + before(doc, el, 0));
    }
    total += measure(doc).total;
  }
  if (!total) return;
  return { starts, chapters: chapters.sort((a, b) => a - b), total };
}
export function useReadingProgress(
  v: View | null,
  loc: Location | undefined,
  fixed: boolean,
  pace: number,
) {
  const [index, set] = useState<Index>();
  const ready = !!loc && !fixed;
  useEffect(() => {
    if (!v || !ready) return;
    const control = new AbortController();
    void indexBook(v, control.signal)
      .then((result) => {
        if (!control.signal.aborted) set(result);
      })
      .catch(() => {});
    return () => control.abort();
  }, [v, ready]);
  return useMemo(() => {
    if (!index || !loc?.range) return;
    const { startContainer: node, startOffset } = loc.range;
    const doc = node.ownerDocument;
    if (!doc?.body?.contains(node)) return;
    const i = loc.section.current;
    const pos = Math.min(
      index.total,
      index.starts[i] + before(doc, node, startOffset),
    );
    const end =
      index.chapters.find((n) => n > pos) ??
      (index.chapters.length
        ? index.total
        : (index.starts[i + 1] ?? index.total));
    const pages = Math.ceil(index.total / 250);
    return {
      page: Math.min(pages, 1 + Math.floor(pos / 250)),
      pages,
      chapter: Math.ceil((end - pos) / pace),
      book: Math.ceil((index.total - pos) / pace),
    };
  }, [index, loc, pace]);
}
export function remaining(minutes: number, chapter: boolean) {
  const suffix = chapter
    ? t(" in chapter", " im Kapitel")
    : t(" in book", " im Buch");
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  return (
    (h ? h + " h" + (m ? " " + m + " min" : "") : Math.max(1, m) + " min") +
    suffix
  );
}
