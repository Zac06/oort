import { useEffect } from "react";
import { errorMessage, isTauri } from "../lib/tauri";
import { checkUpdate, installPendingUpdate } from "../lib/updater";
import { useApp } from "../state/store";

/** Checks GitHub Releases once after startup according to the update preference. Renders nothing. */
export function UpdateChecker() {
  const ready = useApp((s) => s.ready);

  useEffect(() => {
    if (!ready || !isTauri) return;
    const mode = useApp.getState().settings.updateMode;
    if (mode === "manual") return;
    let cancelled = false;
    (async () => {
      try {
        const info = await checkUpdate();
        if (cancelled || !info) return;
        const store = useApp.getState();
        store.setUi({ updateInfo: info });
        if (mode === "auto") {
          store.toast(`Installing oort ${info.version}…`, "info");
          store.setUi({ updateStatus: "Downloading update…" });
          await installPendingUpdate((downloaded, total) => {
            if (cancelled) return;
            const pct = total ? ` ${Math.round((downloaded / total) * 100)}%` : "";
            useApp.getState().setUi({ updateStatus: `Downloading update…${pct}` });
          });
        } else {
          store.setUi({ updateStatus: `Version ${info.version} is available.` });
          store.toast(`oort ${info.version} is available. Open Settings → Updates to install it.`, "info");
        }
      } catch (e) {
        if (!cancelled) useApp.getState().setUi({ updateStatus: `Could not check for updates: ${errorMessage(e)}` });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready]);

  return null;
}
