import { create } from "zustand";
import { exportPdf } from "../lib/annotations";
import { clampZoom } from "../lib/coords";
import { indexPageText, isPasswordError, loadPdf, readBookmarks, readCaptions, readPageSizes, type PDFDocumentProxy } from "../lib/pdf";
import {
  DESKTOP_ONLY,
  baseName,
  downloadBlob,
  errorMessage,
  isTauri,
  pickSavePath,
  readBytes,
  stemName,
  storeLoad,
  storeSave,
  uid,
  writeBytes,
} from "../lib/tauri";
import {
  DEFAULT_SETTINGS,
  PANEL_LIMITS,
  type AiConfig,
  type Annotation,
  type Bookmark,
  type ChatMessage,
  type Conversation,
  type PageSize,
  type PageText,
  type Settings,
  type ToolMode,
  type ZoomMode,
} from "../lib/types";

export interface TabState {
  id: string;
  name: string;
  path: string | null;
  bytes: Uint8Array;
  pageCount: number;
  pageSizes: PageSize[];
  bookmarks: Bookmark[];
  captions: Record<number, string>;
  annotations: Annotation[];
  saved: string;
  past: Annotation[][];
  future: Annotation[][];
  currentPage: number;
  zoomMode: ZoomMode;
  manualZoom: number;
  dirty: boolean;
  selectedId: string | null;
  pageTexts: Record<number, PageText>;
  tool: ToolMode;
}

interface SavedView {
  zoomMode: ZoomMode;
  manualZoom: number;
  scrollX: number;
  scrollY: number;
}

const RECENT_MAX = 8;
// Paths of tabs closed this session, newest last, for Ctrl+Shift+T.
const closedPaths: string[] = [];
const docs = new Map<string, PDFDocumentProxy>();
const textJobs = new Map<string, Promise<PageText>>();
let docViews: Record<string, SavedView> = {};

type ViewDoc = Pick<TabState, "path" | "name" | "bytes">;

function docViewKey(tab: ViewDoc): string {
  return tab.path ?? `local:${tab.name}:${tab.bytes.byteLength}`;
}

export function savedScrollFor(tab: ViewDoc): { x: number; y: number } | null {
  const saved = docViews[docViewKey(tab)];
  if (!saved) return null;
  return { x: saved.scrollX, y: saved.scrollY };
}

export function docFor(tabId: string): PDFDocumentProxy | undefined {
  return docs.get(tabId);
}

export interface Toast {
  id: string;
  message: string;
  kind: "info" | "error" | "success";
  /** Optional button, e.g. "Open" after a conversion. */
  action?: { label: string; run: () => void };
}

export interface PasswordPrompt {
  name: string;
  resolve: (password: string | null) => void;
}

type RightPanel = "none" | "tools" | "chat";

interface AppState {
  ready: boolean;
  settings: Settings;
  tabs: TabState[];
  activeTabId: string | null;
  ui: {
    leftOpen: boolean;
    rightPanel: RightPanel;
    toolDialog: string | null;
    settingsOpen: boolean;
    settingsSection: string | null;
    presentation: boolean;
    updateInfo: { version: string; notes: string } | null;
    updateStatus: string;
    search: { query: string; open: boolean; hits: { page: number; x: number; y: number; w: number; h: number }[]; active: number; searching: boolean };
    nav: { tabId: string; page: number; nonce: number; rect?: { y: number; h: number } } | null;
    viewerSize: { w: number; h: number };
    dictation: "off" | "loading" | "listening" | "stopping";
  };
  passwordPrompt: PasswordPrompt | null;
  toasts: Toast[];
  conversations: Conversation[];
  activeConversationId: string | null;
  chatBusy: boolean;

  init: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => void;
  updateAi: (patch: Partial<AiConfig>) => void;
  setUi: (patch: Partial<AppState["ui"]>) => void;
  toggleRightPanel: (panel: Exclude<RightPanel, "none">) => void;
  goToPage: (tabId: string, page: number, rect?: { y: number; h: number }) => void;
  setSearch: (patch: Partial<AppState["ui"]["search"]>) => void;
  toast: (message: string, kind?: Toast["kind"], action?: Toast["action"]) => void;
  dismissToast: (id: string) => void;

