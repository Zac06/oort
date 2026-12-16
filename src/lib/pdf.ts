import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { Bookmark, PageSize, PageText, TextItemRect } from "./types";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };

export function isPasswordError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "PasswordException";
}

export async function loadPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const task = pdfjs.getDocument({
    // pdfjs transfers the buffer to its worker, so hand it a copy; the original is kept for saving.
    data: bytes.slice(),
    password,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    useWorkerFetch: false,
    isEvalSupported: false,
  });
  if (password === undefined) return task.promise;
  // With a password supplied, rejections are retried once by the caller; surface them as password errors.
  try {
    return await task.promise;
  } catch (e) {
    throw e;
  }
}

export async function readPageSizes(doc: PDFDocumentProxy): Promise<PageSize[]> {
  const sizes: PageSize[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const [x0, y0, x1, y1] = page.view;
    sizes.push({ w: x1 - x0, h: y1 - y0, rot: ((page.rotate % 360) + 360) % 360 });
  }
  return sizes;
}

type RawOutline = { title?: string; dest?: unknown; items?: RawOutline[] };

async function destPage(doc: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  try {
    let target = dest;
    if (typeof target === "string") target = await doc.getDestination(target);
    if (!Array.isArray(target) || !target[0]) return null;
    const index = await doc.getPageIndex(target[0] as Parameters<PDFDocumentProxy["getPageIndex"]>[0]);
    return Number.isInteger(index) && index >= 0 ? index : null;
  } catch {
    return null;
  }
}

/** Document outline as a nested bookmark tree; destinations resolve to 0-based page indices. */
export async function readBookmarks(doc: PDFDocumentProxy): Promise<Bookmark[]> {
  try {
    const outline = ((await doc.getOutline()) ?? []) as RawOutline[];
    const convert = async (items: RawOutline[]): Promise<Bookmark[]> => {
      const out: Bookmark[] = [];
      for (const item of items) {
        out.push({
          title: (item.title ?? "").trim() || "Untitled",
          page: await destPage(doc, item.dest),
          children: await convert(item.items ?? []),
        });
      }
      return out;
    };
    return await convert(outline);
  } catch {
    return [];
  }
}

/** Map of 1-based page number to the page label or the first bookmark pointing at it. */
export async function readCaptions(doc: PDFDocumentProxy, bookmarks?: Bookmark[]): Promise<Record<number, string>> {
  const captions: Record<number, string> = {};
  try {
    const labels = await doc.getPageLabels();
    labels?.forEach((label, index) => {
      if (label) captions[index + 1] = label;
    });
  } catch {
    // page labels are optional
  }
  const walk = (items: Bookmark[]) => {
    for (const item of items) {
      if (item.page !== null) {
        const pageNumber = item.page + 1;
        if (captions[pageNumber] === undefined || /^\d+$/.test(captions[pageNumber])) captions[pageNumber] = item.title;
      }
      walk(item.children);
    }
  };
  walk(bookmarks ?? (await readBookmarks(doc)));
  return captions;
}

/** Extracts text plus normalized position boxes for search highlighting and AI context. */
export async function indexPageText(doc: PDFDocumentProxy, pageIndex: number): Promise<PageText> {
  const page = await doc.getPage(pageIndex + 1);
  const content = await page.getTextContent();
  const viewport = page.getViewport({ scale: 1, rotation: 0 });
  const [x0, y0, x1, y1] = page.view;
  const pageW = x1 - x0;
  const pageH = y1 - y0;
  const items: TextItemRect[] = [];
  const parts: string[] = [];
  let lastY: number | null = null;
  // pdf.js stretches each text-layer span to `item.width` after measuring it with this same font.
  const measure = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
  for (const item of content.items) {
    if (!("str" in item)) continue;
    const str = item.str;
    if (!str.trim()) {
      parts.push(str);
      continue;
    }
    // viewport.transform maps PDF user space into [0..pageW, 0..pageH] with y pointing down.
    const tx = pdfjs.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || 10;
    const width = (item.width as number) || 0;
    const left = tx[4];
    const baseline = tx[5];
    const family = content.styles?.[item.fontName]?.fontFamily;
    let offsets: number[] | undefined;
    if (measure && family && fontHeight > 0 && str.length > 1) {
      measure.font = `${fontHeight}px ${family}`;
      const total = measure.measureText(str).width;
      if (total > 0) {
        offsets = [0];
        for (let i = 1; i <= str.length; i++) offsets.push(measure.measureText(str.slice(0, i)).width / total);
      }
    }
    const rect: TextItemRect = {
      str,
      x: Math.max(0, Math.min(1, left / pageW)),
      y: Math.max(0, Math.min(1, (baseline - fontHeight * 0.92) / pageH)),
      w: Math.max(0, Math.min(1, width / pageW)),
      h: Math.max(0, Math.min(1, (fontHeight * 1.15) / pageH)),
      offsets,
    };
    items.push(rect);
    if (lastY !== null && Math.abs(baseline - lastY) > fontHeight * 0.5) parts.push("\n");
    parts.push(str);
    lastY = baseline;
  }
  return { text: parts.join("").replace(/[ \t]+\n/g, "\n"), items };
}

/** Returns occurrence rectangles (normalized, unrotated page space) for a query string. */
export function findOccurrences(page: PageText, query: string): { index: number; x: number; y: number; w: number; h: number }[] {
  const needle = query.toLocaleLowerCase();
  if (!needle) return [];
  const results: { index: number; x: number; y: number; w: number; h: number }[] = [];
  let counter = 0;
  for (const item of page.items) {
    const hay = item.str.toLocaleLowerCase();
    let from = 0;
    for (;;) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      const len = item.str.length || 1;
      const start = item.offsets ? item.offsets[at] : at / len;
      const end = item.offsets ? item.offsets[Math.min(at + needle.length, len)] : Math.min(1, (at + needle.length) / len);
      results.push({
        index: counter++,
        x: item.x + item.w * start,
        y: item.y,
        w: item.w * (end - start),
        h: item.h,
      });
      from = at + needle.length;
    }
  }
  return results;
}
