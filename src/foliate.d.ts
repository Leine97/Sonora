declare module "foliate-js/view.js" {
  export type Toc = { label: string; href: string; subitems?: Toc[] | null };
  export type Location = {
    range?: Range;
    cfi: string;
    fraction: number;
    section: { current: number; total: number };
    tocItem?: Toc;
    pageItem?: Toc;
    time?: { section: number; total: number };
    location?: { current: number; total: number };
  };
  export class View extends HTMLElement {
    book: {
      toc?: Toc[] | null;
      sections: {
        id: string;
        size?: number;
        linear?: string;
        createDocument?: () => Promise<Document>;
        load?: () => Promise<string>;
        unload?: () => void;
      }[];
      rendition?: { layout?: string; spread?: string };
      destroy?: () => void;
      transformTarget?: EventTarget;
    };
    renderer: HTMLElement & {
      open?: (book: View["book"]) => void;
      page: number;
      pages: number;
      next: (distance?: number) => Promise<void>;
      setStyles?: (style: string) => void;
      getContents: () => { index: number; doc: Document }[];
    };
    history: {
      canGoBack: boolean;
      canGoForward: boolean;
      back(): void;
      forward(): void;
    };
    lastLocation?: Location;
    getSectionFractions(): number[];
    resolveNavigation(
      target: string | { fraction: number },
    ):
      | { index: number; anchor?: number | ((d: Document) => Range | Element) }
      | undefined;
    open(file: File): Promise<void>;
    init(options: {
      lastLocation?: string | { fraction: number };
    }): Promise<void>;
    getCFI(index: number, range: Range): string;
    goTo(target: string | number): Promise<unknown>;
    goToFraction(value: number): Promise<void>;
    next(): Promise<void>;
    prev(): Promise<void>;
    close(): void;
    addAnnotation(mark: { value: string; color?: string }): Promise<unknown>;
    deleteAnnotation(mark: { value: string }): Promise<unknown>;
    clearSearch(): void;
    search(options: { query: string }): AsyncGenerator<
      | {
          subitems?: {
            cfi: string;
            excerpt: { pre: string; match: string; post: string };
          }[];
        }
      | "done"
    >;
  }
}
declare module "foliate-js/overlayer.js" {
  export const Overlayer: { highlight: unknown };
}
declare module "foliate-js/epubcfi.js" {
  export function compare(a: string, b: string): number;
  export function collapse(a: string, end?: boolean): string;
}
declare module "foliate-js/vendor/zip.js" {
  export class BlobReader {
    constructor(file: Blob);
  }
  export class BlobWriter {
    constructor();
  }
  export class ZipReader {
    constructor(r: BlobReader);
    getEntries(): Promise<
      { filename: string; getData: (w: BlobWriter) => Promise<Blob> }[]
    >;
    close(): Promise<void>;
  }
}