  openDocument: (opts: { name: string; path: string | null; bytes: Uint8Array; password?: string }) => Promise<{ tabId: string } | { needsPassword: true }>;
  openFromPath: (path: string) => Promise<string | null>;
  closeTab: (id: string) => void;
  setActiveTab: (id: string) => void;
  patchTab: (id: string, patch: Partial<TabState>) => void;
  pushHistory: (id: string) => void;
  applyAnnotations: (id: string, next: Annotation[] | ((prev: Annotation[]) => Annotation[])) => void;
  commitAnnotations: (id: string, next: Annotation[] | ((prev: Annotation[]) => Annotation[])) => void;
  undo: (id: string) => void;
  redo: (id: string) => void;
  rememberView: (tabId: string, scrollX: number, scrollY: number) => void;
  saveTab: (id: string, saveAs: boolean) => Promise<boolean>;
  ensurePageText: (tabId: string, pageIndex: number) => Promise<PageText | null>;

  newConversation: () => string;
  selectConversation: (id: string | null) => void;
  deleteConversation: (id: string) => void;
  addMessage: (conversationId: string, message: ChatMessage) => void;
  patchMessage: (conversationId: string, messageId: string, patch: Partial<ChatMessage>) => void;
  setChatBusy: (busy: boolean) => void;
}

function mergeSettings(saved: Partial<Settings> | null): Settings {
  const base = DEFAULT_SETTINGS;
  const ai = saved?.ai;
  return {
    ...base,
    ...saved,
    highlightRecent: saved?.highlightRecent ?? base.highlightRecent,
    recentFiles: saved?.recentFiles ?? base.recentFiles,
    speech: { ...base.speech, ...(saved?.speech ?? {}) },
    inkColor: saved?.inkColor ?? base.inkColor,
    inkWidth: saved?.inkWidth ?? base.inkWidth,
    signatures: saved?.signatures ?? base.signatures,
    leftPanelWidth: Math.min(PANEL_LIMITS.left.max, Math.max(PANEL_LIMITS.left.min, saved?.leftPanelWidth ?? base.leftPanelWidth)),
    rightPanelWidth: Math.min(PANEL_LIMITS.right.max, Math.max(PANEL_LIMITS.right.min, saved?.rightPanelWidth ?? base.rightPanelWidth)),
    ai: {
      ...base.ai,
      ...(ai ?? {}),
      openai: { ...base.ai.openai, ...(ai?.openai ?? {}) },
      anthropic: { ...base.ai.anthropic, ...(ai?.anthropic ?? {}) },
      cli: {
        opencode: { ...base.ai.cli.opencode, ...(ai?.cli?.opencode ?? {}) },
        agy: { ...base.ai.cli.agy, ...(ai?.cli?.agy ?? {}) },
        codex: { ...base.ai.cli.codex, ...(ai?.cli?.codex ?? {}) },
        claude: { ...base.ai.cli.claude, ...(ai?.cli?.claude ?? {}) },
      },
    },
  };
}

