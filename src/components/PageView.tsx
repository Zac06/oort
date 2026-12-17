import { memo, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy, RenderTask } from "pdfjs-dist";
import { clientToNorm, clamp, rotatedDims, unrotatedDims } from "../lib/coords";
import { FONT_STACKS, LINE_HEIGHT, fitTextBox } from "../lib/annotations";
import { uid } from "../lib/tauri";
import type { Annotation, CommentAnn, HighlightAnn, ImageAnn, InkAnn, LatexAnn, PageSize, TextAnn, ToolMode } from "../lib/types";
import { docFor, useApp } from "../state/store";
import { Icon } from "./Icon";

export interface SearchHit {
  x: number;
  y: number;
  w: number;
  h: number;
  current: boolean;
}

interface Props {
  tabId: string;
  pageIndex: number;
  size: PageSize;
  scale: number;
  tool: ToolMode;
  hits: SearchHit[];
  isCurrent: boolean;
  presenting?: boolean;
  registerFrame: (pageIndex: number, el: HTMLDivElement | null) => void;
}

function inkPath(points: { x: number; y: number }[], size: PageSize): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${(p.x * size.w).toFixed(2)} ${(p.y * size.h).toFixed(2)}`).join(" ");
}

function moveAnn<T extends Annotation>(ann: T, dx: number, dy: number): T {
  return { ...ann, x: clamp(ann.x + dx, 0, Math.max(0, 1 - ann.w)), y: clamp(ann.y + dy, 0, Math.max(0, 1 - ann.h)) };
}

function resizeAnn<T extends Annotation>(ann: T, dx: number, dy: number, size: PageSize): T {
  if (ann.type === "text") {
    const w = clamp(ann.w + dx, 0.05, 1 - ann.x);
    return fitTextBox({ ...ann, w }, size.w, size.h) as T;
  }
  if (ann.type === "latex") {
    let w = clamp(ann.w + dx, 0.03, 1 - ann.x);
    const ratio = ann.h / ann.w;
    if (ann.y + w * ratio > 1) w = Math.max(0.03, (1 - ann.y) / ratio);
    return { ...ann, w, h: w * ratio };
  }
  const minW = ann.type === "highlight" ? 0.004 : 0.015;
  const minH = ann.type === "highlight" ? 0.004 : 0.015;
  let w = clamp(ann.w + dx, minW, 1 - ann.x);
  let h = clamp(ann.h + dy, minH, 1 - ann.y);
  if (ann.type === "comment") {
    const side = Math.max(w, h);
    w = Math.min(side, 1 - ann.x);
    h = Math.min(side * (size.w / size.h), 1 - ann.y);
  }
  return { ...ann, w, h };
}

function PageViewImpl({ tabId, pageIndex, size, scale, tool, hits, isCurrent, presenting = false, registerFrame }: Props) {
  const annotations = useApp((s) => s.tabs.find((t) => t.id === tabId)?.annotations) ?? EMPTY;
  const selectedId = useApp((s) => s.tabs.find((t) => t.id === tabId)?.selectedId ?? null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const editSession = useRef<string | null>(null);

  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [rendered, setRendered] = useState(false);
  const [openComment, setOpenComment] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number }[] | null>(null);
  const draftRef = useRef<{ x: number; y: number }[] | null>(null);

  const dims = rotatedDims(size, scale);
  const un = unrotatedDims(size, scale);
  // Whole CSS pixels: a fractional page box makes the compositor resample the page bitmap at fractional zooms.
  const cssW = Math.max(1, Math.round(un.w));
  const cssH = Math.max(1, Math.round(un.h));
  // Bitmap memory grows with zoom squared: cap the backing store (about 64 MB, 32 MB while presenting) and let CSS stretch the rest.
  const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt((presenting ? 8e6 : 16e6) / (cssW * cssH)));
  const pageAnns = annotations.filter((a) => a.page === pageIndex);

  useEffect(() => {
    let alive = true;
    setPage(null);
    setRendered(false);
    const doc = docFor(tabId);
    if (!doc) return;
    doc
      .getPage(pageIndex + 1)
      .then((p) => {
        if (alive) setPage(p);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tabId, pageIndex]);

  // pdf.js keeps each page's operator list and decoded images until told otherwise; this is what grows RAM while reading.
  useEffect(() => () => void page?.cleanup(), [page]);

  // Browsers keep a canvas's backing store until GC; zero it so scrolled-away pages give the memory back at once.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) canvas.width = canvas.height = 0;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const textDiv = textRef.current;
    if (!page || !canvas || !textDiv) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    let textLayer: TextLayer | null = null;
    let buffer: HTMLCanvasElement | null = null;
    // Resize at once (the old bitmap is stretched) and only start the sharp render after scrolling or zooming settles.
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    textDiv.replaceChildren();
    textDiv.style.setProperty("--scale-factor", String(scale));
    const timer = setTimeout(() => {
      // The frame is rotated with CSS (size.rot), so render the unrotated page; pdf.js would otherwise apply /Rotate a second time.
      const viewport = page.getViewport({ scale, rotation: 0 });
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);
      // Draw off-screen and swap, so a heavy page never shows blank while it renders.
      buffer = document.createElement("canvas");
      buffer.width = w;
      buffer.height = h;
      const ctx = buffer.getContext("2d");
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: scale * dpr, rotation: 0 }) });
      task.promise
        .then(async () => {
          if (cancelled || !buffer) return;
          canvas.width = w;
          canvas.height = h;
          canvas.getContext("2d")?.drawImage(buffer, 0, 0);
          buffer.width = buffer.height = 0;
          setRendered(true);
          if (presenting) return; // slides are not selectable, so skip the text layer
          const content = await page.getTextContent();
          if (cancelled) return;
          textLayer = new TextLayer({ textContentSource: content, container: textDiv, viewport });
          await textLayer.render();
        })
        .catch(() => undefined);
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (buffer) buffer.width = buffer.height = 0;
      try {
        task?.cancel();
      } catch {
        // render task may already be finished
      }
      try {
        textLayer?.cancel();
      } catch {
        // text layer may not be rendered yet
      }
    };
  }, [page, scale]);

  const toNorm = (clientX: number, clientY: number) => {
    const el = frameRef.current;
    if (!el) return { x: 0, y: 0 };
    return clientToNorm(clientX, clientY, el.getBoundingClientRect(), size, scale);
  };

  const beginGesture = (ann: Annotation, e: ReactPointerEvent, mode: "move" | "resize") => {
    if (tool !== "select" || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const store = useApp.getState();
    store.patchTab(tabId, { selectedId: ann.id });
    const origin = toNorm(e.clientX, e.clientY);
    const base = ann;
    let pushed = false;
    const move = (ev: PointerEvent) => {
      const cur = toNorm(ev.clientX, ev.clientY);
      const dx = cur.x - origin.x;
      const dy = cur.y - origin.y;
      if (!pushed) {
        if (Math.hypot(dx, dy) < 0.0012) return;
        useApp.getState().pushHistory(tabId);
        pushed = true;
      }
      useApp.getState().applyAnnotations(tabId, (prev) =>
        prev.map((a) => (a.id === ann.id ? (mode === "move" ? moveAnn(base, dx, dy) : resizeAnn(base, dx, dy, size)) : a)),
      );
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onFramePointerDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest(".ann, .ann-comment-bubble")) return;
    if (useApp.getState().tabs.find((t) => t.id === tabId)?.selectedId) {
      useApp.getState().patchTab(tabId, { selectedId: null });
    }
    setOpenComment(null);
  };

  const onHighlightMouseUp = (e: ReactMouseEvent) => {
    if (tool !== "highlight") return;
    const sel = window.getSelection();
    const frame = frameRef.current;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !frame) return;
    const range = sel.getRangeAt(0);
    if (!frame.contains(range.commonAncestorContainer)) return;
    const frameRect = frame.getBoundingClientRect();
    const color = useApp.getState().settings.highlightLast;
    const created: HighlightAnn[] = [];
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 2 || r.height < 2) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < frameRect.left || cx > frameRect.right || cy < frameRect.top || cy > frameRect.bottom) continue;
      const a = toNorm(r.left, r.top);
      const b = toNorm(r.right, r.bottom);
      let x = Math.min(a.x, b.x);
      let y = Math.min(a.y, b.y);
      let w = Math.abs(b.x - a.x);
      let h = Math.abs(b.y - a.y);
      x = clamp(x, 0, 1);
      y = clamp(y, 0, 1);
      w = Math.min(w, 1 - x);
      h = Math.min(h, 1 - y);
      if (w < 0.003 || h < 0.002) continue;
      created.push({ id: uid(), type: "highlight", page: pageIndex, x, y, w, h, color });
    }
    sel.removeAllRanges();
    void e;
    if (created.length > 0) {
      useApp.getState().commitAnnotations(tabId, (prev) => [...prev, ...created]);
    }
  };

  const onOverlayPointerDown = (e: ReactPointerEvent) => {
    if (tool !== "comment" || e.button !== 0) return;
    e.stopPropagation();
    const p = toNorm(e.clientX, e.clientY);
    const iw = 22.5 / size.w;
    const ih = 22.5 / size.h;
    const ann: CommentAnn = {
      id: uid(),
      type: "comment",
      page: pageIndex,
      x: clamp(p.x - iw / 2, 0, 1 - iw),
      y: clamp(p.y - ih / 2, 0, 1 - ih),
      w: iw,
      h: ih,
      text: "",
      color: useApp.getState().settings.accent,
    };
    const store = useApp.getState();
    store.commitAnnotations(tabId, (prev) => [...prev, ann]);
    store.patchTab(tabId, { selectedId: ann.id, tool: "select" });
    setOpenComment(ann.id);
  };

  const onInkDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (tool !== "draw" || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const pts = [toNorm(e.clientX, e.clientY)];
    draftRef.current = pts;
    setDraft(pts);
  };
  const onInkMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draftRef.current) return;
    const pts = [...draftRef.current, toNorm(e.clientX, e.clientY)];
    draftRef.current = pts;
    setDraft(pts);
  };
  const onInkUp = () => {
    const pts = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!pts || pts.length < 2) return;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = clamp(Math.min(...xs), 0, 1);
    const y = clamp(Math.min(...ys), 0, 1);
    const w = Math.max(0.008, Math.min(Math.max(...xs) - x, 1 - x));
    const h = Math.max(0.008, Math.min(Math.max(...ys) - y, 1 - y));
    const { settings } = useApp.getState();
    const ann: InkAnn = { id: uid(), type: "ink", page: pageIndex, x, y, w, h, points: pts, color: settings.inkColor, width: settings.inkWidth };
    useApp.getState().commitAnnotations(tabId, (prev) => [...prev, ann]);
  };

  const liveUpdate = (annId: string, patch: Partial<Annotation>) => {
    useApp.getState().applyAnnotations(tabId, (prev) => prev.map((a) => (a.id === annId ? ({ ...a, ...patch } as Annotation) : a)));
  };

  const inkAnns = pageAnns.filter((a): a is InkAnn => a.type === "ink");

  return (
    <div
      ref={(el) => {
        frameRef.current = el;
        registerFrame(pageIndex, el);
      }}
      className={`page-frame${isCurrent ? " current" : ""}`}
      style={{ width: dims.w, height: dims.h }}
      data-page={pageIndex}
      onPointerDown={onFramePointerDown}
      onMouseUp={onHighlightMouseUp}
    >
      <div className="page-number-tag">{pageIndex + 1}</div>
      <div
        className="page-rotator"
        style={{
          width: cssW,
          height: cssH,
          left: Math.round((dims.w - cssW) / 2),
          top: Math.round((dims.h - cssH) / 2),
          transform: size.rot ? `rotate(${size.rot}deg)` : undefined,
        }}
      >
        <canvas ref={canvasRef} className="page-canvas" />
        {!rendered && <div className="page-placeholder">…</div>}
        <div ref={textRef} className={`textLayer${tool === "draw" || tool === "comment" ? " drawing" : ""}`} />
        <div className={`page-overlay tool-${tool}`} onPointerDown={onOverlayPointerDown}>
          {hits.map((hit, i) => (
            <div
              key={i}
              className={`search-hit${hit.current ? " current" : ""}`}
              style={{ left: `${hit.x * 100}%`, top: `${hit.y * 100}%`, width: `${hit.w * 100}%`, height: `${hit.h * 100}%` }}
            />
          ))}

          {pageAnns.map((ann) => {
            const selected = selectedId === ann.id;
            const box = { left: `${ann.x * 100}%`, top: `${ann.y * 100}%`, width: `${ann.w * 100}%`, height: `${ann.h * 100}%` };

            if (ann.type === "highlight") {
              return (
                <div
                  key={ann.id}
                  className={`ann ann-highlight${selected ? " selected" : ""}`}
                  style={{ ...box, background: ann.color, opacity: 0.42 }}
                  onPointerDown={(e) => beginGesture(ann, e, "move")}
                >
                  {selected && <div className="ann-handle" onPointerDown={(e) => beginGesture(ann, e, "resize")} />}
                </div>
              );
            }

            if (ann.type === "text") {
              const a = ann as TextAnn;
              const fontStyle = {
                fontFamily: FONT_STACKS[a.font],
                fontSize: a.size * scale,
                lineHeight: LINE_HEIGHT,
                fontWeight: a.bold ? 700 : 400,
                fontStyle: a.italic ? "italic" : "normal",
                color: a.color,
                textDecoration: [a.underline ? "underline" : "", a.strike ? "line-through" : ""].filter(Boolean).join(" ") || "none",
              };
              return (
                <div
                  key={ann.id}
                  className={`ann ann-text${selected ? " selected" : ""}`}
                  style={box}
                  onPointerDown={(e) => {
                    if (tool === "select") {
                      e.stopPropagation();
                      if (selectedId !== ann.id) useApp.getState().patchTab(tabId, { selectedId: ann.id });
                    }
                  }}
                >
                  {selected && tool === "select" && (
                    <>
                      <div className="ann-move-bar" onPointerDown={(e) => beginGesture(ann, e, "move")}>
                        <Icon name="sliders" size={11} /> move
                      </div>
                      <div className="ann-handle e" onPointerDown={(e) => beginGesture(ann, e, "resize")} />
                    </>
                  )}
                  <textarea
                    aria-label="Text box"
                    spellCheck={false}
                    autoFocus={a.text === "" && selected && tool === "select"}
                    readOnly={tool !== "select"}
                    value={a.text}
                    style={fontStyle}
                    placeholder="Type here"
                    onFocus={() => {
                      if (tool !== "select") return;
                      useApp.getState().patchTab(tabId, { selectedId: ann.id });
                      if (editSession.current !== ann.id) {
                        useApp.getState().pushHistory(tabId);
                        editSession.current = ann.id;
                      }
                    }}
                    onBlur={() => {
                      if (editSession.current === ann.id) editSession.current = null;
                    }}
                    onChange={(e) => {
                      const next = fitTextBox({ ...a, text: e.target.value }, size.w, size.h);
                      liveUpdate(ann.id, { text: next.text, h: next.h });
                    }}
                  />
                </div>
              );
            }

            if (ann.type === "comment") {
              return (
                <div key={ann.id} className="ann" style={box}>
                  <div
                    className={`ann-comment${selected ? " selected" : ""}`}
                    style={{ width: "100%", height: "100%", background: ann.color }}
                    title={ann.text || "Comment"}
                    onPointerDown={(e) => {
                      if (tool !== "select") return;
                      setOpenComment(ann.id);
                      beginGesture(ann, e, "move");
                    }}
                  >
                    <Icon name="comment" size={Math.max(9, Math.min(ann.w * un.w, ann.h * un.h) * 0.55)} />
                  </div>
                  {openComment === ann.id && (
                    <div
                      className="ann-comment-bubble"
                      style={{ left: ann.x + ann.w > 0.62 ? undefined : 0, right: ann.x + ann.w > 0.62 ? 0 : undefined, top: "100%", marginTop: 6 }}
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <textarea
                        aria-label="Comment text"
                        autoFocus={ann.text === ""}
                        placeholder="Write a comment…"
                        value={ann.text}
                        onFocus={() => {
                          if (editSession.current !== ann.id) {
                            useApp.getState().pushHistory(tabId);
                            editSession.current = ann.id;
                          }
                        }}
                        onBlur={() => {
                          editSession.current = null;
                        }}
                        onChange={(e) => liveUpdate(ann.id, { text: e.target.value } as Partial<CommentAnn>)}
                      />
                      <div className="bubble-actions">
                        <button
                          className="btn small danger"
                          onClick={() => {
                            useApp.getState().commitAnnotations(tabId, (prev) => prev.filter((a) => a.id !== ann.id));
                            setOpenComment(null);
                          }}
                        >
                          Delete
                        </button>
                        <button className="btn small primary" onClick={() => setOpenComment(null)}>
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            if (ann.type === "image") {
              const a = ann as ImageAnn;
              return (
                <div key={ann.id} className={`ann ann-image${selected ? " selected" : ""}`} style={box} onPointerDown={(e) => beginGesture(a, e, "move")}>
                  <img src={a.dataUrl} alt={a.kind === "signature" ? "Signature" : "Inserted image"} draggable={false} />
                  {selected && <div className="ann-handle" onPointerDown={(e) => beginGesture(a, e, "resize")} />}
                </div>
              );
            }

            if (ann.type === "latex") {
              const a = ann as LatexAnn;
              return (
                <div key={ann.id} className={`ann ann-latex${selected ? " selected" : ""}`} style={box}>
                  <div dangerouslySetInnerHTML={{ __html: a.svg }} />
                  <div className="ann-drag-surface" onPointerDown={(e) => beginGesture(a, e, "move")} />
                  {selected && <div className="ann-handle" onPointerDown={(e) => beginGesture(a, e, "resize")} />}
                </div>
              );
            }

            return null;
          })}

          {inkAnns.map((a) => (
            <div
              key={`hit-${a.id}`}
              className={`ann ann-ink-hit${selectedId === a.id ? " selected" : ""}`}
              style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%`, cursor: "move" }}
              onPointerDown={(e) => beginGesture(a, e, "move")}
            />
          ))}
          <svg
            className={`ann-ink-svg${tool === "draw" ? " drawing" : ""}`}
            viewBox={`0 0 ${size.w} ${size.h}`}
            preserveAspectRatio="none"
            onPointerDown={onInkDown}
            onPointerMove={onInkMove}
            onPointerUp={onInkUp}
            onPointerCancel={onInkUp}
          >
            {inkAnns.map((a) => (
              <path key={a.id} d={inkPath(a.points, size)} fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" />
            ))}
            {draft && draft.length > 1 && (
              <path
                d={inkPath(draft, size)}
                fill="none"
                stroke={useApp.getState().settings.inkColor}
                strokeWidth={useApp.getState().settings.inkWidth}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
        </div>
      </div>
    </div>
  );
}

const EMPTY: Annotation[] = [];

export const PageView = memo(PageViewImpl);
