import type { Update } from "@tauri-apps/plugin-updater";
import { isTauri } from "./tauri";

let pending: Update | null = null;

export function hasPendingUpdate(): boolean {
  return pending !== null;
}

/** Asks GitHub Releases for a newer version. Returns null in the browser or when up to date. */
export async function checkUpdate(): Promise<{ version: string; notes: string } | null> {
  if (!isTauri) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) {
    pending = null;
    return null;
  }
  pending = update;
  return { version: update.version, notes: update.body ?? "" };
}

export async function installPendingUpdate(onProgress: (downloaded: number, total: number | null) => void): Promise<void> {
  if (!pending) throw new Error("Check for an update first.");
  const { relaunch } = await import("@tauri-apps/plugin-process");
  const update = pending;
  let total: number | null = null;
  let downloaded = 0;
  await update.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? null;
      onProgress(0, total);
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      onProgress(downloaded, total);
    } else if (event.event === "Finished") {
      onProgress(total ?? downloaded, total);
    }
  });
  await relaunch();
}
