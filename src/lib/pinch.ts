import { isTauri } from "./tauri";

/**
 * A touchpad pinch can make the webview itself zoom (page zoom), which scales the whole UI.
 * Undo that zoom and pass the change on as an "oort:pinch" event so the viewer zooms the document instead.
 */
export function installPinchGuard(): () => void {
  if (!isTauri) return () => undefined;
  let base = window.devicePixelRatio;
  let busy = false;
  const onResize = async () => {
    const factor = window.devicePixelRatio / base;
    if (busy || Math.abs(factor - 1) < 0.01) return;
    busy = true;
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(1);
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (Math.abs(window.devicePixelRatio / base - 1) < 0.01) window.dispatchEvent(new CustomEvent("oort:pinch", { detail: factor }));
      else base = window.devicePixelRatio; // still different after the reset: the window moved to another display
    } catch {
      // zoom reset unavailable on this platform
    } finally {
      busy = false;
    }
  };
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}
