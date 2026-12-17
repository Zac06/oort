import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { PDFDocument } from "pdf-lib";
import { loadPdf, type PDFDocumentProxy } from "./pdf";
import { isTauri, readBytes, writeTemp } from "./tauri";

export interface ToolStatus {
  id: string;
  name: string;
  found: boolean;
  path: string | null;
  hint: string;
}

export interface CliBackend {
  id: string;
  name: string;
  found: boolean;
  path: string | null;
  hint: string;
  efforts: string[];
}

export interface ModelInfo {
  id: string;
  name: string;
  size_mb: number;
  downloaded: boolean;
  /** Bytes of an unfinished download kept on disk; the next download resumes from them. */
  partial: number;
  downloading: boolean;
  path: string;
}

export interface Segment {
  start: number;
  end: number;
  text: string;
}

function requireDesktop(): void {
  if (!isTauri) throw new Error("This tool runs in the desktop app. The web preview only reads and annotates PDFs.");
}

export async function detectTools(): Promise<ToolStatus[]> {
  if (!isTauri) return [];
  try {
    return await invoke<ToolStatus[]>("detect_tools");
  } catch {
    return [];
  }
}

export async function detectCliBackends(): Promise<CliBackend[]> {
  if (!isTauri) return [];
  try {
    return await invoke<CliBackend[]>("detect_cli_backends");
  } catch {
    return [];
  }
}

export const pdfMerge = async (paths: string[]): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_merge", { paths }));
};
export const pdfExtract = async (path: string, pages: number[]): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_extract", { path, pages }));
};
export const pdfSplit = async (path: string, groups: number[][], outDir: string): Promise<string[]> => {
  requireDesktop();
  return invoke<string[]>("pdf_split", { path, groups, outDir });
};
export const pdfEdit = async (path: string, order: number[], rotations: number[]): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_edit", { path, order, rotations }));
};
export const pdfCompress = async (path: string): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_compress", { path }));
};
export const pdfProtect = async (path: string, userPassword: string, ownerPassword: string): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_protect", { path, userPassword, ownerPassword }));
};
export const pdfUnlock = async (path: string, password: string): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_unlock", { path, password }));
};
export const officeConvert = async (inputPath: string, target: "pdf" | "docx" | "pptx"): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("office_convert", { inputPath, target }));
};
export const webpageToPdf = async (url: string): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("webpage_to_pdf", { url }));
};
export const pdfToPdfa = async (path: string): Promise<Uint8Array> => {
  requireDesktop();
  return new Uint8Array(await invoke<ArrayBuffer>("pdf_to_pdfa", { path }));
};

export async function whisperModels(): Promise<ModelInfo[]> {
  if (!isTauri) return [];
  return invoke<ModelInfo[]>("whisper_models");
}
export async function whisperDownload(id: string): Promise<void> {
  requireDesktop();
  await invoke("whisper_download", { id });
}
export async function whisperCancelDownload(id: string): Promise<void> {
  await invoke("whisper_cancel_download", { id });
}
export async function whisperDelete(id: string): Promise<void> {
  requireDesktop();
  await invoke("whisper_delete", { id });
}

export async function transcribeAudio(
  modelId: string,
  audioPath: string,
  language: string,
  translate: boolean,
  onProgress: (percent: number) => void,
): Promise<Segment[]> {
  requireDesktop();
  const unlisten = await listen<number>("transcribe-progress", (event) => onProgress(event.payload));
  try {
    return await invoke<Segment[]>("transcribe", {
      modelId,
      audioPath,
      language: language === "auto" ? null : language,
      translate,
    });
  } finally {
    unlisten();
  }
}

