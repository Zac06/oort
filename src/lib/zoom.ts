import { CSS_PX_PER_PT, scaleForPage, zoomPercent } from "./coords";
import { useApp } from "../state/store";

export function zoomRatio(tabId: string): number | null {
  const store = useApp.getState();
  const tab = store.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  const size = tab.pageSizes[tab.currentPage] ?? tab.pageSizes[0];
  return scaleForPage(size, tab.zoomMode, tab.manualZoom, store.ui.viewerSize) / CSS_PX_PER_PT;
}

export function zoomTo(tabId: string, ratio: number): void {
  const store = useApp.getState();
  store.patchTab(tabId, { zoomMode: "manual", manualZoom: Math.min(5, Math.max(0.25, ratio)) });
}

export function zoomIn(tabId: string): void {
  const current = zoomRatio(tabId);
  if (current !== null) zoomTo(tabId, current * 1.15);
}

export function zoomOut(tabId: string): void {
  const current = zoomRatio(tabId);
  if (current !== null) zoomTo(tabId, current / 1.15);
}

export function zoomReset(tabId: string): void {
  useApp.getState().patchTab(tabId, { zoomMode: "actual" });
}

export function currentZoomPercent(tabId: string): number {
  const current = zoomRatio(tabId);
  return current === null ? 100 : zoomPercent(current * CSS_PX_PER_PT);
}
