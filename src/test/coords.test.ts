import { describe, expect, it } from "vitest";
import { clientToNorm, normToClient, rotatedDims } from "../lib/coords";

const rect = { left: 100, top: 50, width: 400, height: 600 };

describe("page coordinates", () => {
  for (const rot of [0, 90, 180, 270]) {
    it(`round-trips through a page rotated ${rot} degrees`, () => {
      const size = { w: 612, h: 792, rot };
      const scale = 0.75;
      const dims = rotatedDims(size, scale);
      const box = { left: rect.left, top: rect.top, width: dims.w, height: dims.h };
      for (const [nx, ny] of [[0.1, 0.2], [0.5, 0.5], [0.83, 0.91]]) {
        const client = normToClient(nx, ny, box, size, scale);
        const back = clientToNorm(client.x, client.y, box, size, scale);
        expect(back.x).toBeCloseTo(nx, 6);
        expect(back.y).toBeCloseTo(ny, 6);
      }
    });
  }
});
