import { useState } from "react";
import { FONT_LABELS, fitTextBox, latexSizePt } from "../lib/annotations";
import { latexToSvg } from "../lib/latex";
import { clamp } from "../lib/coords";
import { uid } from "../lib/tauri";
import { HIGHLIGHT_PALETTE, type Annotation, type FontKey, type ImageAnn, type LatexAnn, type PageSize, type TextAnn } from "../lib/types";
import { useApp } from "../state/store";
import { Icon } from "./Icon";

export function rememberHighlight(color: string) {
  const store = useApp.getState();
  const settings = store.settings;
  const recent = [color, ...settings.highlightRecent.filter((c) => c.toLowerCase() !== color.toLowerCase())].slice(0, 6);
  store.updateSettings({ highlightLast: color, highlightRecent: recent });
}

interface Props {
  tabId: string;
  ann: Annotation;
  size: PageSize;
}

export function PropertiesBar({ tabId, ann, size }: Props) {
  const [latexDraft, setLatexDraft] = useState<string | null>(null);
  const [error, setError] = useState("");

  const commit = (updater: (a: Annotation) => Annotation) => {
    const store = useApp.getState();
    store.commitAnnotations(tabId, (prev) => prev.map((a) => (a.id === ann.id ? updater(a) : a)));
  };

  const remove = () => {
    const store = useApp.getState();
    store.commitAnnotations(tabId, (prev) => prev.filter((a) => a.id !== ann.id));
    store.patchTab(tabId, { selectedId: null });
  };

  const replaceImage = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        let w = ann.w;
        let h = (w * size.w * (img.height / img.width)) / size.h;
        if (ann.y + h > 1) {
          h = 1 - ann.y;
          w = (h * size.h * (img.width / img.height)) / size.w;
        }
        commit((a) => ({ ...(a as ImageAnn), dataUrl, w, h }));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="properties-bar" role="toolbar" aria-label="Annotation properties">
      {ann.type === "text" && (
        <>
          <div className="field">
            <select
              aria-label="Font"
              value={ann.font}
              onChange={(e) => {
                const font = e.target.value as FontKey;
                commit((a) => fitTextBox({ ...(a as TextAnn), font }, size.w, size.h));
              }}
            >
              {(Object.keys(FONT_LABELS) as FontKey[]).map((key) => (
                <option key={key} value={key}>
                  {FONT_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <input
              type="number"
              aria-label="Font size"
              min={6}
              max={144}
              value={ann.size}
              style={{ width: 58 }}
              onChange={(e) => {
                const value = clamp(parseFloat(e.target.value) || 12, 6, 144);
                commit((a) => fitTextBox({ ...(a as TextAnn), size: value }, size.w, size.h));
              }}
            />
            <span>pt</span>
          </div>
          <div className="divider" />
          {(
            [
              ["bold", "B", 700],
              ["italic", "I", 400],
              ["underline", "U", 400],
              ["strike", "S", 400],
            ] as const
          ).map(([key, label, weight]) => (
            <button
              key={key}
              className={`icon-btn${ann[key] ? " active" : ""}`}
              aria-label={key}
              aria-pressed={ann[key]}
              style={{ fontWeight: weight, fontStyle: key === "italic" ? "italic" : "normal", textDecoration: key === "underline" ? "underline" : key === "strike" ? "line-through" : "none", fontFamily: "var(--font-display)", fontSize: 15 }}
              onClick={() => commit((a) => fitTextBox({ ...(a as TextAnn), [key]: !(a as TextAnn)[key] }, size.w, size.h))}
            >
              {label}
            </button>
          ))}
          <div className="divider" />
          <div className="field">
            <span>Colour</span>
            <input
              type="color"
              aria-label="Text colour"
              value={ann.color}
              onChange={(e) => commit((a) => ({ ...(a as TextAnn), color: e.target.value }))}
            />
          </div>
        </>
      )}

      {ann.type === "highlight" && (
        <>
          <div className="field">
            <span>Highlight</span>
            {HIGHLIGHT_PALETTE.map((c) => (
              <button
                key={c.value}
                className="swatch-btn"
                title={c.name}
                aria-label={`Highlight ${c.name}`}
                style={{ padding: 5 }}
                onClick={() => {
                  rememberHighlight(c.value);
                  commit((a) => ({ ...(a as typeof ann), color: c.value }));
                }}
              >
                <span className="swatch" style={{ background: c.value }} />
              </button>
            ))}
            <input
              type="color"
              aria-label="Custom highlight colour"
              value={ann.color}
              onChange={(e) => {
                const color = e.target.value;
                rememberHighlight(color);
                commit((a) => ({ ...(a as typeof ann), color }));
              }}
            />
          </div>
        </>
      )}

      {ann.type === "ink" && (
        <>
          <div className="field">
            <span>Ink</span>
            <input type="color" aria-label="Ink colour" value={ann.color} onChange={(e) => commit((a) => ({ ...(a as typeof ann), color: e.target.value }))} />
          </div>
          <div className="field">
            <span>Width</span>
            <input
              type="range"
              aria-label="Ink width"
              min={1}
              max={10}
              step={0.5}
              value={ann.width}
              onChange={(e) => commit((a) => ({ ...(a as typeof ann), width: parseFloat(e.target.value) }))}
            />
            <span>{ann.width} pt</span>
          </div>
        </>
      )}

      {ann.type === "comment" && (
        <div className="field">
          <span>Note colour</span>
          <input type="color" aria-label="Note colour" value={ann.color} onChange={(e) => commit((a) => ({ ...(a as typeof ann), color: e.target.value }))} />
        </div>
      )}

      {ann.type === "image" && (
        <div className="field">
          <label className="btn small">
            <Icon name="image" size={14} /> Replace image
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) replaceImage(file);
                e.target.value = "";
              }}
            />
          </label>
          <span className="hint">PNG, JPEG or WebP</span>
        </div>
      )}

      {ann.type === "latex" && (
        <>
          <div className="field grow" style={{ minWidth: 220 }}>
            <span>LaTeX</span>
            <input
              type="text"
              aria-label="LaTeX source"
              className="grow"
              style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}
              value={latexDraft ?? ann.latex}
              onChange={(e) => {
                setLatexDraft(e.target.value);
                setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              onBlur={() => {
                const source = latexDraft;
                if (source === null || source === ann.latex || !source.trim()) return;
                try {
                  const out = latexToSvg(source, ann.size);
                  const wPt = Math.min(out.widthPt, size.w * (1 - ann.x));
                  const ratio = out.heightPt / out.widthPt;
                  const w = wPt / size.w;
                  const h = w * ratio * (size.w / size.h);
                  commit((a) => ({ ...(a as LatexAnn), latex: source, svg: out.svg, w, h: Math.min(h, 1 - ann.y) }));
                  setLatexDraft(null);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Invalid LaTeX");
                }
              }}
            />
          </div>
          <button
            className="btn small"
            onClick={() => {
              if (latexDraft === null) return;
              try {
                const out = latexToSvg(latexDraft, ann.size);
                const wPt = Math.min(out.widthPt, size.w * (1 - ann.x));
                const w = wPt / size.w;
                const h = w * (out.heightPt / out.widthPt) * (size.w / size.h);
                commit((a) => ({ ...(a as LatexAnn), latex: latexDraft, svg: out.svg, w, h: Math.min(h, 1 - ann.y) }));
                setLatexDraft(null);
                setError("");
              } catch (err) {
                setError(err instanceof Error ? err.message : "Invalid LaTeX");
              }
            }}
          >
            Render
          </button>
          {error && <span className="error-text">{error}</span>}
        </>
      )}

      <div className="divider" />
      <button className="icon-btn" aria-label="Delete annotation" title="Delete (Del)" onClick={remove}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  );
}

export function makeLatexAnnotation(latex: string, pageIndex: number, size: PageSize): LatexAnn {
  const out = latexToSvg(latex, 14);
  const wPt = Math.min(out.widthPt, size.w * 0.7);
  const w = wPt / size.w;
  const h = w * (out.heightPt / out.widthPt) * (size.w / size.h);
  return {
    id: uid(),
    type: "latex",
    page: pageIndex,
    x: Math.max(0.04, (1 - w) / 2),
    y: Math.max(0.04, (1 - h) / 2),
    w,
    h,
    latex,
    svg: out.svg,
    size: 14,
  };
}

export { latexSizePt };