function saveSoon(key: string, value: unknown) {
  const timers = saveSoon as unknown as { map?: Record<string, ReturnType<typeof setTimeout>> };
  const map = (timers.map ??= {});
  if (map[key]) clearTimeout(map[key]);
  map[key] = setTimeout(() => void storeSave(key, value), 400);
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  tabs: [],
  activeTabId: null,
  ui: {
    leftOpen: true,
    rightPanel: "none",
    toolDialog: null,
    settingsOpen: false,
    settingsSection: null,
    presentation: false,
    updateInfo: null,
    updateStatus: "",
    search: { query: "", open: false, hits: [], active: 0, searching: false },
    nav: null,
    viewerSize: { w: 0, h: 0 },
    dictation: "off",
  },
  passwordPrompt: null,
  toasts: [],
  conversations: [],
  activeConversationId: null,
  chatBusy: false,

  init: async () => {
    const [settings, chats, views] = await Promise.all([
      storeLoad<Partial<Settings> | null>("settings", null as Partial<Settings> | null),
      storeLoad<{ conversations: Conversation[]; activeId: string | null }>("chats", { conversations: [], activeId: null }),
      storeLoad<Record<string, SavedView> | null>("views", null as Record<string, SavedView> | null),
    ]);
    docViews = views && typeof views === "object" ? views : {};
    set({
      settings: mergeSettings(settings),
      conversations: chats.conversations ?? [],
      activeConversationId: chats.activeId ?? null,
      ready: true,
    });
  },

  updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
  updateAi: (patch) => set((s) => ({ settings: { ...s.settings, ai: { ...s.settings.ai, ...patch } } })),
  setUi: (patch) => set((s) => ({ ui: { ...s.ui, ...patch } })),
  toggleRightPanel: (panel) => set((s) => ({ ui: { ...s.ui, rightPanel: s.ui.rightPanel === panel ? "none" : panel } })),
  goToPage: (tabId, page, rect) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const clamped = Math.min(Math.max(0, page), tab.pageCount - 1);
    set((s) => ({
      ui: { ...s.ui, nav: { tabId, page: clamped, nonce: (s.ui.nav?.nonce ?? 0) + 1, rect } },
      tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, currentPage: clamped } : t)),
    }));
  },
  setSearch: (patch) => set((s) => ({ ui: { ...s.ui, search: { ...s.ui.search, ...patch } } })),
  toast: (message, kind = "info", action) => {
    const id = uid();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, kind, action }] }));
    setTimeout(() => get().dismissToast(id), kind === "error" || action ? 8000 : 4000);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  openDocument: async ({ name, path, bytes, password }) => {
    const existing = path ? get().tabs.find((t) => t.path === path) : undefined;
    if (existing) {
      set({ activeTabId: existing.id });
      return { tabId: existing.id };
    }
    let doc: PDFDocumentProxy;
    try {
      doc = await loadPdf(bytes, password);
    } catch (e) {
      if (isPasswordError(e)) {
        if (password === undefined) return { needsPassword: true };
        throw new Error("That password did not open the document.");
      }
      throw new Error(errorMessage(e));
    }
    const [pageSizes, bookmarks] = await Promise.all([readPageSizes(doc), readBookmarks(doc)]);
    const captions = await readCaptions(doc, bookmarks);
    const savedView = docViews[docViewKey({ name, path, bytes })];
    const id = uid();
    docs.set(id, doc);
    const tab: TabState = {
      id,
      name,
      path,
      bytes,
      pageCount: doc.numPages,
      pageSizes,
      bookmarks,
      captions,
      annotations: [],
      saved: "[]",
      past: [],
      future: [],
      currentPage: 0,
      zoomMode: savedView?.zoomMode ?? get().settings.defaultZoom,
      manualZoom: savedView ? clampZoom(savedView.manualZoom) : 1,
      dirty: false,
      selectedId: null,
      pageTexts: {},
      tool: "select",
    };
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: id }));
    if (path) get().updateSettings({ recentFiles: [{ path, name }, ...get().settings.recentFiles.filter((r) => r.path !== path)].slice(0, RECENT_MAX) });
    return { tabId: id };
  },

  openFromPath: async (path) => {
    if (!isTauri) {
      get().toast(DESKTOP_ONLY, "error");
      return null;
    }
    let bytes: Uint8Array;
    try {
      bytes = await readBytes(path);
    } catch (e) {
      // A moved or deleted file would otherwise stay in the recent list forever.
      get().updateSettings({ recentFiles: get().settings.recentFiles.filter((r) => r.path !== path) });
      get().toast(errorMessage(e), "error");
      return null;
    }
    try {
      const name = baseName(path);
      const res = await get().openDocument({ name, path, bytes });
      if ("needsPassword" in res) {
        const pw = await askPassword(name);
        if (pw === null) return null;
        const retry = await get().openDocument({ name, path, bytes, password: pw });
        return "tabId" in retry ? retry.tabId : null;
      }
      return res.tabId;
    } catch (e) {
      get().toast(errorMessage(e), "error");
      return null;
    }
  },

  closeTab: (id) => {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) return;
    const confirmClose = () => {
      if (tab.path) closedPaths.push(tab.path);
      docs.get(id)?.destroy().catch(() => undefined);
      docs.delete(id);
      set((s) => {
        const index = s.tabs.findIndex((t) => t.id === id);
        const tabs = s.tabs.filter((t) => t.id !== id);
        let activeTabId = s.activeTabId;
        if (s.activeTabId === id) activeTabId = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
        return { tabs, activeTabId };
      });
    };
    if (tab.dirty && !window.confirm(`Close ${tab.name} without saving your annotations?`)) return;
    confirmClose();
  },

  setActiveTab: (id) => set({ activeTabId: id }),

  patchTab: (id, patch) => set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),

  pushHistory: (id) =>
    set((s) => ({
      tabs: s.tabs.map((t) =>
        t.id === id ? { ...t, past: [...t.past.slice(-49), t.annotations], future: [] } : t,
      ),
    })),

  applyAnnotations: (id, next) =>
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== id) return t;
        const annotations = typeof next === "function" ? next(t.annotations) : next;
        return { ...t, annotations, dirty: JSON.stringify(annotations) !== t.saved };
      }),
    })),

  commitAnnotations: (id, next) => {
    get().pushHistory(id);
    get().applyAnnotations(id, next);
  },

  undo: (id) =>
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== id || t.past.length === 0) return t;
        const previous = t.past[t.past.length - 1];
        const stillExists = t.selectedId && previous.some((a) => a.id === t.selectedId);
        return {
          ...t,
          annotations: previous,
          past: t.past.slice(0, -1),
          future: [t.annotations, ...t.future].slice(0, 50),
          dirty: JSON.stringify(previous) !== t.saved,
          selectedId: stillExists ? t.selectedId : null,
        };
      }),
    })),

  redo: (id) =>
    set((s) => ({
      tabs: s.tabs.map((t) => {
        if (t.id !== id || t.future.length === 0) return t;
        const next = t.future[0];
        const stillExists = t.selectedId && next.some((a) => a.id === t.selectedId);
        return {
          ...t,
          annotations: next,
          past: [...t.past, t.annotations].slice(-50),
          future: t.future.slice(1),
          dirty: JSON.stringify(next) !== t.saved,
          selectedId: stillExists ? t.selectedId : null,
        };
      }),
    })),

  rememberView: (tabId, scrollX, scrollY) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const view: SavedView = {
      zoomMode: tab.zoomMode,
      manualZoom: tab.manualZoom,
      scrollX: Math.min(1, Math.max(0, scrollX)),
      scrollY: Math.min(1, Math.max(0, scrollY)),
    };
    const key = docViewKey(tab);
    const prev = docViews[key];
    if (
      prev &&
      prev.zoomMode === view.zoomMode &&
      prev.manualZoom === view.manualZoom &&
      Math.abs(prev.scrollX - view.scrollX) < 0.0002 &&
      Math.abs(prev.scrollY - view.scrollY) < 0.0002
    ) {
      return;
    }
    docViews[key] = view;
    saveSoon("views", docViews);
  },

  saveTab: async (id, saveAs) => {
    const tab = get().tabs.find((t) => t.id === id);
    if (!tab) return false;
    try {
      const out = await exportPdf(tab.bytes, tab.annotations);
      if (isTauri) {
        let target = tab.path;
        if (saveAs || !target) {
          target = await pickSavePath(tab.path ?? tab.name, [{ name: "PDF", extensions: ["pdf"] }]);
          if (!target) return false;
        }
        await writeBytes(target, out);
        get().patchTab(id, { dirty: false, saved: JSON.stringify(tab.annotations), path: target, name: baseName(target) });
        get().toast(`Saved ${baseName(target)}`, "success");
        return true;
      }
      let name = tab.name;
      if (saveAs) {
        const asked = window.prompt("Save as", tab.name);
        if (!asked) return false;
        name = asked.toLowerCase().endsWith(".pdf") ? asked : `${asked}.pdf`;
      }
      downloadBlob(name, out);
      get().patchTab(id, { dirty: false, saved: JSON.stringify(tab.annotations) });
      get().toast(`Downloaded ${name}`, "success");
      return true;
    } catch (e) {
      const message = errorMessage(e);
      get().toast(
        /encrypt/i.test(message) ? "This PDF is password-protected. Remove its password first, then save your annotations." : message,
        "error",
      );
      return false;
    }
  },

  ensurePageText: async (tabId, pageIndex) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return null;
    if (tab.pageTexts[pageIndex]) return tab.pageTexts[pageIndex];
    const doc = docs.get(tabId);
    if (!doc) return null;
    const key = `${tabId}:${pageIndex}`;
    let job = textJobs.get(key);
    if (!job) {
      job = indexPageText(doc, pageIndex);
      textJobs.set(key, job);
    }
    try {
      const text = await job;
      set((s) => ({
        tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, pageTexts: { ...t.pageTexts, [pageIndex]: text } } : t)),
      }));
      return text;
    } finally {
      textJobs.delete(key);
    }
  },

  newConversation: () => {
    const id = uid();
    const conversation: Conversation = { id, title: "New chat", createdAt: Date.now(), messages: [] };
    set((s) => ({ conversations: [conversation, ...s.conversations], activeConversationId: id }));
    return id;
  },
  selectConversation: (id) => set({ activeConversationId: id }),
  deleteConversation: (id) =>
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      activeConversationId: s.activeConversationId === id ? null : s.activeConversationId,
    })),
  addMessage: (conversationId, message) =>
    set((s) => ({
      conversations: s.conversations.map((c) => {
        if (c.id !== conversationId) return c;
        const title = c.messages.length === 0 && message.role === "user" ? message.content.slice(0, 48) || "New chat" : c.title;
        return { ...c, title, messages: [...c.messages, message] };
      }),
    })),
  patchMessage: (conversationId, messageId, patch) =>
    set((s) => ({
      conversations: s.conversations.map((c) =>
        c.id === conversationId ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)) } : c,
      ),
    })),
  setChatBusy: (busy) => set({ chatBusy: busy }),
}));

