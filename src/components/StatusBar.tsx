import { useEffect, useState } from "react";
import { scaleForPage, zoomPercent } from "../lib/coords";
import type { ZoomMode } from "../lib/types";
import { useApp } from "../state/store";

export const MODE_LABELS: Record<ZoomMode, string> = {
  auto: "Auto",
  "page-fit": "Fit page",
  "page-width": "Fit width",
  actual: "Actual size",
  manual: "Manual",
};

const CYCLE: ZoomMode[] = ["auto", "page-fit", "page-width", "actual", "manual"];

export function cycleZoomMode(tabId: string) {
  const store = useApp.getState();
  const tab = store.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const next = CYCLE[(CYCLE.indexOf(tab.zoomMode) + 1) % CYCLE.length];
  if (next === "manual") setManualFromCurrent(tabId);
  else store.patchTab(tabId, { zoomMode: next });
}

function setManualFromCurrent(tabId: string) {
  const store = useApp.getState();
  const tab = store.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  const size = tab.pageSizes[tab.currentPage] ?? tab.pageSizes[0];
  const scale = scaleForPage(size, tab.zoomMode, tab.manualZoom, store.ui.viewerSize);
  store.patchTab(tabId, { zoomMode: "manual", manualZoom: scale / (96 / 72) });
}

export function StatusBar() {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const viewerSize = useApp((s) => s.ui.viewerSize);
  const [pageText, setPageText] = useState("1");

  useEffect(() => {
    if (tab) setPageText(String(tab.currentPage + 1));
  }, [tab?.currentPage, tab?.id]);

  if (!tab) {
    return (
      <footer className="statusbar">
        <span className="sb-item">No document open</span>
        <span className="sb-spacer" />
        <span className="sb-item">oort 0.1.0</span>
      </footer>
    );
  }

  const size = tab.pageSizes[tab.currentPage] ?? tab.pageSizes[0];
  const percent = zoomPercent(scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize));

  const commitPage = () => {
    const n = parseInt(pageText, 10);
    if (!Number.isFinite(n)) {
      setPageText(String(tab.currentPage + 1));
      return;
    }
    const target = Math.min(Math.max(1, n), tab.pageCount) - 1;
    setPageText(String(target + 1));
    useApp.getState().goToPage(tab.id, target);
  };

  return (
    <footer className="statusbar">
      <span className="sb-item sb-page">
        <span>pg</span>
        <input
          aria-label="Current page"
          value={pageText}
          onChange={(e) => setPageText(e.target.value.replace(/[^\d]/g, ""))}
          onBlur={commitPage}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commitPage();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span>/ {tab.pageCount}</span>
      </span>
      <button className="sb-item sb-mode" title="Click to cycle zoom mode" onClick={() => cycleZoomMode(tab.id)}>
        {percent}% · {MODE_LABELS[tab.zoomMode]}
      </button>
      <span className="sb-spacer" />
      <span className="sb-item sb-name" title={tab.path ?? tab.name}>
        {tab.name}
      </span>
      {tab.dirty ? <span className="sb-item sb-dirty">● unsaved</span> : <span className="sb-item">saved</span>}
      <span className="sb-item">oort 0.1.0</span>
    </footer>
  );
}
