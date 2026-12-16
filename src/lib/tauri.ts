import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const DESKTOP_ONLY = "This action is available in the desktop app.";

/** PDF paths passed on the command line when the desktop app was launched. */
export async function startupFiles(): Promise<string[]> {
  if (!isTauri) return [];
  try {
    return await invoke<string[]>("startup_files");
  } catch {
    return [];
  }
}

export async function storeLoad<T>(key: string, fallback: T): Promise<T> {
  try {
    if (isTauri) {
      const raw = await invoke<string | null>("store_load", { key });
      return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
    }
    const raw = localStorage.getItem(`oort:${key}`);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export async function storeSave(key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  try {
    if (isTauri) await invoke("store_save", { key, value: json });
    else localStorage.setItem(`oort:${key}`, json);
  } catch (e) {
    console.error("Could not save", key, e);
  }
}

export async function readBytes(path: string): Promise<Uint8Array> {
  const buffer = await invoke<ArrayBuffer>("read_file", { path });
  return new Uint8Array(buffer);
}

export async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  // Raw body + header keeps large PDFs out of JSON IPC.
  await invoke("write_file", bytes, { headers: { "x-path": encodeURIComponent(path) } });
}

export async function writeTemp(name: string, bytes: Uint8Array): Promise<string> {
  return invoke<string>("write_temp", bytes, { headers: { "x-name": encodeURIComponent(name) } });
}

export async function pickOpenFiles(filters?: { name: string; extensions: string[] }[], multiple = false): Promise<string[]> {
  if (!isTauri) return [];
  const result = await openDialog({ multiple, filters });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export async function pickSavePath(defaultPath: string, filters?: { name: string; extensions: string[] }[]): Promise<string | null> {
  if (!isTauri) return null;
  return saveDialog({ defaultPath, filters });
}

export async function pickDirectory(): Promise<string | null> {
  if (!isTauri) return null;
  const result = await openDialog({ directory: true, multiple: false });
  return typeof result === "string" ? result : null;
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  txt: "text/plain;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  srt: "text/plain;charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function downloadBlob(name: string, bytes: Uint8Array, ext?: string) {
  const type = MIME_BY_EXT[(ext ?? name.split(".").pop() ?? "").toLowerCase()] ?? "application/octet-stream";
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Saves bytes to `path` in Tauri, or downloads them in the browser fallback. Returns the final path. */
export async function saveBytes(defaultPath: string, bytes: Uint8Array): Promise<string | null> {
  const ext = defaultPath.split(".").pop() ?? "bin";
  if (isTauri) {
    const path = await pickSavePath(defaultPath, [{ name: ext.toUpperCase(), extensions: [ext] }]);
    if (!path) return null;
    await writeBytes(path, bytes);
    return path;
  }
  downloadBlob(defaultPath.split(/[\\/]/).pop() ?? defaultPath, bytes);
  return null;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function stemName(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function dirName(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx >= 0 ? path.slice(0, idx) : "";
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function joinPath(dir: string, name: string): string {
  if (!dir) return name;
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
}

/** Full default path next to `source` when saving in the desktop app, or a plain file name in the browser. */
export function siblingPath(source: string | null, suffix: string, ext: string): string {
  if (source && isTauri) return joinPath(dirName(source), `${stemName(source)}${suffix}.${ext}`);
  return `${source ? stemName(source) : "document"}${suffix}.${ext}`;
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener");
  }
}