// Persist settings and chats whenever they change.
useApp.subscribe((state, prev) => {
  if (state.settings !== prev.settings) saveSoon("settings", state.settings);
  if (state.conversations !== prev.conversations || state.activeConversationId !== prev.activeConversationId) {
    saveSoon("chats", { conversations: state.conversations, activeId: state.activeConversationId });
  }
});

export function askPassword(name: string): Promise<string | null> {
  return new Promise((resolve) => {
    useApp.setState({
      passwordPrompt: {
        name,
        resolve: (value) => {
          useApp.setState({ passwordPrompt: null });
          resolve(value);
        },
      },
    });
  });
}

export function activeTab(state: AppState): TabState | null {
  return state.tabs.find((t) => t.id === state.activeTabId) ?? null;
}

/** Opens a file from a browser File object (file picker fallback and drag-and-drop on the web). */
export async function openBrowserFile(file: File): Promise<string | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const res = await useApp.getState().openDocument({ name: file.name, path: null, bytes });
    if ("needsPassword" in res) {
      const pw = await askPassword(file.name);
      if (pw === null) return null;
      const retry = await useApp.getState().openDocument({ name: file.name, path: null, bytes, password: pw });
      return "tabId" in retry ? retry.tabId : null;
    }
    return res.tabId;
  } catch (e) {
    useApp.getState().toast(errorMessage(e), "error");
    return null;
  }
}