export function formatTimestamp(seconds: number, srt: boolean): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rest = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${srt ? `,${pad(rest, 3)}` : ""}`;
}

export function toSrt(segments: Segment[]): string {
  return segments
    .map((seg, index) => `${index + 1}\n${formatTimestamp(seg.start, true)} --> ${formatTimestamp(seg.end, true)}\n${seg.text}\n`)
    .join("\n");
}

export function toPlainText(segments: Segment[]): string {
  const paragraphs: string[] = [];
  let lastEnd: number | null = null;
  let current = "";
  for (const seg of segments) {
    const newParagraph = lastEnd === null || seg.start - lastEnd > 1.5;
    if (newParagraph && current) {
      paragraphs.push(current);
      current = "";
    }
    current = current ? `${current} ${seg.text}` : seg.text;
    lastEnd = seg.end;
  }
  if (current) paragraphs.push(current);
  return paragraphs.join("\n\n") + "\n";
}

interface PickedImage {
  name: string;
  bytes: Uint8Array;
  mime: string;
}

/** Copies pages in the browser with pdf-lib; used for the extract tool fallback in the web preview. */
export async function extractPagesInBrowser(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, pages.map((p) => p - 1));
  for (const page of copied) out.addPage(page);
  return out.save();
}

/** Builds a PDF with one page per image at 96 dpi, matching the full-bleed image size. */
export async function imagesToPdf(images: PickedImage[]): Promise<Uint8Array> {
  if (images.length === 0) throw new Error("Choose at least one image");
  const doc = await PDFDocument.create();
  for (const file of images) {
    const image = file.mime.includes("png") ? await doc.embedPng(file.bytes) : await doc.embedJpg(file.bytes);
    const w = (image.width * 72) / 96;
    const h = (image.height * 72) / 96;
    const page = doc.addPage([w, h]);
    page.drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  return doc.save();
}

export interface CensorRect {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Rebuilds the PDF with every page rasterized and each censored rectangle filled black on the pixels,
 * so the hidden text is not present in the output file at all.
 */
export async function censorPdf(bytes: Uint8Array, rects: CensorRect[]): Promise<Uint8Array> {
  const pdf = await loadPdf(bytes);
  const out = await PDFDocument.create();
  try {
    for (let i = 0; i < pdf.numPages; i++) {
      const page = await pdf.getPage(i + 1);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is not available");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      ctx.fillStyle = "#000";
      for (const r of rects) {
        if (r.page !== i) continue;
        ctx.fillRect(r.x * canvas.width, r.y * canvas.height, r.w * canvas.width, r.h * canvas.height);
      }
      const jpeg = await new Promise<Uint8Array>((resolve, reject) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("Could not encode the page image"));
              return;
            }
            blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
          },
          "image/jpeg",
          0.92,
        );
      });
      const image = await out.embedJpg(jpeg);
      const [x0, y0, x1, y1] = page.view;
      const w = x1 - x0;
      const h = y1 - y0;
      const outPage = out.addPage([w, h]);
      outPage.drawImage(image, { x: 0, y: 0, width: w, height: h });
    }
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
  return out.save();
}

/** Renders selected pages to PNG files in the temp dir and runs Tesseract through Rust. */
export async function ocrDocument(
  doc: PDFDocumentProxy,
  pages: number[],
  lang: string,
  onProgress: (done: number, total: number) => void,
): Promise<Uint8Array> {
  requireDesktop();
  const workDir: string = await invoke<string>("ocr_work_dir");
  const pngPaths: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const page = await doc.getPage(pages[i]);
    const viewport = page.getViewport({ scale: 2.2 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not available");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not encode page image");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    pngPaths.push(await writeTemp(`ocr-p-${pages[i]}.png`, bytes));
    onProgress(i + 1, pages.length);
  }
  return new Uint8Array(await invoke<ArrayBuffer>("ocr_pages", { pngPaths, lang, outDir: workDir }));
}

export async function readImageFiles(files: File[]): Promise<PickedImage[]> {
  const out: PickedImage[] = [];
  for (const file of files) {
    const mime = file.type || (/\.png$/i.test(file.name) ? "image/png" : "image/jpeg");
    if (!mime.includes("png") && !mime.includes("jpeg") && !mime.includes("jpg")) {
      throw new Error(`${file.name} is not a PNG or JPEG image`);
    }
    out.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), mime });
  }
  return out;
}

export async function fileBytesFromPath(path: string): Promise<Uint8Array> {
  return readBytes(path);
}

export const SPEECH_LANGS = [
  ["auto", "Detect language"],
  ["en", "English"],
  ["it", "Italian"],
  ["de", "German"],
  ["fr", "French"],
  ["es", "Spanish"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["ru", "Russian"],
  ["pl", "Polish"],
  ["uk", "Ukrainian"],
  ["tr", "Turkish"],
  ["ar", "Arabic"],
  ["hi", "Hindi"],
  ["ja", "Japanese"],
  ["zh", "Chinese"],
  ["ko", "Korean"],
] as const;
