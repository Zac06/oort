import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { activeTab, useApp } from "../state/store";
import { readySpeechModel, useSpeech } from "../state/speech";
import { fitTextBox, newTextAnn } from "./annotations";
import { DESKTOP_ONLY, baseName, errorMessage, isTauri, pickOpenFiles } from "./tauri";
import { toPlainText, transcribeAudio } from "./tools";
import type { TextAnn } from "./types";

type DictationEvent = { kind: "level"; level: number } | { kind: "text"; text: string } | { kind: "error"; message: string } | { kind: "done" };

/** True when a speech model is chosen and downloaded. Otherwise sends the user to Settings > Speech. */
async function speechReady(): Promise<boolean> {
  const store = useApp.getState();
  if (!isTauri) {
    store.toast(DESKTOP_ONLY, "error");
    return false;
  }
  await useSpeech.getState().refresh();
  if (readySpeechModel()) return true;
  store.toast("Download a speech model first.", "info");
  store.setUi({ settingsOpen: true, settingsSection: "speech" });
  return false;
}

/** Adds a text box holding `text` to the current page of the active tab and selects it. */
function insertTextBox(text: string): void {
  const store = useApp.getState();
  const tab = activeTab(store);
  if (!tab) return;
  const ann = newTextAnn(tab.pageSizes[tab.currentPage], tab.currentPage, text, text.length > 280);
  store.commitAnnotations(tab.id, (prev) => [...prev, ann]);
  store.patchTab(tab.id, { selectedId: ann.id, tool: "select" });
}

let transcribing = false;

/** Quick tool: pick an audio file, transcribe it, and drop the text into a new text box. */
export async function transcribeFileToTextBox(): Promise<void> {
  const store = useApp.getState();
  if (!activeTab(store) || transcribing || !(await speechReady())) return;
  const [path] = await pickOpenFiles([{ name: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "mp4", "mov", "flac", "ogg"] }], false);
  if (!path) return;
  const { model, language, translate } = store.settings.speech;
  transcribing = true;
  store.toast(`Transcribing ${baseName(path)}…`, "info");
  try {
    const text = toPlainText(await transcribeAudio(model, path, language, translate, () => undefined)).trim();
    if (text) insertTextBox(text);
    else store.toast("No speech was recognised in this file.", "info");
  } catch (e) {
    store.toast(errorMessage(e), "error");
  } finally {
    transcribing = false;
  }
}

let unlisten: (() => void) | null = null;

/** Quick tool: listen on the microphone and write what is said into a text box as phrases are recognised. */
export async function startDictation(): Promise<void> {
  const store = useApp.getState();
  const tab = activeTab(store);
  if (!tab || store.ui.dictation !== "off" || !(await speechReady())) return;
  const tabId = tab.id;
  let annId: string | null = null;

  const append = (text: string) => {
    const s = useApp.getState();
    const t = s.tabs.find((x) => x.id === tabId);
    if (!t) return;
    const existing = annId ? (t.annotations.find((a) => a.id === annId) as TextAnn | undefined) : undefined;
    if (!existing) {
      // First phrase (or the box was deleted meanwhile): create the box; later phrases extend it without new undo steps.
      const ann = newTextAnn(t.pageSizes[t.currentPage], t.currentPage, text);
      annId = ann.id;
      s.commitAnnotations(tabId, (prev) => [...prev, ann]);
      s.patchTab(tabId, { selectedId: ann.id, tool: "select" });
      return;
    }
    const size = t.pageSizes[existing.page];
    const next = fitTextBox({ ...existing, text: `${existing.text} ${text}`.trim() }, size.w, size.h);
    s.applyAnnotations(tabId, (prev) => prev.map((a) => (a.id === existing.id ? next : a)));
  };

  store.setUi({ dictation: "loading" });
  unlisten = await listen<DictationEvent>("dictation", (e) => {
    const event = e.payload;
    if (event.kind === "text") append(event.text);
    else if (event.kind === "error") useApp.getState().toast(event.message, "error");
    else if (event.kind === "done") {
      unlisten?.();
      unlisten = null;
      useApp.getState().setUi({ dictation: "off" });
    }
  });
  const { model, language, translate } = store.settings.speech;
  try {
    await invoke("dictation_start", { modelId: model, language: language === "auto" ? null : language, translate });
    useApp.getState().setUi({ dictation: "listening" });
  } catch (e) {
    unlisten?.();
    unlisten = null;
    useApp.getState().setUi({ dictation: "off" });
    useApp.getState().toast(errorMessage(e), "error");
  }
}

export function stopDictation(): void {
  const store = useApp.getState();
  if (store.ui.dictation !== "listening") return;
  store.setUi({ dictation: "stopping" });
  void invoke("dictation_stop");
}
