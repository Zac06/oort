# oort

**A calm, fast desktop PDF reader, annotator and toolbox.** Read and search PDFs, mark them up with text boxes, highlights, ink, comments, LaTeX formulas, signatures and images, then merge, split, compress, censor, OCR, convert, protect and transcribe documents — mostly on your own machine.

Built with Tauri v2, React and TypeScript. The landing page lives in [`docs/`](docs/) and is published with GitHub Pages.

![oort reading a PDF with annotations and the assistant panel open](docs/assets/hero.png)

## Features

- **Reading** — multi-tab workspace, continuous or single-page scrolling, fit page / fit width / manual zoom, resizable Pages and right panels, trackpad pinch and `Ctrl`/`Cmd` + scroll zoom anchored at the cursor, page thumbnails, document bookmarks, captions and headings panel, page number indicator, light and dark themes, custom accent colour. Zoom and scroll position are remembered per document. Open a PDF from the command line with `oort paper.pdf`.
- **Find in document** — `Ctrl+F` search with match highlighting and next / previous navigation.
- **Annotations** — text boxes (family, size, colour, bold/italic, wrapping), text highlights with a colour palette available while the marker is active, ink strokes with live colour and width controls, comment notes, images, reusable drawn signatures, and LaTeX formulas rendered with MathJax.
- **Editing** — select, move, resize, edit and delete annotations, with per-tab undo / redo. Annotations are stored in normalised page coordinates, stay attached through zoom and rotation, and are burned cleanly into saved PDFs and print output.
- **Saving and printing** — save changes into the original PDF or save a copy; print with annotations.
- **Presentation mode** — `F5` shows one page at a time at full page fit; arrow keys, `PageUp`/`PageDown`, `Home`/`End`, clicking the left or right side of the page, right-clicking to go back, and `Esc` drive it.
- **Tools** — merge, split, extract, reorder and rotate pages, compress, password-protect (AES-128), remove passwords, censor regions, convert PDF ↔ Word/PowerPoint/OpenDocument, images → PDF, OCR scanned PDFs, web page → PDF, PDF/A archival copies and audio transcription. A microphone button next to the text box tool dictates (live) or transcribes an audio file into a text box; the Whisper model and language are chosen in Settings > Speech.
- **AI assistant** — chat about the open document from the right-hand panel. Use an OpenAI-compatible API (OpenAI, OpenRouter, Ollama, LM Studio…), Anthropic, or a local CLI backend. Attach ticked documents as context, attach files, and keep history between sessions. Replies render Markdown: bold, italic, headings, lists, inline and fenced code blocks, and LaTeX math blocks.
- **Updates** — checks GitHub Releases for newer signed builds, downloads and verifies the signature, then installs and restarts.
- **Runs in a browser for development** — when not inside Tauri, the UI falls back to `<input type="file">`, localStorage and blob downloads; desktop-only tools explain that they need the desktop app.

## Install

