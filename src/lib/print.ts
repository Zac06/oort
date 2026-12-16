import { exportPdf } from "./annotations";
import { loadPdf } from "./pdf";
import { errorMessage } from "./tauri";
import { docFor, useApp } from "../state/store";

let printing = false;

/** Burns annotations in, rasterizes every page at 144 dpi and hands the images to the browser print dialog. */
export async function printTab(tabId: string): Promise<void> {
  const store = useApp.getState();
  const tab = store.tabs.find((t) => t.id === tabId);
  if (!tab || printing) return;
  printing = true;
  store.toast("Preparing to print…", "info");
  try {
    // Without annotations the document is already open: skip the pdf-lib export and the second pdf.js parse.
    const own = tab.annotations.length > 0;
    const doc = own ? await loadPdf(await exportPdf(tab.bytes, tab.annotations)) : docFor(tabId);
    if (!doc) return;
    let root = document.getElementById("print-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "print-root";
      document.body.appendChild(root);
    }
    root.replaceChildren();
    const images: HTMLImageElement[] = [];
    const urls: string[] = [];
    const encoding: Promise<void>[] = [];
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
      page.cleanup();
      // Encode while the next page renders; keep at most three canvases waiting so memory stays flat.
      const img = document.createElement("img");
      root.appendChild(img);
      images.push(img);
      encoding.push(
        new Promise<void>((resolve, reject) =>
          canvas.toBlob(
            (blob) => {
              canvas.width = canvas.height = 0;
              if (!blob) return reject(new Error("Could not encode the page image"));
              const url = URL.createObjectURL(blob);
              urls.push(url);
              img.src = url;
              resolve();
            },
            "image/jpeg",
            0.9,
          ),
        ),
      );
      if (encoding.length >= 3) await encoding[encoding.length - 3];
    }
    if (own) await doc.destroy();
    await Promise.all(encoding);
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
  } finally {
    printing = false;
  }
}
