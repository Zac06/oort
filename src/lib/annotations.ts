import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
  PDFFont,
  StandardFonts,
  rgb,
  type RGB,
} from "pdf-lib";
import { uid } from "./tauri";
import type { Annotation, FontKey, LatexAnn, PageSize, TextAnn } from "./types";

export const LINE_HEIGHT = 1.25;

type FontStyle = "regular" | "bold" | "italic" | "boldItalic";

const STANDARD_FONTS: Record<FontKey, Record<FontStyle, StandardFonts>> = {
  helvetica: {
    regular: StandardFonts.Helvetica,
    bold: StandardFonts.HelveticaBold,
    italic: StandardFonts.HelveticaOblique,
    boldItalic: StandardFonts.HelveticaBoldOblique,
  },
  times: {
    regular: StandardFonts.TimesRoman,
    bold: StandardFonts.TimesRomanBold,
    italic: StandardFonts.TimesRomanItalic,
    boldItalic: StandardFonts.TimesRomanBoldItalic,
  },
  courier: {
    regular: StandardFonts.Courier,
    bold: StandardFonts.CourierBold,
    italic: StandardFonts.CourierOblique,
    boldItalic: StandardFonts.CourierBoldOblique,
  },
};

export const FONT_STACKS: Record<FontKey, string> = {
  helvetica: 'Helvetica, Arial, "Liberation Sans", "Nimbus Sans", sans-serif',
  times: '"Times New Roman", Times, "Liberation Serif", "Nimbus Roman", serif',
  courier: '"Courier New", Courier, "Liberation Mono", "Nimbus Mono PS", monospace',
};

export const FONT_LABELS: Record<FontKey, string> = {
  helvetica: "Helvetica",
  times: "Times",
  courier: "Courier",
};

function styleOf(bold: boolean, italic: boolean): FontStyle {
  if (bold && italic) return "boldItalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "regular";
}

// One hidden document supplies font metrics so UI wrapping and exported PDF wrapping agree exactly.
const metricsDoc = await PDFDocument.create();
const metricFonts: Record<FontKey, Record<FontStyle, PDFFont>> = {
  helvetica: {
    regular: await metricsDoc.embedFont(StandardFonts.Helvetica),
    bold: await metricsDoc.embedFont(StandardFonts.HelveticaBold),
    italic: await metricsDoc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await metricsDoc.embedFont(StandardFonts.HelveticaBoldOblique),
  },
  times: {
    regular: await metricsDoc.embedFont(StandardFonts.TimesRoman),
    bold: await metricsDoc.embedFont(StandardFonts.TimesRomanBold),
    italic: await metricsDoc.embedFont(StandardFonts.TimesRomanItalic),
    boldItalic: await metricsDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
  },
  courier: {
    regular: await metricsDoc.embedFont(StandardFonts.Courier),
    bold: await metricsDoc.embedFont(StandardFonts.CourierBold),
    italic: await metricsDoc.embedFont(StandardFonts.CourierOblique),
    boldItalic: await metricsDoc.embedFont(StandardFonts.CourierBoldOblique),
  },
};

export function fontFor(font: FontKey, bold: boolean, italic: boolean): PDFFont {
  return metricFonts[font][styleOf(bold, italic)];
}

