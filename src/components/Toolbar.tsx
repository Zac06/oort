import { useEffect, useRef, useState, type ReactNode } from "react";
import { newTextAnn } from "../lib/annotations";
import { scaleForPage, zoomPercent } from "../lib/coords";
import { startDictation, transcribeFileToTextBox } from "../lib/dictation";
import { latexToSvg } from "../lib/latex";
import { enterPresentation } from "../lib/present";
import { printTab } from "../lib/print";
import { isTauri, uid } from "../lib/tauri";
import { HIGHLIGHT_PALETTE, type Annotation, type ImageAnn, type PageSize, type ToolMode, type ZoomMode } from "../lib/types";
import { activeTab, useApp } from "../state/store";
import { zoomIn, zoomOut, zoomRatio, zoomTo } from "../lib/zoom";
import { Dialog, ErrorLine } from "./Dialog";
import { Icon } from "./Icon";
import { rememberHighlight } from "./PropertiesBar";
import { MenuButton, type MenuItem } from "./MenuButton";
import { MODE_LABELS } from "./StatusBar";

function addAtCenter(make: (size: PageSize, pageIndex: number) => Annotation): void {
  const store = useApp.getState();
  const tab = activeTab(store);
  if (!tab) {
    store.toast("Open a PDF first.", "info");
    return;
  }
  const pageIndex = Math.min(tab.currentPage, tab.pageCount - 1);
  const size = tab.pageSizes[pageIndex];
  const ann = make(size, pageIndex);
  store.commitAnnotations(tab.id, (prev) => [...prev, ann]);
  store.patchTab(tab.id, { selectedId: ann.id, tool: "select" });
}

function LatexDialog({ onClose }: { onClose: () => void }) {
  const [source, setSource] = useState("\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}");
  const [error, setError] = useState("");

  let preview = "";
  try {
    preview = latexToSvg(source, 16).svg;
  } catch {
    preview = "";
  }

  const add = () => {
    try {
      const out = latexToSvg(source, 14);
      addAtCenter((size, pageIndex) => {
        const wPt = Math.min(out.widthPt, size.w * 0.7);
        const w = wPt / size.w;
        const h = w * (out.heightPt / out.widthPt) * (size.w / size.h);
        return {
          id: uid(),
          type: "latex",
          page: pageIndex,
          x: Math.max(0.02, (1 - w) / 2),
          y: Math.max(0.02, (1 - h) / 2),
          w,
          h,
          latex: source,
          svg: out.svg,
          size: 14,
        };
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid LaTeX");
    }
  };

  return (
    <Dialog
      title="Add formula"
      subtitle="TeX math is rendered with MathJax and saved into the PDF as a crisp image."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!source.trim()} onClick={add}>
            Add to page
          </button>
        </>
      }
    >
      <label className="field-label">
        LaTeX
        <textarea
          aria-label="LaTeX source"
          rows={3}
          autoFocus
          spellCheck={false}
          style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--line-strong)", background: "var(--surface)", resize: "vertical" }}
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setError("");
          }}
        />
      </label>
      <div className="latex-preview" aria-label="Formula preview">
        {preview ? <div dangerouslySetInnerHTML={{ __html: preview }} /> : <span className="hint">Nothing to preview</span>}
      </div>
      <ErrorLine message={error} />
    </Dialog>
  );
}

