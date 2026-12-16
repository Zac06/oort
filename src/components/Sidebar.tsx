import { useEffect, useRef } from "react";
import { docFor, useApp } from "../state/store";
import { Icon } from "./Icon";

function Thumb({ tabId, pageIndex, size }: { tabId: string; pageIndex: number; size: { w: number; h: number } }) {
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
    <div ref={holderRef} className="thumb-page" style={{ width: "100%", aspectRatio: `${size.w} / ${size.h}` }}>
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}

export function Sidebar() {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const thumbsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = thumbsRef.current?.querySelector(".thumb.active");
    el?.scrollIntoView({ block: "nearest" });
  }, [tab?.currentPage, tab?.id]);

  return (
    <aside className="left-panel" aria-label="Pages">
      <div className="panel-head">
        <span className="panel-title">Pages</span>
        {tab && <span className="chip">{tab.pageCount}</span>}
        <button className="icon-btn" aria-label="Hide pages panel" title="Hide pages panel" onClick={() => useApp.getState().setUi({ leftOpen: false })}>
          <Icon name="chevron-left" size={16} />
        </button>
      </div>
      <div className="panel-scroll">
        {!tab ? (
          <p className="empty-panel">Open a PDF to see its pages here. Each entry shows the page label or the section title from the document outline.</p>
        ) : (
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
        )}
      </div>
    </aside>
  );
}
