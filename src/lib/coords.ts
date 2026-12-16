import type { PageSize, ZoomMode } from "./types";

/** On-screen size of a page at `scale` px-per-point, after applying /Rotate. */
export function rotatedDims(size: PageSize, scale: number): { w: number; h: number } {
  const quarter = size.rot === 90 || size.rot === 270;
  return { w: (quarter ? size.h : size.w) * scale, h: (quarter ? size.w : size.h) * scale };
}

/** Size of the unrotated page box in screen pixels; the annotation layer lives in this space. */
export function unrotatedDims(size: PageSize, scale: number): { w: number; h: number } {
  return { w: size.w * scale, h: size.h * scale };
}

/**
 * Maps a viewport client point to normalized page coordinates in the unrotated page box,
 * undoing the CSS rotation applied to the page's annotation layer.
 */
export function clientToNorm(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  size: PageSize,
  scale: number,
): { x: number; y: number } {
  const { w: ux, h: uy } = unrotatedDims(size, scale);
  const u = clientX - (rect.left + rect.width / 2);
  const v = clientY - (rect.top + rect.height / 2);
  const rad = (size.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const px = u * cos + v * sin;
  const py = -u * sin + v * cos;
  return { x: (px + ux / 2) / ux, y: (py + uy / 2) / uy };
}

/** Inverse of clientToNorm, used by tests to check rotation handling. */
export function normToClient(
  nx: number,
  ny: number,
  rect: { left: number; top: number; width: number; height: number },
  size: PageSize,
  scale: number,
): { x: number; y: number } {
  const { w: ux, h: uy } = unrotatedDims(size, scale);
  const px = (nx - 0.5) * ux;
  const py = (ny - 0.5) * uy;
  const rad = (size.rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const u = px * cos - py * sin;
  const v = px * sin + py * cos;
  return { x: rect.left + rect.width / 2 + u, y: rect.top + rect.height / 2 + v };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export const CSS_PX_PER_PT = 96 / 72;

/** Pixels per PDF point for a page under the current zoom mode and viewer size. */
export function scaleForPage(size: PageSize, mode: ZoomMode, manualZoom: number, viewer: { w: number; h: number }): number {
  const quarter = size.rot === 90 || size.rot === 270;
  const pw = quarter ? size.h : size.w;
  const ph = quarter ? size.w : size.h;
  const availW = Math.max(120, viewer.w - 64);
  const availH = Math.max(120, viewer.h - 52);
  switch (mode) {
    case "actual":
      return CSS_PX_PER_PT;
    case "page-width":
      return availW / pw;
    case "manual":
      return Math.max(0.1, manualZoom) * CSS_PX_PER_PT;
    case "auto":
    case "page-fit":
    default:
      return Math.min(availW / pw, availH / ph);
  }
}

export function zoomPercent(scale: number): number {
  return Math.round((scale / CSS_PX_PER_PT) * 100);
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 5;

export function clampZoom(ratio: number): number {
  return clamp(ratio, MIN_ZOOM, MAX_ZOOM);
}

/** Multiplier for one wheel / trackpad-pinch step; negative deltaY zooms in. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  return clamp(Math.exp(-px * 0.0025), 0.5, 2);
}
