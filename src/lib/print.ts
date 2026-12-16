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
    const urls: string[] = [];
    // 144 dpi for short documents; large ones drop to 108 dpi so the dialog is not held up for long.
    const scale = doc.numPages > 12 ? 1.5 : 2;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is not available");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!blob) throw new Error("Could not encode the page image");
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = document.createElement("img");
      img.src = url;
      root.appendChild(img);
      images.push(img);
    }
    await doc.destroy();
    await Promise.all(images.map((img) => img.decode().catch(() => undefined)));
    const cleanup = () => {
      root?.replaceChildren();
      for (const url of urls) URL.revokeObjectURL(url);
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
