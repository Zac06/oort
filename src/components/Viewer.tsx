import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clampZoom, rotatedDims, scaleForPage, wheelZoomFactor } from "../lib/coords";
import { scanPages } from "../lib/scan";
import { dirName } from "../lib/tauri";
import type { Annotation, PageSize } from "../lib/types";
import { zoomRatio, zoomTo } from "../lib/zoom";
import { savedScrollFor, useApp, type TabState } from "../state/store";
import { Icon } from "./Icon";
import { PageView } from "./PageView";
import { PropertiesBar } from "./PropertiesBar";
import { SearchBar } from "./SearchBar";

function RecentFiles() {
  const recent = useApp((s) => s.settings.recentFiles);
  if (recent.length === 0) return null;
  return (
    <section className="recent" aria-label="Recently opened documents">
      <div className="recent-head">
        <h2>Recently opened</h2>
        <button className="btn small" onClick={() => useApp.getState().updateSettings({ recentFiles: [] })}>
          Clear list
        </button>
      </div>
      <ul>
        {recent.map((file) => (
          <li key={file.path}>
            <button className="recent-item" title={file.path} onClick={() => void useApp.getState().openFromPath(file.path)}>
              <Icon name="file" size={16} />
              <span className="recent-name">{file.name}</span>
              <span className="recent-dir">{dirName(file.path)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
      <RecentFiles />
    </div>
  );
}

// Frames for pages that are not mounted. Memoised: an inline ref callback per frame would re-run for every page on each store update.
const Placeholder = memo(function Placeholder({ index, w, h, register }: { index: number; w: number; h: number; register: (i: number, el: HTMLDivElement | null) => void }) {
  return (
    <div ref={(el) => register(index, el)} className="page-frame" data-page={index} style={{ width: w, height: h, background: "var(--paper)" }}>
      <div className="page-number-tag">{index + 1}</div>
    </div>
  );
});

// Use the in-flow page column for the scroll range; stale absolutely-positioned page canvases can briefly inflate scrollHeight after a tab switch.
function scrollRange(el: HTMLDivElement): { w: number; wMax: number; h: number; hMax: number } {
  const inner = el.firstElementChild as HTMLElement | null;
  const w = inner?.offsetWidth ?? el.scrollWidth;
  const h = inner?.offsetHeight ?? el.scrollHeight;
  return { w, wMax: Math.max(0, w - el.clientWidth), h, hMax: Math.max(0, h - el.clientHeight) };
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
  const restoringRef = useRef(false);
  const pendingAnchor = useRef<{ page: number; u: number; v: number; cx: number; cy: number } | null>(null);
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
    // Frames are positioned relative to the scroller, so offsetTop is stable while scrolling and avoids a rect read per page.
    const mid = el.scrollTop + el.clientHeight * (presenting ? 0.5 : 0.42);
    const hit = scanPages(
      current.pageCount,
      (i) => {
        const f = frames.current[i];
        return f ? [f.offsetTop, f.offsetTop + f.offsetHeight] : undefined;
      },
      el.scrollTop,
      el.scrollTop + el.clientHeight,
      mid,
      900,
    );
    if (!hit) return;
    setRange((prev) => (prev[0] === hit.first && prev[1] === hit.last ? prev : [hit.first, hit.last]));
    if (hit.best !== current.currentPage) state.patchTab(current.id, { currentPage: hit.best });
  }, [presenting]);

  const saveView = useCallback(() => {
    const el = scrollRef.current;
    const state = useApp.getState();
    const current = state.tabs.find((t) => t.id === state.activeTabId);
    if (!el || !current || restoringRef.current) return;
    const range = scrollRange(el);
    state.rememberView(current.id, range.wMax > 0 ? el.scrollLeft / range.wMax : 0, range.hMax > 0 ? el.scrollTop / range.hMax : 0);
  }, []);

  const onScroll = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      scan();
      saveView();
    });
  }, [scan, saveView]);

  // Restore each document's saved scroll point once its frames have laid out at its remembered zoom.
  useEffect(() => {
    // Do not clear `frames` here: this effect runs after the frames attached their refs, and memoised frames do not re-attach.
    setRange([0, 3]);
    const el = scrollRef.current;
    if (!el) return;
    const saved = tab && !presenting ? savedScrollFor(tab) : null;
    let raf1 = 0;
    let raf2 = 0;
    if (saved) {
      restoringRef.current = true;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          const cur = scrollRef.current;
          restoringRef.current = false;
          if (!cur) return;
          const range = scrollRange(cur);
          cur.scrollLeft = saved.x * range.wMax;
          cur.scrollTop = saved.y * range.hMax;
          scan();
          saveView();
        });
      });
    } else {
      el.scrollTo({ top: 0, left: 0 });
      raf1 = requestAnimationFrame(scan);
    }
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      restoringRef.current = false;
    };
  }, [tab?.id, presenting, scan, saveView]);

  // Zoom changes are remembered immediately, including the initial tab view.
  useEffect(() => {
    if (!tab || restoringRef.current) return;
    saveView();
  }, [tab?.id, tab?.zoomMode, tab?.manualZoom, tab?.path, saveView]);

  const zoomAround = useCallback((nextRatio: number, clientX: number, clientY: number) => {
    const store = useApp.getState();
    const currentTab = store.tabs.find((t) => t.id === store.activeTabId);
    const el = scrollRef.current;
    if (!currentTab || !el) return;
    const current = zoomRatio(currentTab.id);
    if (current === null) return;
    const next = clampZoom(nextRatio);
    if (Math.abs(next - current) < 0.0005) return;
    const rect = el.getBoundingClientRect();
    let nearest: { page: number; u: number; v: number; dist: number } | null = null;
    for (const [key, frame] of Object.entries(frames.current)) {
      if (!frame) continue;
      const r = frame.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const dx = Math.max(0, r.left - clientX, clientX - r.right);
      const dy = Math.max(0, r.top - clientY, clientY - r.bottom);
      const dist = Math.hypot(dx, dy);
      if (nearest && dist >= nearest.dist) continue;
      nearest = { page: Number(key), u: (clientX - r.left) / r.width, v: (clientY - r.top) / r.height, dist };
    }
    if (!nearest) return;
    pendingAnchor.current = { page: nearest.page, u: nearest.u, v: nearest.v, cx: clientX - rect.left, cy: clientY - rect.top };
    zoomTo(currentTab.id, next);
  }, []);

  // Keep the document point under the cursor fixed while zooming, without waiting for a paint.
  useLayoutEffect(() => {
    const anchor = pendingAnchor.current;
    const el = scrollRef.current;
    pendingAnchor.current = null;
    if (!anchor || !el) return;
    const frame = frames.current[anchor.page];
    if (!frame) return;
    const fr = frame.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    el.scrollLeft += fr.left + anchor.u * fr.width - er.left - anchor.cx;
    el.scrollTop += fr.top + anchor.v * fr.height - er.top - anchor.cy;
  }, [tab?.zoomMode, tab?.manualZoom, tab?.id]);

  // Ctrl+scroll and trackpad pinch (reported as ctrl+wheel, or WebKit gesture events) zoom the page.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || presenting || !tab) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const current = zoomRatio(tab.id);
      if (current === null) return;
      zoomAround(current * wheelZoomFactor(e.deltaY, e.deltaMode), e.clientX, e.clientY);
    };
    let gestureBase: number | null = null;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureBase = zoomRatio(tab.id);
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (gestureBase === null || typeof ge.scale !== "number") return;
      const rect = el.getBoundingClientRect();
      zoomAround(gestureBase * ge.scale, ge.clientX ?? rect.left + rect.width / 2, ge.clientY ?? rect.top + rect.height / 2);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureBase = null;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    };
  }, [presenting, tab?.id, zoomAround]);

  // A touchpad pinch that the webview turned into page zoom arrives here (see lib/pinch.ts) as a zoom factor.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || presenting || !tab) return;
    let x: number | null = null;
    let y = 0;
    const track = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
    };
    const onPinch = (e: Event) => {
      const current = zoomRatio(tab.id);
      if (current === null) return;
      const rect = el.getBoundingClientRect();
      zoomAround(current * (e as CustomEvent<number>).detail, x ?? rect.left + rect.width / 2, x === null ? rect.top + rect.height / 2 : y);
    };
    el.addEventListener("pointermove", track);
    window.addEventListener("oort:pinch", onPinch);
    return () => {
      el.removeEventListener("pointermove", track);
      window.removeEventListener("oort:pinch", onPinch);
    };
  }, [presenting, tab?.id, zoomAround]);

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

  const stepPresentation = (delta: number) => {
    const store = useApp.getState();
    const current = store.tabs.find((t) => t.id === store.activeTabId);
    if (!current) return;
    store.goToPage(current.id, current.currentPage + delta);
  };

  if (presenting) {
    const size = tab.pageSizes[tab.currentPage];
    const scale = scaleForPage(size, "page-fit", 1, viewerSize);
    return (
      <div
        className="present-stage"
        ref={scrollRef}
        tabIndex={0}
        aria-label={`${tab.name} presentation, page ${tab.currentPage + 1} of ${tab.pageCount}`}
        onClick={(e) => {
          if (e.button !== 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          stepPresentation(e.clientX - rect.left < rect.width / 2 ? -1 : 1);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          stepPresentation(-1);
        }}
      >
        <PageView
          tabId={tab.id}
          pageIndex={tab.currentPage}
          size={size}
          scale={scale}
          tool={tool}
          hits={EMPTY_HITS}
          isCurrent
          presenting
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
            const visible = index >= range[0] && index <= range[1];
            if (!visible) {
              const dims = rotatedDims(size, scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize));
              return <Placeholder key={index} index={index} w={dims.w} h={dims.h} register={registerFrame} />;
            }
            const scale = scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize);
            return (
              <PageView
                key={`${tab.id}-${index}`}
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
