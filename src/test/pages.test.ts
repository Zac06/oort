import { describe, expect, it } from "vitest";
import { everyNPages, parsePageRanges, splitGroups } from "../lib/pages";
import { findOccurrences } from "../lib/pdf";
import type { PageText } from "../lib/types";

describe("page ranges", () => {
  it("parses single pages, ranges and open ranges in order", () => {
    expect(parsePageRanges("1, 3-5, 8-", 10)).toEqual([1, 3, 4, 5, 8, 9, 10]);
  });

  it("removes duplicates and accepts reverse ranges", () => {
    expect(parsePageRanges("3-1, 2, 2", 5)).toEqual([3, 2, 1]);
  });

  it("throws on bad tokens or out-of-range pages", () => {
    expect(() => parsePageRanges("1-a", 5)).toThrow(/page or range/);
    expect(() => parsePageRanges("0-2", 5)).toThrow(/outside/);
    expect(() => parsePageRanges("4-9", 5)).toThrow(/outside/);
  });

  it("groups split ranges by semicolon", () => {
    expect(splitGroups("1-2; 4, 6; ; 7-8", 8)).toEqual([[1, 2], [4, 6], [7, 8]]);
  });

  it("splits into chunks of n pages with a shorter last chunk", () => {
    expect(everyNPages(3, 8)).toEqual([[1, 2, 3], [4, 5, 6], [7, 8]]);
    expect(everyNPages(0, 3)).toEqual([[1], [2], [3]]);
  });
});

describe("search hit geometry", () => {
  it("uses measured glyph offsets for a partial match", () => {
    const page: PageText = {
      text: "abcdef",
      items: [{ str: "abcdef", x: 0.1, y: 0.2, w: 0.6, h: 0.05, offsets: [0, 0.1, 0.2, 0.35, 0.5, 0.6, 1] }],
    };
    const [hit] = findOccurrences(page, "cd");
    expect(hit.x).toBeCloseTo(0.1 + 0.6 * 0.2, 6);
    expect(hit.w).toBeCloseTo(0.6 * 0.3, 6);
  });

  it("falls back to proportional offsets when glyph widths are missing", () => {
    const page: PageText = { text: "abcdef", items: [{ str: "abcdef", x: 0, y: 0, w: 0.6, h: 0.05 }] };
    const [hit] = findOccurrences(page, "cd");
    expect(hit.x).toBeCloseTo(0.2, 6);
    expect(hit.w).toBeCloseTo(0.2, 6);
  });
});
