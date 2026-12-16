import { describe, expect, it } from "vitest";
import { clampZoom, wheelZoomFactor } from "../lib/coords";

describe("zoom controls", () => {
  it("clamps the manual zoom ratio to the supported range", () => {
    expect(clampZoom(0.01)).toBe(0.25);
    expect(clampZoom(1.5)).toBe(1.5);
    expect(clampZoom(99)).toBe(5);
  });

  it("turns wheel deltas into bounded, symmetric zoom steps", () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(-100) * wheelZoomFactor(100)).toBeCloseTo(1, 6);
    expect(wheelZoomFactor(-100000)).toBe(2);
    expect(wheelZoomFactor(100000)).toBe(0.5);
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(wheelZoomFactor(-48), 6);
  });
});