/** Greedy word wrap using PDF font metrics; long words break at any character. Empty paragraphs stay as blank lines. */
export function wrapText(text: string, font: FontKey, size: number, maxWidth: number, bold = false, italic = false): string[] {
  const f = fontFor(font, bold, italic);
  const width = (s: string) => f.widthOfTextAtSize(s, size);
  const lines: string[] = [];
  const limit = Math.max(maxWidth, size); // never collapse to zero width
  for (const paragraph of text.split("\n")) {
    if (paragraph.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of paragraph.split(" ")) {
      const candidate = line.length > 0 ? `${line} ${word}` : word;
      if (width(candidate) <= limit) {
        line = candidate;
        continue;
      }
      if (line.length > 0) {
        lines.push(line);
        line = "";
      }
      if (width(word) <= limit) {
        line = word;
        continue;
      }
      // word wider than the box: split by characters, keep the last chunk as the current line
      let chunk = "";
      for (const ch of word) {
        if (chunk.length > 0 && width(chunk + ch) > limit) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      line = chunk;
    }
    lines.push(line);
  }
  return lines;
}

export function textHeightPt(ann: Pick<TextAnn, "text" | "font" | "size" | "bold" | "italic" | "w">, pageW: number): number {
  const lines = wrapText(ann.text, ann.font, ann.size, ann.w * pageW, ann.bold, ann.italic);
  return Math.max(1, lines.length) * ann.size * LINE_HEIGHT;
}

/** Recomputes the normalized height from the current text and width. */
/** A new empty text box near the top of a page, in the default style. */
export function newTextAnn(size: PageSize, pageIndex: number, text = "", wide = false): TextAnn {
  const base: TextAnn = {
    id: uid(),
    type: "text",
    page: pageIndex,
    x: wide ? 0.12 : 0.14,
    y: 0.16,
    w: wide ? 0.76 : 0.42,
    h: 0.05,
    text,
    font: "helvetica",
    size: wide ? 12 : 14,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    color: "#141922",
  };
  const h = (base.size * LINE_HEIGHT) / size.h;
  return fitTextBox({ ...base, h: Math.max(h, base.h * 0.2) }, size.w, size.h);
}

export function fitTextBox<T extends TextAnn>(ann: T, pageW: number, pageH: number): T {
  return { ...ann, h: textHeightPt(ann, pageW) / pageH };
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Size of a MathJax SVG root in points, assuming it was generated with em = size and ex = size / 2. */
export function latexSizePt(ann: Pick<LatexAnn, "svg" | "size">): { w: number; h: number } {
  const wMatch = /<svg[^>]*\swidth="([\d.]+)ex"/.exec(ann.svg);
  const hMatch = /<svg[^>]*\sheight="([\d.]+)ex"/.exec(ann.svg);
  const ex = ann.size / 2;
  return { w: (wMatch ? parseFloat(wMatch[1]) : 10) * ex, h: (hMatch ? parseFloat(hMatch[1]) : 6) * ex };
}

async function rasterizeSvg(svg: string, widthPt: number, heightPt: number, scale = 4): Promise<{ png: Uint8Array; widthPt: number; heightPt: number }> {
  const pxW = Math.max(8, Math.ceil(widthPt * scale));
  const pxH = Math.max(8, Math.ceil(heightPt * scale));
  const sized = svg
    .replace(/<svg([^>]*?)\swidth="[^"]*"/, `<svg$1 width="${pxW}px"`)
    .replace(/<svg([^>]*?)\sheight="[^"]*"/, `<svg$1 height="${pxH}px"`);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = pxW;
  canvas.height = pxH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(img, 0, 0, pxW, pxH);
  const dataUrl = canvas.toDataURL("image/png");
  return { png: dataUrlBytes(dataUrl), widthPt, heightPt };
}

/**
 * Produces a copy of the base PDF with every annotation burned in at its normalized position.
 * Annotation coordinates are relative to the unrotated page box, matching pdf-lib's page space.
 */
export async function exportPdf(baseBytes: Uint8Array, annotations: Annotation[]): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(baseBytes);
  const pages = pdfDoc.getPages();
  const embeddedFonts = new Map<string, PDFFont>();
  const fonts = async (font: FontKey, bold: boolean, italic: boolean) => {
    const key = `${font}-${styleOf(bold, italic)}`;
    let cached = embeddedFonts.get(key);
    if (!cached) {
      cached = await pdfDoc.embedFont(STANDARD_FONTS[font][styleOf(bold, italic)]);
      embeddedFonts.set(key, cached);
    }
    return cached;
  };

  for (const ann of annotations) {
    const page = pages[ann.page];
    if (!page) continue;
    const size = page.getSize();
    const pageW = size.width;
    const pageH = size.height;
    const x = ann.x * pageW;
    const w = ann.w * pageW;
    const h = ann.h * pageH;
    const top = (1 - ann.y) * pageH; // PDF y of the annotation's top edge
    const bottom = top - h;

    if (ann.type === "highlight") {
      page.drawRectangle({
        x,
        y: bottom,
        width: w,
        height: h,
        color: hexToRgb(ann.color),
        opacity: 0.4,
        blendMode: BlendMode.Multiply,
      });
    } else if (ann.type === "text") {
      const font = await fonts(ann.font, ann.bold, ann.italic);
      const color = hexToRgb(ann.color);
      const lines = wrapText(ann.text, ann.font, ann.size, w, ann.bold, ann.italic);
      const linePt = ann.size * LINE_HEIGHT;
      lines.forEach((line, index) => {
        const baseline = top - index * linePt - linePt * 0.76;
        if (!line) return;
        page.drawText(line, { x, y: baseline, size: ann.size, font, color });
        const lineWidth = font.widthOfTextAtSize(line, ann.size);
        if (ann.underline) {
          page.drawLine({
            start: { x, y: baseline - ann.size * 0.13 },
            end: { x: x + lineWidth, y: baseline - ann.size * 0.13 },
            thickness: Math.max(0.6, ann.size * 0.055),
            color,
          });
        }
        if (ann.strike) {
          page.drawLine({
            start: { x, y: baseline + ann.size * 0.3 },
            end: { x: x + lineWidth, y: baseline + ann.size * 0.3 },
            thickness: Math.max(0.6, ann.size * 0.055),
            color,
          });
        }
      });
    } else if (ann.type === "ink") {
      if (ann.points.length < 2) continue;
      const d = ann.points
        .map((p, index) => `${index === 0 ? "M" : "L"} ${(p.x * pageW).toFixed(2)} ${(p.y * pageH).toFixed(2)}`)
        .join(" ");
      page.drawSvgPath(d, {
        x: 0,
        y: pageH,
        borderColor: hexToRgb(ann.color),
        borderWidth: ann.width,
        borderLineCap: LineCapStyle.Round,
      });
    } else if (ann.type === "comment") {
      const color = hexToRgb(ann.color);
      page.drawRectangle({ x, y: bottom, width: w, height: h, color, borderColor: rgb(1, 1, 1), borderWidth: 1 });
      const noteFont = await fonts("helvetica", false, false);
      const fontSize = 8.5;
      const noteLines = wrapText(ann.text || "(empty note)", "helvetica", fontSize, Math.min(200, pageW - x - w - 10));
      const noteLineH = fontSize * LINE_HEIGHT;
      const noteW = Math.max(...noteLines.map((l) => noteFont.widthOfTextAtSize(l, fontSize)), 20) + 10;
      const noteH = noteLines.length * noteLineH + 8;
      const noteX = Math.min(x + w + 4, Math.max(0, pageW - noteW));
      const noteY = Math.max(0, Math.min(bottom, pageH - noteH));
      page.drawRectangle({
        x: noteX,
        y: noteY,
        width: noteW,
        height: noteH,
        color: rgb(1, 1, 1),
        opacity: 0.94,
        borderColor: color,
        borderWidth: 0.8,
      });
      noteLines.forEach((line, index) => {
        page.drawText(line, {
          x: noteX + 5,
          y: noteY + noteH - 5 - (index + 1) * noteLineH + (noteLineH - fontSize) * 0.6,
          size: fontSize,
          font: noteFont,
          color: rgb(0.1, 0.12, 0.15),
        });
      });
    } else if (ann.type === "image") {
      const bytes = dataUrlBytes(ann.dataUrl);
      const image = ann.dataUrl.startsWith("data:image/jpeg") ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
      page.drawImage(image, { x, y: bottom, width: w, height: h });
    } else if (ann.type === "latex") {
      const { png } = await rasterizeSvg(ann.svg, w, h);
      const image = await pdfDoc.embedPng(png);
      page.drawImage(image, { x, y: bottom, width: w, height: h });
    }
  }
  return pdfDoc.save();
}

export function annotationsForPage(annotations: Annotation[], page: number): Annotation[] {
  return annotations.filter((a) => a.page === page);
}

export function pageDimsNormalized(wPt: number, hPt: number, page: Pick<PageSize, "w" | "h">): { w: number; h: number } {
  return { w: wPt / page.w, h: hPt / page.h };
}
