import { memo, useEffect, useRef, useState } from "react";
import type { Bookmark } from "../lib/types";
import { docFor, useApp } from "../state/store";
import { Icon } from "./Icon";

const Thumb = memo(function Thumb({ tabId, pageIndex, size }: { tabId: string; pageIndex: number; size: { w: number; h: number; rot: number } }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const holder = holderRef.current;
    const canvas = canvasRef.current;
    if (!holder || !canvas) return;
    let cancelled = false;
    let started = false;
    const render = async () => {
      if (started) return;
      started = true;
      const doc = docFor(tabId);
      if (!doc) return;
      try {
        const page = await doc.getPage(pageIndex + 1);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const targetWidth = 120;
        const scale = targetWidth / base.width;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        page.cleanup(); // a thumbnail is drawn once; do not let pdf.js keep the page's data
      } catch {
        // thumbnail rendering is best-effort
      }
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void render();
          observer.disconnect();
        }
      },
      { root: holder.closest(".panel-scroll"), rootMargin: "300px" },
    );
    observer.observe(holder);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [tabId, pageIndex]);

  return (
    <div ref={holderRef} className="thumb-page" style={{ width: "100%", aspectRatio: size.rot === 90 || size.rot === 270 ? `${size.h} / ${size.w}` : `${size.w} / ${size.h}` }}>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%" }} />
    </div>
  );
});

function countBookmarks(items: Bookmark[]): number {
  return items.reduce((total, item) => total + 1 + countBookmarks(item.children), 0);
}

function BookmarkTree({ items, tabId, depth = 0 }: { items: Bookmark[]; tabId: string; depth?: number }) {
  return (
    <ul className="bookmark-list" style={depth > 0 ? { paddingLeft: depth * 14 } : undefined}>
      {items.map((item, index) => (
        <li key={`${depth}-${index}-${item.title}`}>
          {item.page !== null ? (
            <button
              className="bookmark-item"
              title={`Go to page ${item.page + 1}`}
              onClick={() => useApp.getState().goToPage(tabId, item.page as number)}
            >
              <Icon name="bookmark" size={13} />
              <span className="bookmark-title">{item.title}</span>
              <span className="bookmark-page">{item.page + 1}</span>
            </button>
          ) : (
            <span className="bookmark-item static">
              <Icon name="bookmark" size={13} />
              <span className="bookmark-title">{item.title}</span>
            </span>
          )}
          {item.children.length > 0 && <BookmarkTree items={item.children} tabId={tabId} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

export function Sidebar() {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const width = useApp((s) => s.settings.leftPanelWidth);
  const [view, setView] = useState<"pages" | "bookmarks">("pages");
  const thumbsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = thumbsRef.current?.querySelector(".thumb.active");
    el?.scrollIntoView({ block: "nearest" });
  }, [tab?.currentPage, tab?.id, view]);

  return (
    <aside className="left-panel" style={{ width }} aria-label="Pages">
      <div className="panel-head">
        <div className="panel-tabs" role="group" aria-label="Pages panel view">
          <button className="panel-tab" aria-pressed={view === "pages"} onClick={() => setView("pages")}>
            Pages
          </button>
          <button className="panel-tab" aria-pressed={view === "bookmarks"} onClick={() => setView("bookmarks")}>
            Bookmarks
          </button>
        </div>
        {tab && <span className="chip">{view === "pages" ? tab.pageCount : countBookmarks(tab.bookmarks)}</span>}
        <button className="icon-btn" aria-label="Hide pages panel" title="Hide pages panel" onClick={() => useApp.getState().setUi({ leftOpen: false })}>
          <Icon name="chevron-left" size={16} />
        </button>
      </div>
      <div className="panel-scroll">
        {!tab ? (
          <p className="empty-panel">Open a PDF to see its pages and bookmarks here.</p>
        ) : view === "pages" ? (
          <div className="thumbs" ref={thumbsRef}>
            {tab.pageSizes.map((size, index) => {
              const caption = tab.captions[index + 1];
              const isLabel = !caption || /^\d+$/.test(caption) || /^[ivxlcdm]+$/i.test(caption);
              return (
                <button
                  key={index}
                  className={`thumb${index === tab.currentPage ? " active" : ""}`}
                  onClick={() => useApp.getState().goToPage(tab.id, index)}
                  aria-label={`Go to page ${index + 1}${isLabel ? "" : `: ${caption}`}`}
                  aria-current={index === tab.currentPage ? "page" : undefined}
                >
                  <Thumb tabId={tab.id} pageIndex={index} size={size} />
                  <span className="thumb-cap">
                    <span className="thumb-num">p. {caption ?? index + 1}</span>
                    {!isLabel && <span className="thumb-caption">{caption}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ) : tab.bookmarks.length === 0 ? (
          <p className="empty-panel">This PDF has no bookmarks. Add a table of contents in your PDF editor and it will show up here.</p>
        ) : (
          <nav className="bookmarks" aria-label="Document bookmarks">
            <BookmarkTree items={tab.bookmarks} tabId={tab.id} />
          </nav>
        )}
      </div>
    </aside>
  );
}