Download the latest signed build for Windows, macOS or Linux from the [Releases page](https://github.com/Zac06/oort/releases), or from the [landing page](https://zac06.github.io/oort/). The desktop app checks that page for updates and verifies each update signature.

Build from source:

**Requirements**

- Rust (stable) and Cargo
- Node.js 20 or newer and npm
- [Tauri v2 system prerequisites](https://tauri.app/start/prerequisites/) for your platform
- CMake and Clang (needed to compile `whisper-rs` / whisper.cpp)
  - Debian/Ubuntu: `sudo apt install cmake clang libclang-dev build-essential curl wget file libssl-dev libasound2-dev libwebkit2gtk-4.1-dev librsvg2-dev patchelf libxdo-dev libayatana-appindicator3-dev`
  - macOS: `xcode-select --install` plus `brew install cmake`
  - Windows: Visual Studio Build Tools with the C++ workload, plus CMake and LLVM/Clang

```sh
git clone https://github.com/Zac06/oort.git
cd oort
npm install
npm run tauri dev     # development
npm run tauri build   # produce installers in src-tauri/target/release/bundle
```

### Checks

```sh
npm test              # vitest: coordinates, page ranges, annotations, LaTeX rendering
npm run build         # tsc + vite production build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

The sample paper used for the screenshot and demo mode can be regenerated with `npm run sample`, and the hero screenshot with `npm run screenshot` (Playwright with Chromium).

## Optional engines and tools

The core PDF operations are pure Rust (`lopdf`) and TypeScript (`pdf-lib` + `pdf.js`), so most tools work out of the box. The tools below use system programs when available; **Settings → Tools and CLIs** shows what oort detected and how to install anything missing. Each tool is also listed in the Tools panel with its own requirement hints.

| Tool | Engine |
| --- | --- |
| Merge, extract, split, reorder/rotate, compress, protect (AES-128), unlock | Built in (Rust `lopdf`, TypeScript `pdf-lib`) |
| Censor, images → PDF | Built in (frontend; censor flattens every page to an image and burns black rectangles into the pixels) |
| PDF → Word/PowerPoint, Word/PowerPoint/OpenDocument → PDF | LibreOffice (`soffice`) |
| OCR scanned PDFs | Tesseract (`tesseract`) with language data; pages are rendered in the frontend and merged back in Rust |
| Web page → PDF | Headless Chromium, Chrome or Edge |
| PDF → PDF/A | Ghostscript (`gs`) |
| Transcribe audio | `whisper-rs` (whisper.cpp) with GGML models downloaded from the `ggerganov/whisper.cpp` repository on Hugging Face into the app data directory |
| Assistant via CLI | `opencode`, `agy` (antigravity), `codex` or `claude`, detected on `PATH` |

Whisper models offered in the Transcribe dialog: `tiny-q5_1`, `tiny`, `base-q5_1`, `base`, `small-q5_1`, `small`, `medium-q5_0`, `large-v3-turbo-q5_0`. Models are downloaded on demand and can be deleted from the same dialog. Transcripts can be saved as plain text or SRT.

### Assistant configuration

Open **Settings → Assistant** and choose a backend:

- **API key** — either *OpenAI-compatible* (set base URL, API key and model; works with OpenAI, OpenRouter, Ollama, LM Studio and other compatible servers) or *Anthropic* (API key and model).
- **CLI** — pick `opencode`, `agy`, `codex` or `claude` from the detected executables. Models and effort levels are read from the CLI when available.

API keys and CLI settings are stored locally in the app's data directory, never in this repository. Ticked documents are sent as text with your question. Reasoning effort can be selected per provider.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Open PDF | `Ctrl/Cmd+O` |
| Find in document | `Ctrl/Cmd+F` |
| Save | `Ctrl/Cmd+S` |
| Save as | `Ctrl/Cmd+Shift+S` |
| Close tab | `Ctrl/Cmd+W` |
| Next / previous tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| Reopen closed tab | `Ctrl/Cmd+Shift+T` |
| Print | `Ctrl/Cmd+P` |
| Undo / redo | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` (or `Ctrl/Cmd+Shift+Z`) |
| Zoom in / out / reset | `Ctrl/Cmd+=` / `Ctrl/Cmd+-` / `Ctrl/Cmd+0` |
| Zoom around the cursor | `Ctrl/Cmd` + scroll, or trackpad pinch |
| Resize a side panel | Drag its divider, or focus it and press `←`/`→` |
| Presentation mode | `F5` |
| Delete selected annotation | `Delete` or `Backspace` |
| Back out of tool / close search | `Esc` |
| Page navigation | `←`/`→`, `↑`/`↓`, `PageUp`/`PageDown`, `Home`/`End`, `Space` |

Drag and drop a PDF onto the window to open it.

## Updates and release signing

oort uses the Tauri updater. The public key is committed in `src-tauri/tauri.conf.json` under `plugins.updater.pubkey`; the matching private key is **not** in this repository. The updater checks:

```
https://github.com/Zac06/oort/releases/latest/download/latest.json
```

The release workflow (`.github/workflows/release.yml`) runs on version tags pushed to GitHub, builds signed bundles for Linux, Windows and macOS (universal), and attaches `latest.json` and `.sig` files to the release.

### Required repository secrets

The maintainer must add two secrets to the GitHub repository before pushing a version tag. A signing keypair was generated outside the repository (`~/.tauri/oort.key` and its password file `~/.tauri/oort.key.password`, both owner-readable only). Set them with the GitHub CLI:

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/oort.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < ~/.tauri/oort.key.password
```

Never commit the private key or its password. To rotate keys, generate a new pair with `npx tauri signer generate -w ~/.tauri/oort.key`, replace `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, update the two secrets, and publish a release.

### Publishing a release

```sh
git tag v0.1.0
git push origin v0.1.0
```

The workflow produces a **draft** release with the assets (`oort_0.1.0_amd64.AppImage`, `oort_0.1.0_amd64.deb`, `oort_0.1.0_x64-setup.exe`, `oort_0.1.0_x64_en-US.msi`, `oort_0.1.0_universal.dmg`, signatures and `latest.json`). Review the assets, publish the draft, then check the landing page's Install section and the app's **Settings → Updates**.

## Landing page

`docs/` is a static site (no build step): `index.html`, `style.css`, `app.js`, self-hosted fonts under `docs/fonts/`, the hero screenshot and the shared icon. `.github/workflows/pages.yml` deploys it to GitHub Pages on every push to `main` that touches `docs/`. The page reads the latest GitHub release and fills the download button and commands for the detected OS; until a public release exists it shows source build instructions. Preview locally with:

```sh
cd docs && python3 -m http.server 8787
```

## Project layout

```
docs/                         static landing page (GitHub Pages)
public/                       favicon, pdf.js worker/cmaps/standard fonts, sample.pdf
scripts/                      sample generator, Playwright screenshot script
src/
  components/                 Viewer, PageView, Toolbar, Sidebar, ChatPanel, ToolsPanel, Settings…
  lib/                        PDF.js loading, pdf-lib export, annotations, LaTeX, tools, updater, AI
  state/store.ts              zustand store: tabs, settings, chat history, persistence
  styles.css                  light/dark themes and UI styles
src-tauri/
  src/pdfops.rs               merge, extract, split, edit (reorder/rotate), compress, protect, unlock
  src/tools.rs                external tool detection, LibreOffice, Tesseract, Chromium, Ghostscript
  src/transcribe.rs           whisper.cpp model management (resumable, cancellable downloads) and transcription
  src/dictation.rs            live microphone dictation (cpal capture, phrase chunking, whisper)
  src/ai_cli.rs               local CLI assistant backends
  src/store.rs                JSON app-data store and raw file IO commands
  tauri.conf.json             window, bundle, updater endpoint and public key
```

## Licence

MIT © 2026 Zac06