function Btn({
  label,
  icon,
  active,
  disabled,
  onClick,
  primary,
  title,
  children,
}: {
  label?: string;
  icon: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  primary?: boolean;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <button
      className={`tool-btn${active ? " active" : ""}${primary ? " primary" : ""}`}
      aria-label={label ?? title}
      aria-pressed={active}
      title={title ?? label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={17} />
      {label && <span>{label}</span>}
      {children}
    </button>
  );
}

export function Toolbar() {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
  const viewerSize = useApp((s) => s.ui.viewerSize);
  const leftOpen = useApp((s) => s.ui.leftOpen);
  const rightPanel = useApp((s) => s.ui.rightPanel);
  const searchOpen = useApp((s) => s.ui.search.open);
  const dictation = useApp((s) => s.ui.dictation);
  const setUi = useApp((s) => s.setUi);
  const toggleRightPanel = useApp((s) => s.toggleRightPanel);
  const signatures = useApp((s) => s.settings.signatures);
  const theme = useApp((s) => s.settings.theme);
  const highlightLast = useApp((s) => s.settings.highlightLast);
  const inkColor = useApp((s) => s.settings.inkColor);
  const inkWidth = useApp((s) => s.settings.inkWidth);

  const [latexOpen, setLatexOpen] = useState(false);
  const [sigMenu, setSigMenu] = useState<{ top: number; right: number } | null>(null);
  const sigRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!sigMenu) return;
    const onDown = (e: MouseEvent) => {
      if (sigRef.current && !sigRef.current.contains(e.target as Node)) setSigMenu(null);
    };
    const onResize = () => setSigMenu(null);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onResize);
    };
  }, [sigMenu]);

  const tabId = tab?.id ?? null;
  const tool: ToolMode = tab?.tool ?? "select";

  const setTool = (next: ToolMode) => {
    if (!tab) return;
    useApp.getState().patchTab(tab.id, { tool: next, selectedId: next === "select" ? tab.selectedId : null });
  };

  const addText = () => addAtCenter((size, pageIndex) => newTextAnn(size, pageIndex));

  const placeSignature = (dataUrl: string) => {
    setSigMenu(null);
    const img = new Image();
    img.onload = () => {
      addAtCenter((size, pageIndex): ImageAnn => {
        let w = 170 / size.w;
        let h = (w * size.w * (img.height / img.width)) / size.h;
        if (w > 0.5) {
          w = 0.5;
          h = (w * size.w * (img.height / img.width)) / size.h;
        }
        return { id: uid(), type: "image", kind: "signature", page: pageIndex, x: (1 - w) / 2, y: 0.62, w, h, dataUrl };
      });
    };
    img.src = dataUrl;
  };

  const onImagePicked = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        addAtCenter((size, pageIndex): ImageAnn => {
          let w = Math.min(0.5, (220 * (img.width / img.height)) / size.w);
          let h = (w * size.w * (img.height / img.width)) / size.h;
          if (h > 0.55) {
            h = 0.55;
            w = (h * size.h * (img.width / img.height)) / size.w;
          }
          return { id: uid(), type: "image", kind: "image", page: pageIndex, x: (1 - w) / 2, y: (1 - h) / 2, w, h, dataUrl };
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const openSignatureSettings = () => {
    setSigMenu(null);
    useApp.getState().setUi({ settingsOpen: true, settingsSection: "signatures" });
  };

  const openSearch = () => {
    setUi({ search: { ...useApp.getState().ui.search, open: true } });
  };

  const size = tab ? tab.pageSizes[tab.currentPage] ?? tab.pageSizes[0] : null;
  const percent = tab && size ? zoomPercent(scaleForPage(size, tab.zoomMode, tab.manualZoom, viewerSize)) : 100;

  const ratio = tabId ? zoomRatio(tabId) : null;
  const zoomItems: MenuItem[] = [
    ...(["auto", "page-fit", "page-width", "actual"] as ZoomMode[]).map((mode): MenuItem => ({
      label: MODE_LABELS[mode],
      checked: tab?.zoomMode === mode,
      onClick: () => tabId && useApp.getState().patchTab(tabId, { zoomMode: mode }),
    })),
    "separator",
    ...[0.5, 0.75, 1.25, 1.5, 2, 3].map((r): MenuItem => ({
      label: `${r * 100}%`,
      checked: tab?.zoomMode === "manual" && ratio !== null && Math.abs(ratio - r) < 0.005,
      onClick: () => tabId && zoomTo(tabId, r),
    })),
  ];

  return (
    <div className="toolbar" role="toolbar" aria-label="Main toolbar">
      <Btn icon="sidebar" title="Toggle pages panel" active={leftOpen} onClick={() => setUi({ leftOpen: !leftOpen })} />
      <Btn icon="folder" label="Open" title="Open a PDF (Ctrl+O)" onClick={() => void import("../state/store").then((m) => m.openWithDialog(false))} />
      <Btn
        icon="save"
        label="Save"
        title="Save changes into the PDF (Ctrl+S)"
        primary={!!tab?.dirty}
        disabled={!tab}
        onClick={() => tab && void useApp.getState().saveTab(tab.id, false)}
      />
      <Btn
        icon="file"
        title="Save as a new file (Ctrl+Shift+S)"
        disabled={!tab}
        onClick={() => tab && void useApp.getState().saveTab(tab.id, true)}
      />

      <div className="toolbar-sep" />
      <Btn icon="undo" title="Undo (Ctrl+Z)" disabled={!tab || tab.past.length === 0} onClick={() => tab && useApp.getState().undo(tab.id)} />
      <Btn icon="redo" title="Redo (Ctrl+Y)" disabled={!tab || tab.future.length === 0} onClick={() => tab && useApp.getState().redo(tab.id)} />

      <div className="toolbar-sep" />
      <div className="toolbar-group">
        <Btn icon="cursor" title="Select and edit" active={tool === "select"} disabled={!tab} onClick={() => setTool("select")} />
        <Btn icon="text" title="Add a text box" disabled={!tab} onClick={addText} />
        {isTauri && (
          <MenuButton
            className="tool-btn"
            title="Text box from speech"
            disabled={!tab || dictation !== "off"}
            items={[
              { label: "Dictate with the microphone", icon: "mic", onClick: () => void startDictation() },
              { label: "Transcribe an audio file…", icon: "audio", onClick: () => void transcribeFileToTextBox() },
              "separator",
              { label: "Speech settings…", icon: "settings", onClick: () => setUi({ settingsOpen: true, settingsSection: "speech" }) },
            ]}
          >
            <Icon name="mic" size={17} />
          </MenuButton>
        )}
        <Btn icon="marker" title="Highlight selected text" active={tool === "highlight"} disabled={!tab} onClick={() => setTool(tool === "highlight" ? "select" : "highlight")} />
        {tool === "highlight" && (
          <div className="toolbar-group inline-palette" aria-label="Highlight colour">
            {HIGHLIGHT_PALETTE.map((c) => (
              <button
                key={c.value}
                className="swatch-btn"
                title={c.name}
                aria-label={`Highlight ${c.name}`}
                aria-pressed={highlightLast.toLowerCase() === c.value.toLowerCase()}
                onClick={() => rememberHighlight(c.value)}
              >
                <span className="swatch" style={{ background: c.value }} />
              </button>
            ))}
            <input
              type="color"
              aria-label="Custom highlight colour"
              value={highlightLast}
              onChange={(e) => rememberHighlight(e.target.value)}
            />
          </div>
        )}
        <Btn icon="pen" title="Draw with ink" active={tool === "draw"} disabled={!tab} onClick={() => setTool(tool === "draw" ? "select" : "draw")} />
        {tool === "draw" && (
          <div className="toolbar-group inline-palette" aria-label="Ink options">
            <input
              type="color"
              aria-label="Ink colour"
              value={inkColor}
              onChange={(e) => useApp.getState().updateSettings({ inkColor: e.target.value })}
            />
            <input
              type="range"
              aria-label="Ink width"
              min={1}
              max={10}
              step={0.5}
              value={inkWidth}
              style={{ width: 76 }}
              onChange={(e) => useApp.getState().updateSettings({ inkWidth: parseFloat(e.target.value) })}
            />
            <span className="ink-width-label">{inkWidth} pt</span>
          </div>
        )}
        <Btn icon="comment" title="Place a comment note" active={tool === "comment"} disabled={!tab} onClick={() => setTool(tool === "comment" ? "select" : "comment")} />
        <Btn icon="sigma" title="Add a LaTeX formula" disabled={!tab} onClick={() => setLatexOpen(true)} />
        <Btn icon="image" title="Insert an image" disabled={!tab} onClick={() => imageRef.current?.click()} />
        <div className="menu-wrap" ref={sigRef}>
          <Btn
            icon="signature"
            title="Insert a signature"
            disabled={!tab}
            onClick={() => {
              if (sigMenu) {
                setSigMenu(null);
                return;
              }
              const rect = sigRef.current?.getBoundingClientRect();
              if (!rect) return;
              setSigMenu({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
            }}
          />
          {sigMenu && (
            <div className="menu" role="menu" aria-label="Signatures" style={{ top: sigMenu.top, right: sigMenu.right }}>
              {signatures.length === 0 ? (
                <button role="menuitem" onClick={openSignatureSettings}>
                  <Icon name="signature" size={15} /> Draw a signature in Settings…
                </button>
              ) : (
                signatures.map((sig) => (
                  <button key={sig.id} role="menuitem" onClick={() => placeSignature(sig.dataUrl)}>
                    <img src={sig.dataUrl} alt="" />
                    <span>Place signature</span>
                  </button>
                ))
              )}
              {signatures.length > 0 && (
                <button role="menuitem" onClick={openSignatureSettings}>
                  <Icon name="settings" size={15} /> Manage signatures…
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <input
        ref={imageRef}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onImagePicked(file);
          e.target.value = "";
        }}
      />

      <div className="toolbar-sep" />
      <Btn icon="zoom-out" title="Zoom out (Ctrl+−)" disabled={!tab} onClick={() => tabId && zoomOut(tabId)} />
      <MenuButton className="zoom-readout" title={`Zoom: ${tab ? MODE_LABELS[tab.zoomMode] : "none"}. Choose a mode or a size`} label="Zoom" disabled={!tab} items={zoomItems}>
        <span data-mode={tab?.zoomMode} className="zoom-label">
          {percent}%{tab && <span className="zoom-mode">{MODE_LABELS[tab.zoomMode]}</span>}
          <Icon name="chevron-down" size={12} />
        </span>
      </MenuButton>
      <Btn icon="zoom-in" title="Zoom in (Ctrl+=)" disabled={!tab} onClick={() => tabId && zoomIn(tabId)} />

      <div className="toolbar-spacer" />

      <Btn
        icon="search"
        title="Search in document (Ctrl+F)"
        active={searchOpen}
        disabled={!tab}
        onClick={() => {
          if (searchOpen) setUi({ search: { ...useApp.getState().ui.search, open: false } });
          else openSearch();
        }}
      />
      <Btn
        icon="present"
        title="Presentation mode (F5)"
        disabled={!tab}
        onClick={() => void enterPresentation()}
      />
      <Btn icon="print" title="Print with annotations (Ctrl+P)" disabled={!tab} onClick={() => tab && void printTab(tab.id)} />
      <Btn icon="sliders" label="Tools" title="Open the tools panel" active={rightPanel === "tools"} onClick={() => toggleRightPanel("tools")} />
      <Btn icon="chat" label="Chat" title="Open the assistant" active={rightPanel === "chat"} onClick={() => toggleRightPanel("chat")} />
      <Btn
        icon={theme === "dark" ? "sun" : "moon"}
        title="Switch light or dark theme"
        onClick={() => {
          const store = useApp.getState();
          const dark = document.documentElement.dataset.theme === "dark" || window.matchMedia("(prefers-color-scheme: dark)").matches;
          const isDark = store.settings.theme === "dark" || (store.settings.theme === "system" && dark);
          store.updateSettings({ theme: isDark ? "light" : "dark" });
        }}
      />
      <Btn icon="settings" title="Settings" onClick={() => useApp.getState().setUi({ settingsOpen: true, settingsSection: null })} />

      {latexOpen && <LatexDialog onClose={() => setLatexOpen(false)} />}
    </div>
  );
}
