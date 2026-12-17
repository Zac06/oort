import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { errorMessage, isTauri } from "../lib/tauri";
import { whisperCancelDownload, whisperDelete, whisperDownload, whisperModels, type ModelInfo } from "../lib/tools";
import { useApp } from "./store";

interface Progress {
  downloaded: number;
  total: number;
}

interface SpeechState {
  models: ModelInfo[];
  /** Downloads in flight. Lives here, not in a dialog, so closing and reopening a dialog never loses track of one. */
  progress: Record<string, Progress>;
  error: string;
  refresh: () => Promise<void>;
  download: (id: string) => Promise<void>;
  cancel: (id: string) => void;
  remove: (id: string) => Promise<void>;
}

let listening = false;
function listenOnce() {
  if (listening || !isTauri) return;
  listening = true;
  void listen<{ id: string; downloaded: number; total: number }>("model-progress", (e) => {
    const { id, downloaded, total } = e.payload;
    useSpeech.setState((s) => ({ progress: { ...s.progress, [id]: { downloaded, total } } }));
  });
}

export const useSpeech = create<SpeechState>((set, get) => ({
  models: [],
  progress: {},
  error: "",

  refresh: async () => {
    listenOnce();
    try {
      const models = await whisperModels();
      // A download started before this window loaded (or by an earlier dialog) is still running in Rust: pick it up.
      set((s) => {
        const progress = { ...s.progress };
        for (const m of models) if (m.downloading && !progress[m.id]) progress[m.id] = { downloaded: m.partial, total: m.size_mb * 1_000_000 };
        return { models, progress, error: "" };
      });
    } catch (e) {
      set({ error: errorMessage(e) });
    }
  },

  download: async (id) => {
    if (get().progress[id]) return;
    const model = get().models.find((m) => m.id === id);
    set((s) => ({ error: "", progress: { ...s.progress, [id]: { downloaded: model?.partial ?? 0, total: (model?.size_mb ?? 0) * 1_000_000 } } }));
    try {
      await whisperDownload(id);
      const app = useApp.getState();
      const chosen = get().models.find((m) => m.id === app.settings.speech.model);
      // First model downloaded (or the chosen one is missing): use this one.
      if (!chosen?.downloaded) app.updateSettings({ speech: { ...app.settings.speech, model: id } });
      app.toast("Speech model downloaded", "success");
    } catch (e) {
      const message = errorMessage(e);
      if (message !== "cancelled") set({ error: message });
    } finally {
      set((s) => {
        const { [id]: _done, ...progress } = s.progress;
        return { progress };
      });
      await get().refresh();
    }
  },

  cancel: (id) => void whisperCancelDownload(id),

  remove: async (id) => {
    try {
      await whisperDelete(id);
    } catch (e) {
      set({ error: errorMessage(e) });
    }
    await get().refresh();
  },
}));

/** The model chosen in Settings, if it is downloaded and ready to use. */
export function readySpeechModel(): ModelInfo | undefined {
  const id = useApp.getState().settings.speech.model;
  return useSpeech.getState().models.find((m) => m.id === id && m.downloaded);
}
