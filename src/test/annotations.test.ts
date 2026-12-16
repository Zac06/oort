import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { exportPdf, fitTextBox, fontFor, wrapText } from "../lib/annotations";
import type { Annotation, TextAnn } from "../lib/types";

async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  doc.addPage([792, 612]);
  return doc.save();
}

describe("text boxes", () => {
  it("wraps words at the measured width and never loses text", () => {
    const text = "The long return of Comet Halley happens roughly every seventy-six years.";
    const lines = wrapText(text, "helvetica", 12, 150);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(text);
    const font = fontFor("helvetica", false, false);
    for (const line of lines) expect(font.widthOfTextAtSize(line, 12)).toBeLessThanOrEqual(150);
  });

  it("keeps empty paragraphs as blank lines and breaks very long words", () => {
    expect(wrapText("a\n\nb", "helvetica", 10, 100)).toEqual(["a", "", "b"]);
    const lines = wrapText("x".repeat(80), "helvetica", 10, 40);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe("x".repeat(80));
  });

  it("fits the box height to the wrapped text", () => {
    const ann: TextAnn = {
      id: "t",
      type: "text",
      page: 0,
      x: 0.1,
      y: 0.1,
      w: 0.3,
      h: 0.01,
      text: "one two three four five six seven eight nine ten",
      font: "times",
      size: 12,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      color: "#111111",
    };
    const fitted = fitTextBox(ann, 612, 792);
    const single = fitTextBox({ ...ann, w: 3, text: "one" }, 612, 792);
    expect(fitted.h).toBeGreaterThan(single.h);
    expect(single.h).toBeCloseTo((12 * 1.25) / 792, 8);
  });
});

describe("PDF export", () => {
  it("burns annotations onto the right pages and keeps everything else", async () => {
    const base = await blankPdf();
    const annotations: Annotation[] = [
      { id: "h", type: "highlight", page: 0, x: 0.1, y: 0.1, w: 0.5, h: 0.03, color: "#FFE066" },
      {
        id: "t",
        type: "text",
        page: 0,
        x: 0.1,
        y: 0.3,
        w: 0.4,
        h: 0.06,
        text: "Next apparition in 2061",
        font: "helvetica",
        size: 12,
        bold: true,
        italic: false,
        underline: true,
        strike: false,
        color: "#2F5BE0",
      },
      { id: "i", type: "ink", page: 1, x: 0.2, y: 0.2, w: 0.2, h: 0.1, points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.3 }], color: "#101319", width: 2 },
      { id: "c", type: "comment", page: 1, x: 0.5, y: 0.5, w: 0.03, h: 0.02, text: "Check this", color: "#2F5BE0" },
      { id: "out", type: "highlight", page: 9, x: 0, y: 0, w: 1, h: 1, color: "#000000" },
    ];
    const out = await exportPdf(base, annotations);
    expect(out.byteLength).toBeGreaterThan(base.byteLength);
    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(2);
    expect(reloaded.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(reloaded.getPage(1).getSize()).toEqual({ width: 792, height: 612 });

    const plain = await exportPdf(base, []);
    const plainDoc = await PDFDocument.load(plain);
    expect(plainDoc.getPageCount()).toBe(2);
  });

  it("returns an unchanged PDF when there are no annotations", async () => {
    const base = await blankPdf();
    const source = await PDFDocument.load(base);
    const font = await source.embedFont(StandardFonts.Helvetica);
    source.getPage(0).drawText("hello", { x: 20, y: 20, font });
    const withText = await source.save();
    const out = await exportPdf(withText, []);
    const reloaded = await PDFDocument.load(out);
    expect(reloaded.getPageCount()).toBe(2);
  });
});
