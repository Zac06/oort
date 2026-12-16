import { useEffect, useMemo, useRef, useState } from "react";
import { loadPdf, type PDFDocumentProxy } from "../lib/pdf";
import { parsePageRanges, splitGroups, everyNPages } from "../lib/pages";
import {
  baseName,
  errorMessage,
  isTauri,
  pickDirectory,
  pickOpenFiles,
  readBytes,
  saveBytes,
  siblingPath,
  stemName,
} from "../lib/tauri";
import {
  censorPdf,
  detectTools,
  extractPagesInBrowser,
  imagesToPdf,
  ocrDocument,
  officeConvert,
  pdfCompress,
  pdfEdit,
  pdfExtract,
  pdfMerge,
  pdfProtect,
  pdfSplit,
  pdfToPdfa,
  pdfUnlock,
  readImageFiles,
  transcribeAudio,
  toPlainText,
  toSrt,
  webpageToPdf,
  whisperDelete,
  whisperDownload,
  whisperModels,
  type CensorRect,
  type ModelInfo,
  type Segment,
  type ToolStatus,
} from "../lib/tools";
import { useApp } from "../state/store";
import { Dialog, ErrorLine } from "./Dialog";
import { Icon } from "./Icon";

interface ToolDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
  desktopOnly: boolean;
}

const GROUPS: { title: string; tools: ToolDef[] }[] = [
  {
    title: "Organise",
    tools: [
      { id: "merge", name: "Merge PDFs", desc: "Combine several files into one", icon: "merge", desktopOnly: true },
      { id: "split", name: "Split PDF", desc: "Write page groups as separate files", icon: "split", desktopOnly: true },
      { id: "extract", name: "Extract pages", desc: "Keep only the pages you pick", icon: "scissors", desktopOnly: false },
      { id: "organize", name: "Reorder and rotate", desc: "Move, turn or drop pages", icon: "grid", desktopOnly: true },
      { id: "compress", name: "Compress", desc: "Shrink a file without losing text", icon: "compress", desktopOnly: true },
      { id: "protect", name: "Add password", desc: "Encrypt with AES-128", icon: "lock", desktopOnly: true },
      { id: "unlock", name: "Remove password", desc: "Save an unlocked copy", icon: "shield", desktopOnly: true },
      { id: "censor", name: "Censor", desc: "Black out areas and flatten pages", icon: "eye", desktopOnly: false },
    ],
  },
  {
    title: "Convert",
    tools: [
      { id: "pdf-word", name: "PDF to Word or PowerPoint", desc: "Editable .docx or .pptx", icon: "file", desktopOnly: true },
      { id: "office-pdf", name: "Word or PowerPoint to PDF", desc: "Also OpenDocument files", icon: "page", desktopOnly: true },
      { id: "images-pdf", name: "Images to PDF", desc: "One page per PNG or JPEG", icon: "image", desktopOnly: false },
      { id: "ocr", name: "OCR scanned PDFs", desc: "Make pages searchable with Tesseract", icon: "scan", desktopOnly: true },
      { id: "web-pdf", name: "Web page to PDF", desc: "Print a URL with headless Chromium", icon: "globe", desktopOnly: true },
      { id: "pdfa", name: "PDF to PDF/A", desc: "Archival copy through Ghostscript", icon: "seal", desktopOnly: true },
      { id: "transcribe", name: "Transcribe audio", desc: "Whisper models running on your machine", icon: "audio", desktopOnly: true },
    ],
  },
];

