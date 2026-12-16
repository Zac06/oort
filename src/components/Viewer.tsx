import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rotatedDims, scaleForPage } from "../lib/coords";
import type { Annotation, PageSize } from "../lib/types";
import { useApp, type TabState } from "../state/store";
import { Icon } from "./Icon";
import { PageView } from "./PageView";
import { PropertiesBar } from "./PropertiesBar";
import { SearchBar } from "./SearchBar";

function EmptyState() {
  const open = async () => {
    const { openWithDialog } = await import("../state/store");
    void openWithDialog(false);
  };
  return (
    <div className="viewer-empty">
      <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-3)" }}>oort 0.1.0</span>
      <h1>Read it. Mark it up. Ship it.</h1>
      <p>A desktop PDF reader with real annotation, a toolbox for the boring jobs, and an assistant that can read along.</p>
      <div className="empty-actions">
        <button className="btn primary" onClick={() => void open()}>
          <Icon name="folder" size={16} /> Open a PDF
        </button>
        <button className="btn" onClick={() => useApp.getState().toggleRightPanel("tools")}>
          <Icon name="sliders" size={16} /> Browse tools
        </button>
      </div>
      <p className="drop-hint">or drop a PDF anywhere in this window</p>
    </div>
  );
}

export function Viewer() {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const tool = tab?.tool ?? "select";
  const search = useApp((s) => s.ui.search);
  const nav = useApp((s) => s.ui.nav);
  const presenting = useApp((s) => s.ui.presentation);
  const scrollRef = useRef<HTMLDivElement>(null);
  const frames = useRef<Record<number, HTMLDivElement | null>>({});
  const rafRef = useRef(0);
  const [range, setRange] = useState<[number, number]>([0, 3]);

  const registerFrame = useCallback((index: number, el: HTMLDivElement | null) => {
    if (el) frames.current[index] = el;
    else delete frames.current[index];
  }, []);

  // Viewer size drives every fit-based zoom mode.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const current = useApp.getState().ui.viewerSize;
      if (Math.abs(current.w - w) > 1 || Math.abs(current.h - h) > 1) {
        useApp.getState().setUi({ viewerSize: { w, h } });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab !== null, presenting]);

  const scan = useCallback(() => {
    const el = scrollRef.current;
    const state = useApp.getState();
    const current = state.tabs.find((t) => t.id === state.activeTabId);
    if (!el || !current) return;
    const view = el.getBoundingClientRect();
    const mid = view.top + view.height * (presenting ? 0.5 : 0.42);
    let best = current.currentPage;
    let bestScore = Infinity;
    let first = current.pageCount;
    let last = 0;
    for (let i = 0; i < current.pageCount; i++) {
      const frame = frames.current[i];
      if (!frame) continue;
      const r = frame.getBoundingClientRect();
      if (r.bottom > view.top - 900 && r.top < view.bottom + 900) {
        first = Math.min(first, i);
        last = Math.max(last, i);
      }
      const inside = mid >= r.top && mid <= r.bottom;
      const score = inside ? 0 : Math.min(Math.abs(r.top - mid), Math.abs(r.bottom - mid));
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (first <= last) {
      setRange((prev) => (prev[0] === first && prev[1] === last ? prev : [first, last]));
    }
    if (best !== current.currentPage) state.patchTab(current.id, { currentPage: best });
  }, [presenting]);

  const onScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      scan();
    });
  }, [scan]);

  useEffect(() => {
    frames.current = {};
    setRange([0, 3]);
    scrollRef.current?.scrollTo({ top: 0 });
    // Re-scan after a tab switch once frames have mounted.
    const id = requestAnimationFrame(scan);
    return () => cancelAnimationFrame(id);
  }, [tab?.id, scan]);

  // Scroll to a page when navigation is requested from outside the scroll container.
  useEffect(() => {
    if (!nav || !tab || nav.tabId !== tab.id) return;
    const frame = frames.current[nav.page];
    const container = scrollRef.current;
    if (!frame || !container) return;
    const frameRect = frame.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();
    let top = container.scrollTop + (frameRect.top - containerRect.top) - (presenting ? (containerRect.height - frameRect.height) / 2 : 18);
    if (nav.rect) top = container.scrollTop + (frameRect.top - containerRect.top) + nav.rect.y * frameRect.height - containerRect.height * (presenting ? 0.45 : 0.3);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav?.nonce]);

  const viewerSize = useApp((s) => s.ui.viewerSize);
  const selected = useMemo<Annotation | null>(() => tab?.annotations.find((a) => a.id === tab.selectedId) ?? null, [tab]);
  const hitsForPage = useCallback(
    (pageIndex: number) =>
      search.hits
        .map((h, index) => ({ ...h, index }))
        .filter((h) => h.page === pageIndex)
        .map((h) => ({ x: h.x, y: h.y, w: h.w, h: h.h, current: h.index === search.active })),
    [search.hits, search.active],
  );

  if (!tab) {
    return <EmptyState />;
  }

  const selectedSize: PageSize | undefined = selected ? tab.pageSizes[selected.page] : undefined;

  if (presenting) {
    const size = tab.pageSizes[tab.currentPage];
    const scale = scaleForPage(size, "page-fit", 1, viewerSize);
    return (
      <div className="present-stage" ref={scrollRef} tabIndex={0} aria-label={`${tab.name} presentation, page ${tab.currentPage + 1} of ${tab.pageCount}`}>
        <PageView
          tabId={tab.id}
          pageIndex={tab.currentPage}
          size={size}
          scale={scale}
          tool={tool}
          hits={EMPTY_HITS}
          isCurrent
          registerFrame={ignoreFrame}
        />
      </div>
    );
  }

  return (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {search.open && <SearchBar />}
      {selected && selectedSize && <PropertiesBar key={selected.id} tabId={tab.id} ann={selected} size={selectedSize} />}
      <div className={`viewer${presenting ? " presenting" : ""}`} ref={scrollRef} onScroll={onScroll} tabIndex={0} aria-label={`${tab.name} pages`}>
        <div className="viewer-inner">
          {tab.pageSizes.map((size, index) => {
            const visible = index >= range[0] - 1 && index <= range[1] + 1;
            if (!visible) {
              const dims = rotatedDims(size, scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize));
              return (
                <div
                  key={index}
                  ref={(el) => registerFrame(index, el)}
                  className="page-frame"
                  data-page={index}
                  style={{ width: dims.w, height: dims.h, background: "var(--paper)" }}
                >
                  <div className="page-number-tag">{index + 1}</div>
                </div>
              );
            }
            const scale = scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize);
            return (
              <PageView
                key={index}
                tabId={tab.id}
                pageIndex={index}
                size={size}
                scale={scale}
                tool={tool}
                hits={search.open ? hitsForPage(index) : EMPTY_HITS}
                isCurrent={index === tab.currentPage}
                registerFrame={registerFrame}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

const EMPTY_HITS: never[] = [];
const ignoreFrame = () => undefined;

export type { TabState };
