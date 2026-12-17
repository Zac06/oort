import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChatPanel } from "./components/ChatPanel";
import { DictationBar } from "./components/DictationBar";
import { PasswordPrompt } from "./components/PasswordPrompt";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TabBar } from "./components/TabBar";
import { Toasts } from "./components/Toasts";
import { Toolbar } from "./components/Toolbar";
import { ToolsPanel } from "./components/ToolsPanel";
import { UpdateChecker } from "./components/UpdateChecker";
import { Viewer } from "./components/Viewer";
import { loadDemoIfRequested } from "./demo";
import { enterPresentation, exitPresentation } from "./lib/present";
import { installPinchGuard } from "./lib/pinch";
import { printTab } from "./lib/print";
import { isTauri, startupFiles } from "./lib/tauri";
import { PANEL_LIMITS } from "./lib/types";
import { zoomIn, zoomOut, zoomReset } from "./lib/zoom";
import { activeTab, openBrowserFile, openWithDialog, reopenClosedTab, stepTab, useApp } from "./state/store";

let startupHandled = false;

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

function PanelResizer({
  side,
  width,
  workspaceRef,
}: {
  side: "left" | "right";
  width: number;
  workspaceRef: { current: HTMLDivElement | null };
}) {
  const limits = PANEL_LIMITS[side];
  const label = side === "left" ? "Resize pages panel" : "Resize right panel";

  const clampWidth = (raw: number, workspaceWidth: number) => {
    const maxByWorkspace = side === "left" ? workspaceWidth * 0.45 : workspaceWidth * 0.62;
    const max = Math.min(limits.max, Math.max(limits.min, maxByWorkspace));
    return Math.round(Math.min(Math.max(raw, limits.min), max));
  };
  const setWidth = (next: number) => {
    useApp.getState().updateSettings(side === "left" ? { leftPanelWidth: next } : { rightPanelWidth: next });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const ws = workspaceRef.current;
    if (!ws) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const rect = ws.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const raw = side === "left" ? ev.clientX - rect.left : rect.right - ev.clientX;
      setWidth(clampWidth(raw, rect.width));
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      document.body.classList.remove("resizing-panel");
      handle.classList.remove("dragging");
    };
    handle.classList.add("dragging");
    document.body.classList.add("resizing-panel");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const step = e.shiftKey ? 40 : 16;
    let delta = 0;
    if (e.key === "ArrowLeft") delta = side === "left" ? -step : step;
    else if (e.key === "ArrowRight") delta = side === "left" ? step : -step;
    else return;
    e.preventDefault();
    setWidth(clampWidth(width + delta, ws.getBoundingClientRect().width));
  };

  return (
    <div
      className="panel-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

export default function App() {
  const ready = useApp((s) => s.ready);
  const theme = useApp((s) => s.settings.theme);
  const accent = useApp((s) => s.settings.accent);
  const leftOpen = useApp((s) => s.ui.leftOpen);
  const rightPanel = useApp((s) => s.ui.rightPanel);
  const presentation = useApp((s) => s.ui.presentation);
  const leftWidth = useApp((s) => s.settings.leftPanelWidth);
  const rightWidth = useApp((s) => s.settings.rightPanelWidth);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);

  useEffect(() => {
    void useApp.getState().init();
  }, []);

  useEffect(() => {
    if (!ready || startupHandled) return;
    startupHandled = true;
    void (async () => {
      for (const path of await startupFiles()) await useApp.getState().openFromPath(path);
      await loadDemoIfRequested();
    })();
  }, [ready]);

  // Theme and accent are applied as CSS custom properties on the root element.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && media.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
      document.documentElement.style.setProperty("--accent", accent);
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme, accent]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (useApp.getState().tabs.some((t) => t.dirty)) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Drag and drop: Tauri delivers real file paths; the web preview reads dropped File objects.
  useEffect(() => {
    if (!ready) return;
    if (isTauri) {
      let unlisten: (() => void) | undefined;
      let disposed = false;
      void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
        const stop = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setDragOver(true);
          } else if (payload.type === "drop") {
            setDragOver(false);
            for (const path of payload.paths) {
              if (/\.pdf$/i.test(path)) void useApp.getState().openFromPath(path);
            }
          } else {
            setDragOver(false);
          }
        });
        if (disposed) stop();
        else unlisten = stop;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    }
    let depth = 0;
    const onEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      depth += 1;
      setDragOver(true);
    };
    const onOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragOver(false);
      for (const file of Array.from(e.dataTransfer?.files ?? [])) {
        if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) void openBrowserFile(file);
      }
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [ready]);

  // Keep trackpad pinch / Ctrl+wheel from zooming the whole webview; the viewer zooms the document itself.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    };
    const onGesture = (e: Event) => e.preventDefault();
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("gesturestart", onGesture);
    window.addEventListener("gesturechange", onGesture);
    window.addEventListener("gestureend", onGesture);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("gesturestart", onGesture);
      window.removeEventListener("gesturechange", onGesture);
      window.removeEventListener("gestureend", onGesture);
    };
  }, []);

  useEffect(() => installPinchGuard(), []);

  // Leaving browser fullscreen (Esc or system gesture) also leaves presentation mode.
  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && useApp.getState().ui.presentation) void exitPresentation();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!presentation) return;
    setHintVisible(true);
    const timer = setTimeout(() => setHintVisible(false), 2600);
    return () => clearTimeout(timer);
  }, [presentation]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const store = useApp.getState();
      if (store.ui.settingsOpen || store.ui.toolDialog || store.passwordPrompt) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const typing = isTypingTarget(e.target);
      const tab = activeTab(store);

      if (store.ui.presentation) {
        if (e.key === "Escape") {
          e.preventDefault();
          void exitPresentation();
          return;
        }
        if (tab) {
          if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "PageDown" || e.key === " ") {
            e.preventDefault();
            if (tab.currentPage < tab.pageCount - 1) store.goToPage(tab.id, tab.currentPage + 1);
            return;
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") {
            e.preventDefault();
            if (tab.currentPage > 0) store.goToPage(tab.id, tab.currentPage - 1);
            return;
          }
          if (e.key === "Home") {
            e.preventDefault();
            store.goToPage(tab.id, 0);
            return;
          }
          if (e.key === "End") {
            e.preventDefault();
            store.goToPage(tab.id, tab.pageCount - 1);
            return;
          }
        }
        if (!mod) return;
      }

      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        stepTab(e.shiftKey ? -1 : 1);
        return;
      }
      if (mod && e.shiftKey && key === "t") {
        e.preventDefault();
        void reopenClosedTab();
        return;
      }
      if (e.key === "F5") {
        e.preventDefault();
        void enterPresentation();
        return;
      }
      if (mod && key === "o") {
        e.preventDefault();
        void openWithDialog(false);
        return;
      }
      if (mod && key === "f") {
        if (!tab) return;
        e.preventDefault();
        if (store.ui.search.open) {
          const input = document.querySelector<HTMLInputElement>(".search-bar input");
          input?.focus();
          input?.select();
        } else {
          store.setUi({ search: { ...store.ui.search, open: true } });
        }
        return;
      }
      if (mod && key === "s") {
        if (!tab) return;
        e.preventDefault();
        void store.saveTab(tab.id, e.shiftKey);
        return;
      }
      if (mod && key === "w") {
        if (!tab) return;
        e.preventDefault();
        store.closeTab(tab.id);
        return;
      }
      if (mod && key === "p") {
        if (!tab) return;
        e.preventDefault();
        void printTab(tab.id);
        return;
      }
      if (mod && key === "z" && !e.shiftKey) {
        if (!tab || typing) return;
        e.preventDefault();
        store.undo(tab.id);
        return;
      }
      if ((mod && key === "y") || (mod && e.shiftKey && key === "z")) {
        if (!tab || typing) return;
        e.preventDefault();
        store.redo(tab.id);
        return;
      }
      if (mod && (e.key === "=" || e.key === "+")) {
        if (!tab) return;
        e.preventDefault();
        zoomIn(tab.id);
        return;
      }
      if (mod && e.key === "-") {
        if (!tab) return;
        e.preventDefault();
        zoomOut(tab.id);
        return;
      }
      if (mod && e.key === "0") {
        if (!tab) return;
        e.preventDefault();
        zoomReset(tab.id);
        return;
      }
      if (e.key === "Escape" && !typing) {
        if (tab?.selectedId) store.patchTab(tab.id, { selectedId: null });
        else if (tab && tab.tool !== "select") store.patchTab(tab.id, { tool: "select" });
        else if (store.ui.search.open) store.setUi({ search: { ...store.ui.search, open: false } });
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !typing && tab?.selectedId) {
        e.preventDefault();
        const id = tab.selectedId;
        store.commitAnnotations(tab.id, (prev) => prev.filter((a) => a.id !== id));
        store.patchTab(tab.id, { selectedId: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!ready) {
    return <div className="app" />;
  }

  return (
    <div className={`app${presentation ? " presenting" : ""}`}>
      <TabBar />
      <Toolbar />
      <div className="workspace" ref={workspaceRef}>
        {leftOpen && !presentation && (
          <>
            <Sidebar />
            <PanelResizer side="left" width={leftWidth} workspaceRef={workspaceRef} />
          </>
        )}
        <Viewer />
        {rightPanel !== "none" && !presentation && (
          <>
            <PanelResizer side="right" width={rightWidth} workspaceRef={workspaceRef} />
            <aside className="right-panel" style={{ width: rightWidth }} aria-label={rightPanel === "tools" ? "Tools" : "Assistant"}>
              {rightPanel === "tools" ? <ToolsPanel /> : <ChatPanel />}
            </aside>
          </>
        )}
        {dragOver && <div className="drop-overlay">Drop PDFs to open</div>}
      </div>
      <StatusBar />
      {presentation && <div className={`present-hint${hintVisible ? " show" : ""}`}>← → or click a side · right-click back · Esc to exit</div>}
      <DictationBar />
      <SettingsDialog />
      <PasswordPrompt />
      <Toasts />
      <UpdateChecker />
      <div id="print-root" />
    </div>
  );
}
