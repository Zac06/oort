import { describe, expect, it } from "vitest";
import { scanPages } from "../lib/scan";

// 100 pages, 1000px tall with a 20px gap.
const edge = (i: number) => [22 + i * 1020, 22 + i * 1020 + 1000] as const;

describe("scanPages", () => {
  it("finds the visible window and the page under the marker", () => {
    const r = scanPages(100, edge, 50_000, 50_800, 50_340, 900);
    expect(r).toEqual({ first: 48, last: 50, best: 49 });
  });
  it("works at both ends", () => {
    expect(scanPages(100, edge, 0, 800, 340, 900)).toEqual({ first: 0, last: 1, best: 0 });
    expect(scanPages(100, edge, 101_000, 101_800, 101_340, 900)?.last).toBe(99);
  });
  it("picks the nearest page when the marker is in a gap", () => {
    expect(scanPages(3, edge, 0, 800, 1_015, 0)?.best).toBe(0);
  });
  it("skips a frame that is not registered instead of stopping at it", () => {
    const gap = (i: number) => (i === 49 ? undefined : edge(i));
    expect(scanPages(100, gap, 50_000, 50_800, 50_340, 900)).toMatchObject({ first: 48, last: 50 });
  });
  it("returns null when no frames exist", () => {
    expect(scanPages(5, () => undefined, 0, 800, 340, 900)).toBeNull();
  });
});