export async function openWithDialog(multiple = false): Promise<void> {
  if (!isTauri) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.multiple = multiple;
    input.onchange = async () => {
      for (const file of Array.from(input.files ?? [])) await openBrowserFile(file);
    };
    input.click();
    return;
  }
  const { pickOpenFiles } = await import("../lib/tauri");
  const paths = await pickOpenFiles([{ name: "PDF", extensions: ["pdf"] }], multiple);
  for (const path of paths) await useApp.getState().openFromPath(path);
}

export function defaultSaveName(tab: Pick<TabState, "name" | "path">): string {
  return tab.path ? stemName(tab.path) + ".pdf" : tab.name;
}

/** Ctrl+Shift+T: reopens the most recently closed document that is not already open. */
export async function reopenClosedTab(): Promise<void> {
  const store = useApp.getState();
  let path: string | undefined;
  while ((path = closedPaths.pop()) !== undefined) {
    const open = path;
    const existing = store.tabs.find((t) => t.path === open);
    if (existing) continue;
    await store.openFromPath(open);
    return;
  }
  store.toast("No recently closed tab to reopen.", "info");
}

/** Ctrl+Tab / Ctrl+Shift+Tab: next or previous tab, wrapping around. */
export function stepTab(delta: 1 | -1): void {
  const { tabs, activeTabId, setActiveTab } = useApp.getState();
  if (tabs.length < 2) return;
  const index = tabs.findIndex((t) => t.id === activeTabId);
  setActiveTab(tabs[(index + delta + tabs.length) % tabs.length].id);
}
