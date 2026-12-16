import { describe, expect, it } from "vitest";
import { latexSizePt } from "../lib/annotations";
import { latexToSvg } from "../lib/latex";

describe("LaTeX", () => {
  it("renders TeX into an SVG with point dimensions", () => {
    const out = latexToSvg("\\frac{a}{b} + \\sqrt{x}", 16);
    expect(out.svg.startsWith("<svg")).toBe(true);
    expect(out.svg).toContain("</svg>");
    expect(out.svg).not.toMatch(/\swidth="[\d.]+ex"/);
    expect(out.widthPt).toBeGreaterThan(10);
    expect(out.heightPt).toBeGreaterThan(10);
  });

  it("scales linearly with the font size", () => {
    const small = latexToSvg("E = mc^2", 10);
    const big = latexToSvg("E = mc^2", 20);
    // MathJax rounds the SVG dimensions to 0.001 ex, so allow a rounding step.
    expect(big.widthPt).toBeCloseTo(small.widthPt * 2, 1);
    expect(big.heightPt).toBeCloseTo(small.heightPt * 2, 1);
  });

  it("recovers the same dimensions from the stored SVG", () => {
    const out = latexToSvg("\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}", 14);
    const stored = { svg: out.svg.replace('width="100%"', 'width="12ex"').replace('height="100%"', 'height="7ex"'), size: 14 };
    expect(latexSizePt(stored)).toEqual({ w: 12 * 7, h: 7 * 7 });
  });

  it("throws on invalid TeX instead of returning an empty SVG", () => {
    expect(() => latexToSvg("\\frac{1}{", 16)).toThrow(/brace/i);
    expect(() => latexToSvg("\\notacommand x", 16)).toThrow();
    expect(() => latexToSvg("\\href{javascript:alert(1)}{click}", 16)).toThrow();
  });
});