function useActiveTab() {
  return useApp((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function SourceField({
  value,
  onChange,
  filter,
  label = "Source file",
}: {
  value: string | null;
  onChange: (path: string) => void;
  filter: { name: string; extensions: string[] };
  label?: string;
}) {
  return (
    <div className="field-label">
      {label}
      <div className="file-pick">
        <span className="file-name" title={value ?? undefined}>
          {value ? baseName(value) : "No file chosen"}
        </span>
        <button
          className="btn small"
          onClick={async () => {
            const paths = await pickOpenFiles([filter], false);
            if (paths[0]) onChange(paths[0]);
          }}
        >
          Choose…
        </button>
      </div>
    </div>
  );
}

function useSource(initial?: string | null) {
  const tab = useActiveTab();
  const [path, setPath] = useState<string | null>(() => (initial !== undefined ? initial : tab?.path ?? null));
  return [path, setPath] as const;
}

function useToast() {
  return useApp((s) => s.toast);
}

function openFile(path: string) {
  void useApp.getState().openFromPath(path);
}

// ---------- Merge ----------
function MergeDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [paths, setPaths] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const add = async () => {
    const picked = await pickOpenFiles([{ name: "PDF", extensions: ["pdf"] }], true);
    setPaths((prev) => [...prev, ...picked.filter((p) => !prev.includes(p))]);
  };
  const move = (index: number, delta: number) =>
    setPaths((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const bytes = await pdfMerge(paths);
      const saved = await saveBytes(siblingPath(paths[0], "_merged", "pdf"), bytes);
      toast(saved ? `Merged into ${baseName(saved)}` : `Merged ${paths.length} files`, "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Merge PDFs"
      subtitle="Files are joined top to bottom. Use the arrows to set the order."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || paths.length < 2} onClick={() => void run()}>
            {busy ? "Merging…" : "Merge and save…"}
          </button>
        </>
      }
    >
      <div className="form-row">
        <button className="btn" onClick={() => void add()}>
          <Icon name="plus" size={15} /> Add PDFs…
        </button>
      </div>
      {paths.length === 0 ? (
        <p className="hint">Add at least two PDF files.</p>
      ) : (
        <div className="status-list">
          {paths.map((p, i) => (
            <div className="status-row" key={p}>
              <span className="status-name" style={{ width: 24, fontFamily: "var(--font-mono)", color: "var(--text-3)" }}>
                {i + 1}
              </span>
              <span className="status-detail" style={{ color: "var(--text)" }} title={p}>
                {baseName(p)}
              </span>
              <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <Icon name="chevron-left" size={15} style={{ transform: "rotate(90deg)" }} />
              </button>
              <button className="icon-btn" aria-label="Move down" disabled={i === paths.length - 1} onClick={() => move(i, 1)}>
                <Icon name="chevron-left" size={15} style={{ transform: "rotate(-90deg)" }} />
              </button>
              <button className="icon-btn" aria-label="Remove file" onClick={() => setPaths((prev) => prev.filter((x) => x !== p))}>
                <Icon name="x" size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Split ----------
function SplitDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [mode, setMode] = useState<"each" | "every" | "custom">("each");
  const [n, setN] = useState(2);
  const [ranges, setRanges] = useState("1-3; 4-6");
  const [outDir, setOutDir] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [written, setWritten] = useState<string[]>([]);

  const run = async () => {
    if (!source) return setError("Choose a PDF to split.");
    if (!outDir) return setError("Choose an output folder.");
    setBusy(true);
    setError("");
    setWritten([]);
    try {
      const doc = await loadPdf(await readBytes(source));
      let groups: number[][];
      if (mode === "each") groups = Array.from({ length: doc.numPages }, (_, i) => [i + 1]);
      else if (mode === "every") groups = everyNPages(n, doc.numPages);
      else groups = splitGroups(ranges, doc.numPages);
      await doc.destroy();
      if (groups.length === 0) throw new Error("Enter at least one page range.");
      const files = await pdfSplit(source, groups, outDir);
      setWritten(files);
      toast(`Wrote ${files.length} file${files.length === 1 ? "" : "s"}`, "success");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Split PDF"
      subtitle="Writes new PDF files into a folder you choose. The original is not changed."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Splitting…" : "Split"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      <div className="choice-row">
        {(
          [
            ["each", "Every page", "One file per page"],
            ["every", "Every N pages", "Fixed-size chunks"],
            ["custom", "Custom groups", "Ranges separated by ;"],
          ] as const
        ).map(([value, label, hint]) => (
          <button key={value} className={`choice${mode === value ? " active" : ""}`} onClick={() => setMode(value)}>
            {label}
            <small>{hint}</small>
          </button>
        ))}
      </div>
      {mode === "every" && (
        <label className="field-label" style={{ maxWidth: 180 }}>
          Pages per file
          <input type="number" min={1} value={n} onChange={(e) => setN(Math.max(1, parseInt(e.target.value, 10) || 1))} />
        </label>
      )}
      {mode === "custom" && (
        <label className="field-label">
          Page groups
          <input type="text" value={ranges} placeholder="1-3; 4-6; 7" onChange={(e) => setRanges(e.target.value)} />
          <span className="hint">Each semicolon-separated group becomes one file. "8-" means through the last page.</span>
        </label>
      )}
      <div className="field-label">
        Output folder
        <div className="file-pick">
          <span className="file-name" title={outDir ?? undefined}>
            {outDir ?? "No folder chosen"}
          </span>
          <button
            className="btn small"
            onClick={async () => {
              const dir = await pickDirectory();
              if (dir) setOutDir(dir);
            }}
          >
            Choose…
          </button>
        </div>
      </div>
      <ErrorLine message={error} />
      {written.length > 0 && (
        <div className="result-box">
          <strong>Written files</strong>
          {written.map((file) => (
            <span key={file} style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
              {baseName(file)}
            </span>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// ---------- Extract ----------
function ExtractDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const tab = useActiveTab();
  const [source, setSource] = useSource();
  const [pagesText, setPagesText] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      let bytes: Uint8Array;
      let pageCount: number;
      let base: string | null = source;
      if (isTauri && source) {
        const doc = await loadPdf(await readBytes(source));
        pageCount = doc.numPages;
        await doc.destroy();
        const pages = parsePageRanges(pagesText, pageCount);
        if (pages.length === 0) throw new Error("Enter at least one page.");
        bytes = await pdfExtract(source, pages);
      } else {
        if (!tab) throw new Error("Open a PDF first, or use the desktop app to pick any file.");
        base = null;
        pageCount = tab.pageCount;
        const pages = parsePageRanges(pagesText, pageCount);
        if (pages.length === 0) throw new Error("Enter at least one page.");
        bytes = await extractPagesInBrowser(tab.bytes, pages);
      }
      const name = base ? siblingPath(base, "_extract", "pdf") : `${tab ? stemName(tab.name) : "document"}_extract.pdf`;
      const saved = await saveBytes(name, bytes);
      toast(saved ? `Saved ${baseName(saved)}` : `Extracted to ${baseName(name)}`, "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Extract pages"
      subtitle={isTauri ? "Keeps the chosen pages, in the order you write them. Repeats are ignored." : "Runs on the open document in the web preview."}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Extracting…" : "Extract and save…"}
          </button>
        </>
      }
    >
      {isTauri && <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />}
      {!isTauri && tab && (
        <p className="hint">
          Using <strong>{tab.name}</strong> ({tab.pageCount} pages).
        </p>
      )}
      <label className="field-label">
        Pages
        <input type="text" value={pagesText} placeholder="1-3, 5, 8-" onChange={(e) => setPagesText(e.target.value)} autoFocus />
        <span className="hint">Examples: 1-3, 5, 8- (8 through the end).</span>
      </label>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Organize (reorder / rotate) ----------
function PageThumb({ doc, pageNumber, rotation, width = 104 }: { doc: PDFDocumentProxy; pageNumber: number; rotation: number; width?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1, rotation: 0 });
        const abs = (((page.rotate + rotation) % 360) + 360) % 360;
        const quarter = abs === 90 || abs === 270;
        const wPt = quarter ? base.height : base.width;
        const scale = width / wPt;
        const viewport = page.getViewport({ scale, rotation: abs });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const t = page.render({ canvasContext: ctx, viewport });
        task = t;
        await t.promise;
      } catch {
        // thumbnail is best-effort
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // already finished
      }
    };
  }, [doc, pageNumber, rotation, width]);

  return <canvas ref={canvasRef} style={{ display: "block", maxWidth: "100%", height: "auto", background: "#fff" }} />;
}

function OrganizeDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [items, setItems] = useState<{ key: string; page: number; rot: number }[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    let loaded: PDFDocumentProxy | null = null;
    setDoc(null);
    setItems([]);
    setError("");
    if (!source) return;
    (async () => {
      try {
        loaded = await loadPdf(await readBytes(source));
        if (!alive) {
          await loaded.destroy();
          return;
        }
        setDoc(loaded);
        setItems(Array.from({ length: loaded.numPages }, (_, i) => ({ key: `p${i + 1}`, page: i + 1, rot: 0 })));
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    })();
    return () => {
      alive = false;
      if (loaded) void loaded.destroy().catch(() => undefined);
    };
  }, [source]);

  const update = (index: number, patch: Partial<{ page: number; rot: number }>) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));

  const move = (index: number, delta: number) =>
    setItems((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const run = async () => {
    if (!source || items.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const bytes = await pdfEdit(
        source,
        items.map((it) => it.page),
        items.map((it) => it.rot),
      );
      const saved = await saveBytes(siblingPath(source, "_edited", "pdf"), bytes);
      toast(saved ? `Saved ${baseName(saved)}` : "Saved edited copy", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Reorder and rotate"
      size="wide"
      subtitle="Turn pages a quarter at a time, move them or remove them, then save a new copy."
      onClose={onClose}
      footer={
        <>
          <span className="foot-note">{items.length > 0 && `${items.length} page${items.length === 1 ? "" : "s"}`}</span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !doc || items.length === 0} onClick={() => void run()}>
            {busy ? "Saving…" : "Save a copy…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      {source && doc && (
        <div className="page-grid editing">
          {items.map((item, index) => (
            <div className="page-tile" key={item.key}>
              <PageThumb doc={doc} pageNumber={item.page} rotation={item.rot} />
              <div className="tile-meta">
                <span>
                  {item.page}
                  {item.rot ? ` · +${item.rot}°` : ""}
                </span>
                <span className="tile-actions">
                  <button aria-label="Move earlier" disabled={index === 0} onClick={() => move(index, -1)} title="Move earlier">
                    <Icon name="chevron-left" size={13} />
                  </button>
                  <button aria-label="Move later" disabled={index === items.length - 1} onClick={() => move(index, 1)} title="Move later">
                    <Icon name="chevron-right" size={13} />
                  </button>
                  <button aria-label="Rotate clockwise" onClick={() => update(index, { rot: (item.rot + 90) % 360 })} title="Rotate clockwise">
                    <Icon name="rotate" size={13} />
                  </button>
                  <button aria-label="Remove page" onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))} title="Remove page">
                    <Icon name="trash" size={13} />
                  </button>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      {source && !doc && !error && (
        <p className="hint">
          <span className="spinner" style={{ display: "inline-block", verticalAlign: "middle", marginRight: 6 }} />
          Loading pages…
        </p>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Compress ----------
function CompressDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [result, setResult] = useState<{ before: number; after: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a PDF to compress.");
    setBusy(true);
    setError("");
    try {
      const input = await readBytes(source);
      const out = await pdfCompress(source);
      const saved = await saveBytes(siblingPath(source, "_compressed", "pdf"), out);
      setResult({ before: input.length, after: out.length });
      toast(saved ? `Saved ${baseName(saved)}` : "Compressed copy ready", "success");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Compress PDF"
      subtitle="Packs the file structure and recompresses streams losslessly. Text stays selectable."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {result ? "Done" : "Cancel"}
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Compressing…" : "Compress and save…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      {result && (
        <div className="result-box">
          <span>
            {formatBytes(result.before)} → <strong>{formatBytes(result.after)}</strong>{" "}
            {result.after < result.before
              ? `(${Math.round((1 - result.after / result.before) * 100)}% smaller)`
              : "(already well packed)"}
          </span>
          <button className="link-btn" style={{ alignSelf: "flex-start" }} onClick={() => openFile(source!)}>
            Open the file
          </button>
        </div>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Protect ----------
function ProtectDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a PDF to protect.");
    if (!password) return setError("Enter a password.");
    if (password !== confirm) return setError("The passwords do not match.");
    setBusy(true);
    setError("");
    try {
      const out = await pdfProtect(source, password, owner);
      const saved = await saveBytes(siblingPath(source, "_protected", "pdf"), out);
      toast(saved ? `Saved ${baseName(saved)}` : "Protected copy ready", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Add password"
      subtitle="Encrypts the copy with AES-128. You will need the password to open it again."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Encrypting…" : "Encrypt and save…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      <div className="form-row">
        <label className="field-label grow">
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </label>
        <label className="field-label grow">
          Repeat password
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </label>
      </div>
      <label className="field-label">
        Owner password (optional)
        <input type="password" value={owner} onChange={(e) => setOwner(e.target.value)} autoComplete="new-password" />
        <span className="hint">Leave empty to use the same password for both roles.</span>
      </label>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Unlock ----------
function UnlockDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a PDF to unlock.");
    setBusy(true);
    setError("");
    try {
      const out = await pdfUnlock(source, password);
      const saved = await saveBytes(siblingPath(source, "_unlocked", "pdf"), out);
      toast(saved ? `Saved ${baseName(saved)}` : "Unlocked copy ready", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Remove password"
      subtitle="Enter the current password to save a copy without encryption."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Unlocking…" : "Unlock and save…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      <label className="field-label">
        Current password
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
      </label>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Censor ----------
function CensorDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const tab = useActiveTab();
  const [bytes, setBytes] = useState<Uint8Array | null>(tab?.bytes ?? null);
  const [name, setName] = useState(tab?.name ?? "document.pdf");
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [rects, setRects] = useState<CensorRect[]>([]);
  const [draft, setDraft] = useState<CensorRect | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let alive = true;
    let loaded: PDFDocumentProxy | null = null;
    setDoc(null);
    if (!bytes) return;
    (async () => {
      try {
        loaded = await loadPdf(bytes);
        if (alive) setDoc(loaded);
        else await loaded.destroy();
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
    })();
    return () => {
      alive = false;
      if (loaded) void loaded.destroy().catch(() => undefined);
    };
  }, [bytes]);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel(): void } | null = null;
    (async () => {
      if (!doc || !canvasRef.current) return;
      try {
        const page = await doc.getPage(pageIndex + 1);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const displayW = Math.min(430, Math.max(260, base.width));
        const k = displayW / base.width;
        const viewport = page.getViewport({ scale: k * 1.6 });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const t = page.render({ canvasContext: ctx, viewport });
        task = t;
        await t.promise;
        if (!cancelled) setCanvasSize({ w: displayW, h: displayW * (base.height / base.width) });
      } catch {
        // cancelled renders are ignored
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // finished
      }
    };
  }, [doc, pageIndex]);

  const choose = async () => {
    const paths = await pickOpenFiles([{ name: "PDF", extensions: ["pdf"] }], false);
    if (!paths[0]) return;
    try {
      setError("");
      setRects([]);
      setPageIndex(0);
      setBytes(await readBytes(paths[0]));
      setName(baseName(paths[0]));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const pointFromEvent = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = pointFromEvent(e);
    startRef.current = p;
    setDraft({ page: pageIndex, x: p.x, y: p.y, w: 0, h: 0 });
  };
  const onMove = (e: React.PointerEvent) => {
    const start = startRef.current;
    if (!start) return;
    const p = pointFromEvent(e);
    setDraft({ page: pageIndex, x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) });
  };
  const onUp = () => {
    startRef.current = null;
    if (draft && draft.w > 0.004 && draft.h > 0.004) setRects((prev) => [...prev, draft]);
    setDraft(null);
  };

  const run = async () => {
    if (!bytes) return;
    if (rects.length === 0) return setError("Draw at least one black box to censor.");
    setBusy(true);
    setError("");
    try {
      const out = await censorPdf(bytes, rects);
      const saved = await saveBytes(`${stemName(name)}_censored.pdf`, out);
      toast(saved ? `Saved ${baseName(saved)}` : `Censored ${baseName(name)}`, "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const pageRects = rects.map((r, i) => ({ r, i })).filter((x) => x.r.page === pageIndex);

  return (
    <Dialog
      title="Censor"
      subtitle="Draw black boxes over anything private. The saved copy has every page flattened to an image, so covered text can't be copied out."
      size="wide"
      onClose={onClose}
      footer={
        <>
          <span className="foot-note">{rects.length} box{rects.length === 1 ? "" : "es"}</span>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !bytes} onClick={() => void run()}>
            {busy ? "Rasterizing…" : "Censor and save…"}
          </button>
        </>
      }
    >
      {isTauri && (
        <div className="form-row">
          <button className="btn small" onClick={() => void choose()}>
            <Icon name="folder" size={14} /> Choose another PDF…
          </button>
          <span className="hint">Using {name}</span>
        </div>
      )}
      {!bytes && <p className="hint">Open a PDF first, or choose one above, then drag boxes over the text to hide.</p>}
      {bytes && doc && (
        <>
          <div className="form-row" style={{ alignItems: "center" }}>
            <button className="icon-btn" aria-label="Previous page" disabled={pageIndex === 0} onClick={() => setPageIndex((p) => Math.max(0, p - 1))}>
              <Icon name="chevron-left" size={16} />
            </button>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
              Page {pageIndex + 1} of {doc.numPages}
            </span>
            <button className="icon-btn" aria-label="Next page" disabled={pageIndex >= doc.numPages - 1} onClick={() => setPageIndex((p) => Math.min(doc.numPages - 1, p + 1))}>
              <Icon name="chevron-right" size={16} />
            </button>
            <span className="grow" />
            <button className="btn small" disabled={pageRects.length === 0} onClick={() => setRects((prev) => prev.filter((r) => r.page !== pageIndex))}>
              Clear this page
            </button>
            <button className="btn small" disabled={rects.length === 0} onClick={() => setRects((prev) => prev.slice(0, -1))}>
              Undo last
            </button>
          </div>
          <div className="censor-stage">
            <div
              className="censor-page"
              style={{ width: canvasSize.w || undefined, height: canvasSize.h || undefined, touchAction: "none" }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
            >
              <canvas ref={canvasRef} style={{ width: canvasSize.w || "100%", height: canvasSize.h || "auto" }} />
              {pageRects.map(({ r, i }) => (
                <div key={i} className="censor-rect" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} />
              ))}
              {draft && draft.page === pageIndex && (
                <div className="censor-rect" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%`, background: "rgba(0,0,0,0.55)" }} />
              )}
            </div>
          </div>
        </>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Office (both directions) ----------
function OfficeDialog({ direction, onClose }: { direction: "to-office" | "to-pdf"; onClose: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<"docx" | "pptx">("docx");
  const [source, setSource] = useSource();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a source file.");
    setBusy(true);
    setError("");
    try {
      const outFormat = direction === "to-office" ? target : "pdf";
      const out = await officeConvert(source, outFormat);
      const suffix = direction === "to-office" ? "" : "_converted";
      const saved = await saveBytes(siblingPath(source, suffix, outFormat), out);
      toast(saved ? `Saved ${baseName(saved)}` : "Converted file ready", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={direction === "to-office" ? "PDF to Word or PowerPoint" : "Word or PowerPoint to PDF"}
      subtitle="Uses LibreOffice on your machine. Complex layouts may reflow during conversion."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Converting…" : "Convert and save…"}
          </button>
        </>
      }
    >
      {direction === "to-office" && (
        <div className="choice-row">
          {(
            [
              ["docx", "Word (.docx)", "Opens in Writer"],
              ["pptx", "PowerPoint (.pptx)", "One slide per page"],
            ] as const
          ).map(([value, label, hint]) => (
            <button key={value} className={`choice${target === value ? " active" : ""}`} onClick={() => setTarget(value)}>
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      )}
      <SourceField
        value={source}
        onChange={setSource}
        filter={direction === "to-office" ? { name: "PDF", extensions: ["pdf"] } : { name: "Office document", extensions: ["docx", "doc", "pptx", "ppt", "odt", "odp"] }}
      />
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Images to PDF ----------
function ImagesDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const move = (index: number, delta: number) =>
    setFiles((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const images = await readImageFiles(files);
      const bytes = await imagesToPdf(images);
      const saved = await saveBytes("images.pdf", bytes);
      toast(saved ? `Saved ${baseName(saved)}` : "Images PDF downloaded", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Images to PDF"
      subtitle="Each PNG or JPEG becomes one page, sized to the image at 96 dpi."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || files.length === 0} onClick={() => void run()}>
            {busy ? "Building…" : "Create PDF…"}
          </button>
        </>
      }
    >
      <div className="form-row">
        <button className="btn" onClick={() => inputRef.current?.click()}>
          <Icon name="image" size={15} /> Add images…
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg"
          multiple
          hidden
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            if (picked.length) setFiles((prev) => [...prev, ...picked]);
            e.target.value = "";
          }}
        />
      </div>
      {files.length === 0 ? (
        <p className="hint">PNG and JPEG files are supported.</p>
      ) : (
        <div className="status-list">
          {files.map((file, i) => (
            <div className="status-row" key={`${file.name}-${i}`}>
              <span className="status-name" style={{ width: 24, fontFamily: "var(--font-mono)", color: "var(--text-3)" }}>
                {i + 1}
              </span>
              <span className="status-detail" style={{ color: "var(--text)" }}>
                {file.name} · {formatBytes(file.size)}
              </span>
              <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <Icon name="chevron-left" size={15} style={{ transform: "rotate(90deg)" }} />
              </button>
              <button className="icon-btn" aria-label="Move down" disabled={i === files.length - 1} onClick={() => move(i, 1)}>
                <Icon name="chevron-left" size={15} style={{ transform: "rotate(-90deg)" }} />
              </button>
              <button className="icon-btn" aria-label="Remove image" onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}>
                <Icon name="x" size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- OCR ----------
function OcrDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [pagesText, setPagesText] = useState("");
  const [lang, setLang] = useState("eng");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a PDF to scan.");
    setBusy(true);
    setError("");
    setProgress(null);
    let doc: PDFDocumentProxy | null = null;
    try {
      doc = await loadPdf(await readBytes(source));
      const pages = pagesText.trim() ? parsePageRanges(pagesText, doc.numPages) : Array.from({ length: doc.numPages }, (_, i) => i + 1);
      if (pages.length === 0) throw new Error("Enter at least one page.");
      setProgress({ done: 0, total: pages.length });
      const out = await ocrDocument(doc, pages, lang, (done, total) => setProgress({ done, total }));
      const saved = await saveBytes(siblingPath(source, "_ocr", "pdf"), out);
      toast(saved ? `Saved ${baseName(saved)}` : "Searchable copy ready", "success");
      onClose();
    } catch (e) {
      const message = errorMessage(e);
      setError(/password/i.test(message) ? "This PDF needs a password. Remove its password first, then run OCR." : message);
    } finally {
      await doc?.destroy().catch(() => undefined);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="OCR scanned PDFs"
      subtitle="Renders pages, reads them with Tesseract and writes a new PDF whose pages have a searchable text layer."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Recognising…" : "Run OCR and save…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      <div className="form-row">
        <label className="field-label grow">
          Pages (empty = all)
          <input type="text" value={pagesText} placeholder="1-5, 9-" onChange={(e) => setPagesText(e.target.value)} />
        </label>
        <label className="field-label" style={{ width: 150 }}>
          Language
          <input type="text" list="ocr-langs" value={lang} onChange={(e) => setLang(e.target.value)} />
          <datalist id="ocr-langs">
            {["eng", "ita", "deu", "fra", "spa", "por", "nld", "rus", "pol", "tur", "ell", "ara", "hin", "chi_sim", "jpn", "kor"].map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        </label>
      </div>
      <p className="hint">
        Use Tesseract language codes, or combine them with a plus sign, such as <code>eng+ita</code>.
      </p>
      {progress && (
        <div className="setting" style={{ gap: 6 }}>
          <div className="progress">
            <div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
          </div>
          <span className="hint">
            {busy ? `Rendering page ${Math.max(1, progress.done)} of ${progress.total} and running Tesseract…` : "Finishing…"}
          </span>
        </div>
      )}
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Web page to PDF ----------
function WebDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const out = await webpageToPdf(url);
      let host = "webpage";
      try {
        host = new URL(url.trim()).hostname.replace(/[^a-z0-9.-]/gi, "_") || host;
        if (!host.endsWith(".pdf")) host = `${host}.pdf`;
      } catch {
        // keep fallback name
      }
      const saved = await saveBytes(host, out);
      toast(saved ? `Saved ${baseName(saved)}` : "Web page PDF downloaded", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Web page to PDF"
      subtitle="Loads the page in headless Chromium and saves the printed result."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !url.trim()} onClick={() => void run()}>
            {busy ? "Saving page…" : "Save as PDF…"}
          </button>
        </>
      }
    >
      <label className="field-label">
        Address
        <input
          type="url"
          value={url}
          placeholder="https://example.com/article"
          autoFocus
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && url.trim() && !busy) void run();
          }}
        />
      </label>
      <p className="hint">Pages that need a login may not render. The address is passed straight to the browser.</p>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- PDF/A ----------
function PdfaDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useSource();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    if (!source) return setError("Choose a PDF to convert.");
    setBusy(true);
    setError("");
    try {
      const out = await pdfToPdfa(source);
      const saved = await saveBytes(siblingPath(source, "_pdfa", "pdf"), out);
      toast(saved ? `Saved ${baseName(saved)}` : "PDF/A copy ready", "success");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="PDF to PDF/A"
      subtitle="Converts the file with Ghostscript (PDF/A-2, RGB) for long-term archiving."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Converting…" : "Convert and save…"}
          </button>
        </>
      }
    >
      <SourceField value={source} onChange={setSource} filter={{ name: "PDF", extensions: ["pdf"] }} />
      <p className="hint">Fonts are kept and colours are converted to sRGB. The output uses Ghostscript's built-in PDF/A defaults.</p>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Transcribe ----------
const AUDIO_LANGS = [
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

function TranscribeDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelId, setModelId] = useState("base-q5_1");
  const [downloading, setDownloading] = useState<string | null>(null);
  const [audio, setAudio] = useState<string | null>(null);
  const [lang, setLang] = useState("auto");
  const [translate, setTranslate] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [segments, setSegments] = useState<Segment[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      const list = await whisperModels();
      setModels(list);
      setModelId((current) => {
        const found = list.find((m) => m.id === current && m.downloaded);
        return found ? current : list.find((m) => m.downloaded)?.id ?? current;
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const download = async (id: string) => {
    setDownloading(id);
    setError("");
    try {
      await whisperDownload(id);
      await refresh();
      setModelId(id);
      toast("Model downloaded", "success");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDownloading(null);
    }
  };

  const remove = async (id: string) => {
    try {
      await whisperDelete(id);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const run = async () => {
    if (!audio) return setError("Choose an audio or video file.");
    const model = models.find((m) => m.id === modelId && m.downloaded);
    if (!model) return setError("Download a model first.");
    setBusy(true);
    setError("");
    setSegments(null);
    setProgress(0);
    try {
      const result = await transcribeAudio(modelId, audio, lang, translate, (p) => setProgress(p));
      setSegments(result);
      if (result.length === 0) toast("No speech was recognised in this file.", "info");
      else toast(`Transcribed ${result.length} segments`, "success");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const saveText = async (kind: "txt" | "srt") => {
    if (!segments) return;
    const text = kind === "srt" ? toSrt(segments) : toPlainText(segments);
    const bytes = new TextEncoder().encode(text);
    const base = audio ? stemName(audio) : "transcript";
    const saved = await saveBytes(`${base}.${kind}`, bytes);
    toast(saved ? `Saved ${baseName(saved)}` : `Downloaded ${base}.${kind}`, "success");
  };

  const selectedDownloaded = models.some((m) => m.id === modelId && m.downloaded);

  return (
    <Dialog
      title="Transcribe audio"
      subtitle="Runs Whisper locally on your CPU. Audio stays on this computer; models are one-time downloads from Hugging Face."
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !audio || !selectedDownloaded} onClick={() => void run()}>
            {busy ? (progress !== null ? `Transcribing ${Math.round(progress)}%` : "Transcribing…") : "Transcribe"}
          </button>
        </>
      }
    >
      <div className="field-label">
        Audio or video file
        <div className="file-pick">
          <span className="file-name">{audio ? baseName(audio) : "No file chosen"}</span>
          <button
            className="btn small"
            onClick={async () => {
              const paths = await pickOpenFiles([{ name: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "mp4", "mov", "flac", "ogg"] }], false);
              if (paths[0]) setAudio(paths[0]);
            }}
          >
            Choose…
          </button>
        </div>
      </div>

      <div className="setting" style={{ gap: 8 }}>
        <span className="setting-title" style={{ fontSize: 12.5, fontWeight: 600 }}>
          Model
        </span>
        <div className="status-list">
          {models.length === 0 && <div className="status-row">Could not read the model folder.</div>}
          {models.map((m) => (
            <label className="status-row" key={m.id} style={{ cursor: m.downloaded ? "pointer" : "default" }}>
              <input type="radio" name="whisper-model" checked={modelId === m.id && m.downloaded} disabled={!m.downloaded} onChange={() => setModelId(m.id)} />
              <span className="status-name">{m.name}</span>
              <span className="status-detail">{m.size_mb} MB</span>
              {m.downloaded ? (
                <>
                  <span className="chip ok">
                    <Icon name="check" size={12} /> Ready
                  </span>
                  <button
                    className="icon-btn"
                    aria-label={`Delete ${m.name} model`}
                    title="Delete downloaded model"
                    disabled={downloading !== null || busy}
                    onClick={(e) => {
                      e.preventDefault();
                      void remove(m.id);
                    }}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </>
              ) : (
                <button
                  className="btn small"
                  disabled={downloading !== null || busy}
                  onClick={(e) => {
                    e.preventDefault();
                    void download(m.id);
                  }}
                >
                  {downloading === m.id ? "Downloading…" : "Download"}
                </button>
              )}
            </label>
          ))}
        </div>
        {downloading && <span className="hint">Downloading ggml-{downloading}.bin from Hugging Face…</span>}
      </div>

      <div className="form-row">
        <label className="field-label" style={{ width: 190 }}>
          Spoken language
          <select value={lang} onChange={(e) => setLang(e.target.value)}>
            {AUDIO_LANGS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="check" style={{ paddingBottom: 7 }}>
          <input type="checkbox" checked={translate} onChange={(e) => setTranslate(e.target.checked)} /> Translate to English
        </label>
      </div>

      {progress !== null && (
        <div className="progress" aria-label="Transcription progress">
          <div style={{ width: `${Math.min(100, Math.max(0, progress))}%` }} />
        </div>
      )}

      {segments && segments.length > 0 && (
        <div className="result-box">
          <div className="form-row" style={{ alignItems: "center" }}>
            <strong className="grow">{segments.length} segments</strong>
            <button className="btn small" onClick={() => void saveText("txt")}>
              <Icon name="download" size={14} /> Save TXT…
            </button>
            <button className="btn small" onClick={() => void saveText("srt")}>
              <Icon name="download" size={14} /> Save SRT…
            </button>
            <button
              className="btn small"
              onClick={() => {
                void navigator.clipboard?.writeText(toPlainText(segments)).then(
                  () => toast("Transcript copied", "success"),
                  () => toast("Clipboard is not available", "error"),
                );
              }}
            >
              <Icon name="copy" size={14} /> Copy
            </button>
          </div>
          <div style={{ maxHeight: 180, overflowY: "auto", whiteSpace: "pre-wrap", lineHeight: 1.5, fontSize: 12.5 }}>{toPlainText(segments)}</div>
        </div>
      )}
      <p className="hint">Saved TXT files start a new paragraph after every pause longer than 1.5 seconds. SRT keeps segment timings.</p>
      <ErrorLine message={error} />
    </Dialog>
  );
}

// ---------- Tools panel ----------
export function ToolsPanel() {
  const toolDialog = useApp((s) => s.ui.toolDialog);
  const setUi = useApp((s) => s.setUi);
  const toast = useApp((s) => s.toast);
  const toggleRightPanel = useApp((s) => s.toggleRightPanel);
  const [statuses, setStatuses] = useState<ToolStatus[]>([]);
  const [needs, setNeeds] = useState<{ id: string; name: string; hint: string }[]>([]);

  useEffect(() => {
    void detectTools().then((list) => {
      setStatuses(list);
      setNeeds(list.filter((t) => !t.found).map((t) => ({ id: t.id, name: t.name, hint: t.hint })));
    });
  }, [toolDialog]);

  const toolNeeds = useMemo(() => {
    const map: Record<string, string[]> = {
      "pdf-word": ["libreoffice"],
      "office-pdf": ["libreoffice"],
      ocr: ["tesseract"],
      "web-pdf": ["browser"],
      pdfa: ["ghostscript"],
    };
    return map;
  }, []);

  const openTool = (tool: ToolDef) => {
    if (!isTauri && tool.desktopOnly) {
      toast("This tool runs in the desktop app. The web preview only reads and annotates PDFs.", "info");
      return;
    }
    setUi({ toolDialog: tool.id });
  };

  const missingFor = (id: string): string[] => {
    const required = toolNeeds[id] ?? [];
    return required
      .map((key) => statuses.find((s) => s.id === key))
      .filter((s): s is ToolStatus => !!s && !s.found)
      .map((s) => s.hint);
  };

  const close = () => setUi({ toolDialog: null });

  return (
    <>
      <div className="panel-head">
        <span className="panel-title">Tools</span>
        <button className="icon-btn" aria-label="Close tools panel" onClick={() => toggleRightPanel("tools")}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div className="panel-scroll">
        {!isTauri && (
          <div className="tool-group">
            <p className="hint">File conversion tools unlock in the desktop app. Extract pages, Censor and Images to PDF work right here.</p>
          </div>
        )}
        {GROUPS.map((group) => (
          <div className="tool-group" key={group.title}>
            <h3>{group.title.toUpperCase()}</h3>
            <div className="tool-list">
              {group.tools.map((tool) => {
                const missing = missingFor(tool.id);
                return (
                  <button key={tool.id} className="tool-item" onClick={() => openTool(tool)}>
                    <span className="tool-icon">
                      <Icon name={tool.icon} size={16} />
                    </span>
                    <span className="tool-text">
                      <span className="tool-name">{tool.name}</span>
                      <span className="tool-desc">{missing.length > 0 ? missing[0] : tool.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {isTauri && needs.length > 0 && (
          <div className="tool-group">
            <h3>OPTIONAL DEPENDENCIES</h3>
            <p className="hint">
              Missing: {needs.map((n) => n.name).join(", ")}. Tools that need them show install hints in Settings → Tools.
            </p>
          </div>
        )}
      </div>

      {toolDialog === "merge" && <MergeDialog onClose={close} />}
      {toolDialog === "split" && <SplitDialog onClose={close} />}
      {toolDialog === "extract" && <ExtractDialog onClose={close} />}
      {toolDialog === "organize" && <OrganizeDialog onClose={close} />}
      {toolDialog === "compress" && <CompressDialog onClose={close} />}
      {toolDialog === "protect" && <ProtectDialog onClose={close} />}
      {toolDialog === "unlock" && <UnlockDialog onClose={close} />}
      {toolDialog === "censor" && <CensorDialog onClose={close} />}
      {toolDialog === "pdf-word" && <OfficeDialog direction="to-office" onClose={close} />}
      {toolDialog === "office-pdf" && <OfficeDialog direction="to-pdf" onClose={close} />}
      {toolDialog === "images-pdf" && <ImagesDialog onClose={close} />}
      {toolDialog === "ocr" && <OcrDialog onClose={close} />}
      {toolDialog === "web-pdf" && <WebDialog onClose={close} />}
      {toolDialog === "pdfa" && <PdfaDialog onClose={close} />}
      {toolDialog === "transcribe" && <TranscribeDialog onClose={close} />}
    </>
  );
}
