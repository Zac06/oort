import { exportPdf } from "./annotations";
import { loadPdf } from "./pdf";
import { errorMessage } from "./tauri";
import { useApp } from "../state/store";

/** Burns annotations in, rasterizes every page at 144 dpi and hands the images to the browser print dialog. */
export async function printTab(tabId: string): Promise<void> {
  const store = useApp.getState();
  const tab = store.tabs.find((t) => t.id === tabId);
  if (!tab) return;
  try {
    const bytes = await exportPdf(tab.bytes, tab.annotations);
    const doc = await loadPdf(bytes);
    let root = document.getElementById("print-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "print-root";
      document.body.appendChild(root);
    }
    root.replaceChildren();
    const images: HTMLImageElement[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is not available");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const img = document.createElement("img");
      img.src = canvas.toDataURL("image/jpeg", 0.92);
      root.appendChild(img);
      images.push(img);
    }
    await doc.destroy();
    await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
    const cleanup = () => {
      root?.replaceChildren();
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
    // Webviews that do not emit afterprint still get cleaned up shortly after printing returns.
    setTimeout(cleanup, 60_000);
  } catch (e) {
    const message = errorMessage(e);
    store.toast(/encrypt/i.test(message) ? "This PDF is password-protected. Remove its password first, then print." : message, "error");
  }
}
