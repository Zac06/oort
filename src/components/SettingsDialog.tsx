import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { listCliModels } from "../lib/ai";
import { errorMessage, isTauri, openExternal, uid } from "../lib/tauri";
import { SPEECH_LANGS, detectCliBackends, detectTools, type CliBackend, type ToolStatus } from "../lib/tools";
import { checkUpdate, hasPendingUpdate, installPendingUpdate } from "../lib/updater";
import { ACCENT_PRESETS, type CliBackendId, type ThemeMode, type UpdateMode, type ZoomMode } from "../lib/types";
import { useSpeech } from "../state/speech";
import { useApp } from "../state/store";
import { ErrorLine } from "./Dialog";
import { Icon } from "./Icon";

const SECTIONS: { id: string; label: string; icon: string }[] = [
  { id: "appearance", label: "Appearance", icon: "sun" },
  { id: "viewing", label: "Viewing", icon: "page" },
  { id: "updates", label: "Updates", icon: "download" },
  { id: "ai", label: "Assistant", icon: "sparkles" },
  { id: "speech", label: "Speech", icon: "mic" },
  { id: "tools", label: "Tools and CLIs", icon: "sliders" },
  { id: "signatures", label: "Signatures", icon: "signature" },
  { id: "about", label: "About", icon: "eye" },
];

function SignaturePad({ onSave }: { onSave: (dataUrl: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = 560;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#161b24";
  }, []);

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * canvas.width, y: ((e.clientY - rect.top) / rect.height) * canvas.height };
  };
  const down = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    drawing.current = true;
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 0.01, p.y + 0.01);
    ctx.stroke();
    setHasInk(true);
  };
  const move = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const p = pos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const up = () => {
    drawing.current = false;
  };
  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };
  const save = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let minX = canvas.width;
    let minY = canvas.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] > 24) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return;
    const pad = 10;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(canvas.width - 1, maxX + pad);
    maxY = Math.min(canvas.height - 1, maxY + pad);
    const out = document.createElement("canvas");
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext("2d")?.drawImage(canvas, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    onSave(out.toDataURL("image/png"));
    clear();
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        className="sig-pad"
        aria-label="Signature drawing area"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="form-row">
        <button className="btn" disabled={!hasInk} onClick={save}>
          Save signature
        </button>
        <button className="btn" disabled={!hasInk} onClick={clear}>
          Clear
        </button>
      </div>
    </>
  );
}

function AppearanceSection() {
  const settings = useApp((s) => s.settings);
  const updateSettings = useApp((s) => s.updateSettings);
  return (
    <>
      <h2>Appearance</h2>
      <div className="setting">
        <span className="setting-title">Theme</span>
        <div className="choice-row">
          {(
            [
              ["light", "Light", "Cool mist surfaces"],
              ["dark", "Dark", "Low-light reading"],
              ["system", "System", "Follow the OS"],
            ] as const
          ).map(([value, label, hint]) => (
            <button key={value} className={`choice${settings.theme === value ? " active" : ""}`} onClick={() => updateSettings({ theme: value as ThemeMode })}>
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <span className="setting-title">Accent colour</span>
        <span className="setting-desc">Used for buttons, selections, focus rings and new comment pins.</span>
        <div className="accent-grid">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              className={`accent-dot${settings.accent.toLowerCase() === preset.value.toLowerCase() ? " active" : ""}`}
              style={{ background: preset.value }}
              title={preset.name}
              aria-label={`${preset.name} accent`}
              onClick={() => updateSettings({ accent: preset.value })}
            />
          ))}
          <label className="field" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-2)" }}>
            <input type="color" aria-label="Custom accent colour" value={settings.accent} onChange={(e) => updateSettings({ accent: e.target.value })} />
            Custom
          </label>
          <span className="hint" style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
            {settings.accent.toUpperCase()}
          </span>
        </div>
      </div>
    </>
  );
}

function ViewingSection() {
  const settings = useApp((s) => s.settings);
  const updateSettings = useApp((s) => s.updateSettings);
  return (
    <>
      <h2>Viewing</h2>
      <div className="setting">
        <span className="setting-title">Default zoom for new tabs</span>
        <span className="setting-desc">Each document keeps its own zoom while it is open. Fit modes follow the window as you resize.</span>
        <div className="choice-row">
          {(
            [
              ["auto", "Auto", "Fit page or width"],
              ["page-fit", "Fit page", "Whole page visible"],
              ["page-width", "Fit width", "Use the full width"],
              ["actual", "Actual size", "100% at 96 dpi"],
            ] as const
          ).map(([value, label, hint]) => (
            <button key={value} className={`choice${settings.defaultZoom === value ? " active" : ""}`} onClick={() => updateSettings({ defaultZoom: value as ZoomMode })}>
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <span className="setting-title">How zoom works</span>
        <p className="hint">
          Use the zoom buttons, Ctrl + plus / minus, or click the zoom readout in the status bar to cycle modes. Actual size draws one PDF point as 96/72 screen pixels.
        </p>
      </div>
    </>
  );
}

function UpdatesSection() {
  const updateMode = useApp((s) => s.settings.updateMode);
  const updateSettings = useApp((s) => s.updateSettings);
  const updateInfo = useApp((s) => s.ui.updateInfo);
  const updateStatus = useApp((s) => s.ui.updateStatus);
  const setUi = useApp((s) => s.setUi);
  const toast = useApp((s) => s.toast);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    if (!isTauri) {
      toast("Updates are handled by the desktop app.", "info");
      return;
    }
    setChecking(true);
    setUi({ updateStatus: "Checking for updates…" });
    try {
      const info = await checkUpdate();
      setUi({ updateInfo: info, updateStatus: info ? `Version ${info.version} is available.` : "You have the latest version." });
    } catch (e) {
      setUi({ updateStatus: `Could not check for updates: ${errorMessage(e)}` });
    } finally {
      setChecking(false);
    }
  };

  const install = async () => {
    setUi({ updateStatus: "Downloading update…" });
    try {
      await installPendingUpdate((downloaded, total) => {
        const pct = total ? ` ${Math.round((downloaded / total) * 100)}%` : "";
        setUi({ updateStatus: `Downloading update…${pct}` });
      });
      setUi({ updateStatus: "Update installed. Restarting…" });
    } catch (e) {
      setUi({ updateStatus: `Update failed: ${errorMessage(e)}` });
    }
  };

  return (
    <>
      <h2>Updates</h2>
      <div className="setting">
        <span className="setting-title">When to check</span>
        <span className="setting-desc">oort asks GitHub Releases for a newer signed build. Updates install from inside the app and restart it.</span>
        <div className="choice-row">
          {(
            [
              ["manual", "Manually", "Only when I click"],
              ["check", "Check and tell me", "Notify before installing"],
              ["auto", "Install automatically", "Download on launch"],
            ] as const
          ).map(([value, label, hint]) => (
            <button key={value} className={`choice${updateMode === value ? " active" : ""}`} onClick={() => updateSettings({ updateMode: value as UpdateMode })}>
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="result-box">
        <div className="form-row" style={{ alignItems: "center" }}>
          <span className="grow">
            Installed version <strong>0.1.0</strong>
          </span>
          <button className="btn" disabled={checking || !isTauri} onClick={() => void check()}>
            {checking ? "Checking…" : "Check now"}
          </button>
        </div>
        {updateStatus && <span className="hint">{updateStatus}</span>}
        {updateInfo && (
          <>
            <span>
              New version <strong>{updateInfo.version}</strong>
            </span>
            {updateInfo.notes && <div style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "var(--text-2)", maxHeight: 130, overflowY: "auto" }}>{updateInfo.notes}</div>}
            {isTauri && (
              <div>
                <button className="btn primary small" disabled={!hasPendingUpdate()} onClick={() => void install()}>
                  <Icon name="download" size={14} /> Download and install
                </button>
              </div>
            )}
          </>
        )}
        {!isTauri && <span className="hint">The web preview cannot update itself. Release builds are listed on GitHub.</span>}
      </div>
    </>
  );
}

function AiSection({ backends }: { backends: CliBackend[] }) {
  const ai = useApp((s) => s.settings.ai);
  const updateAi = useApp((s) => s.updateAi);
  const [models, setModels] = useState<string[]>([]);
  const [modelsState, setModelsState] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);

  const backend = ai.backend;
  const cliBackend = backend === "api" ? null : ai.cli[backend as CliBackendId];

  const loadModels = async (id: string) => {
    setLoadingModels(true);
    setModelsState("");
    try {
      const list = await listCliModels(id);
      setModels(list);
      if (list.length === 0) setModelsState("This CLI does not list models. Type a model name or leave it empty for its default.");
    } catch (e) {
      setModels([]);
      setModelsState(errorMessage(e));
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    if (backend === "opencode" || backend === "agy") void loadModels(backend);
    else {
      setModels([]);
      setModelsState("");
    }
  }, [backend]);

  const backendHint = (id: CliBackendId) => {
    const found = backends.find((b) => b.id === id);
    if (!isTauri) return "Available in the desktop app.";
    if (!found) return "Checking…";
    return found.found ? `Found at ${found.path}` : found.hint;
  };

  const setCliField = (field: "model" | "effort", value: string) => {
    if (!backend || backend === "api") return;
    updateAi({ cli: { ...ai.cli, [backend]: { ...ai.cli[backend], [field]: value } } });
  };

  return (
    <>
      <h2>Assistant</h2>
      <div className="setting">
        <span className="setting-title">Backend</span>
        <span className="setting-desc">Use a hosted API with your own key, or hand prompts to a coding CLI already signed in on this computer. Keys stay on this machine in the app data folder.</span>
        <div className="choice-row">
          {(
            [
              ["api", "API key", "OpenAI-compatible or Anthropic"],
              ["opencode", "OpenCode CLI", "opencode run"],
              ["agy", "agy CLI", "Antigravity"],
              ["codex", "Codex CLI", "codex exec"],
              ["claude", "Claude Code", "claude CLI"],
            ] as const
          ).map(([value, label, hint]) => (
            <button key={value} className={`choice${backend === value ? " active" : ""}`} onClick={() => updateAi({ backend: value })}>
              {label}
              <small>{hint}</small>
            </button>
          ))}
        </div>
      </div>

      {backend === "api" ? (
        <>
          <div className="setting">
            <span className="setting-title">Provider</span>
            <div className="choice-row">
              {(
                [
                  ["openai", "OpenAI-compatible", "OpenAI, OpenRouter, Ollama, LM Studio…"],
                  ["anthropic", "Anthropic", "Messages API"],
                ] as const
              ).map(([value, label, hint]) => (
                <button key={value} className={`choice${ai.apiProvider === value ? " active" : ""}`} onClick={() => updateAi({ apiProvider: value })}>
                  {label}
                  <small>{hint}</small>
                </button>
              ))}
            </div>
          </div>
          {ai.apiProvider === "openai" ? (
            <>
              <label className="field-label">
                Base URL
                <input
                  type="url"
                  value={ai.openai.baseUrl}
                  placeholder="https://api.openai.com/v1"
                  onChange={(e) => updateAi({ openai: { ...ai.openai, baseUrl: e.target.value } })}
                />
                <span className="hint">Anything that speaks /chat/completions works. Requests stream over SSE.</span>
              </label>
              <div className="form-row">
                <label className="field-label grow">
                  API key
                  <input
                    type="password"
                    value={ai.openai.apiKey}
                    placeholder="sk-…"
                    autoComplete="off"
                    onChange={(e) => updateAi({ openai: { ...ai.openai, apiKey: e.target.value } })}
                  />
                </label>
                <label className="field-label grow">
                  Model
                  <input
                    type="text"
                    list="openai-models"
                    value={ai.openai.model}
                    onChange={(e) => updateAi({ openai: { ...ai.openai, model: e.target.value } })}
                  />
                  <datalist id="openai-models">
                    {["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1", "o4-mini"].map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </label>
              </div>
              <label className="field-label" style={{ maxWidth: 220 }}>
                Reasoning effort
                <select value={ai.openai.reasoning} onChange={(e) => updateAi({ openai: { ...ai.openai, reasoning: e.target.value } })}>
                  {["off", "low", "medium", "high"].map((r) => (
                    <option key={r} value={r}>
                      {r === "off" ? "Default (off)" : r}
                    </option>
                  ))}
                </select>
                <span className="hint">Only sent for reasoning models that accept reasoning_effort.</span>
              </label>
            </>
          ) : (
            <>
              <label className="field-label">
                API key
                <input
                  type="password"
                  value={ai.anthropic.apiKey}
                  placeholder="sk-ant-…"
                  autoComplete="off"
                  onChange={(e) => updateAi({ anthropic: { ...ai.anthropic, apiKey: e.target.value } })}
                />
              </label>
              <div className="form-row">
                <label className="field-label grow">
                  Model
                  <input
                    type="text"
                    list="anthropic-models"
                    value={ai.anthropic.model}
                    onChange={(e) => updateAi({ anthropic: { ...ai.anthropic, model: e.target.value } })}
                  />
                  <datalist id="anthropic-models">
                    {["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"].map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </label>
                <label className="field-label" style={{ maxWidth: 220 }}>
                  Thinking
                  <select value={ai.anthropic.reasoning} onChange={(e) => updateAi({ anthropic: { ...ai.anthropic, reasoning: e.target.value } })}>
                    {["off", "low", "medium", "high"].map((r) => (
                      <option key={r} value={r}>
                        {r === "off" ? "Off" : r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
        </>
      ) : (
        cliBackend && (
          <>
            <p className="hint">{backendHint(backend)}</p>
            <div className="form-row">
              <label className="field-label grow">
                Model {models.length > 0 ? `(${models.length} available)` : ""}
                <input
                  type="text"
                  list={`cli-models-${backend}`}
                  value={cliBackend.model}
                  placeholder="Leave empty for the CLI default"
                  onChange={(e) => setCliField("model", e.target.value)}
                />
                <datalist id={`cli-models-${backend}`}>
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>
              <label className="field-label" style={{ width: 150 }}>
                Effort
                <select value={cliBackend.effort} onChange={(e) => setCliField("effort", e.target.value)}>
                  <option value="">Default</option>
                  {(backends.find((b) => b.id === backend)?.efforts ?? ["low", "medium", "high"]).map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
              </label>
              {(backend === "opencode" || backend === "agy") && (
                <button className="btn" style={{ marginBottom: 1 }} disabled={loadingModels || !isTauri} onClick={() => void loadModels(backend)}>
                  {loadingModels ? "Loading…" : "Refresh models"}
                </button>
              )}
            </div>
            {modelsState && <p className="hint">{modelsState}</p>}
            <p className="hint">
              CLI answers arrive in one piece after the command finishes; Stop is available for API providers. Chat history is sent as plain text in the prompt.
            </p>
          </>
        )
      )}
    </>
  );
}

function ToolsSection({ tools, backends, refresh }: { tools: ToolStatus[]; backends: CliBackend[]; refresh: () => void }) {
  return (
    <>
      <h2>Tools and CLIs</h2>
      <p className="hint">oort uses these programs when they are installed. Nothing is bundled; missing ones only disable the matching tool.</p>
      <div className="status-list">
        {tools.length === 0 && <div className="status-row">Tool detection is available in the desktop app.</div>}
        {tools.map((tool) => (
          <div className="status-row" key={tool.id}>
            <span className="status-name">{tool.name}</span>
            <span className="status-detail" title={tool.path ?? undefined}>
              {tool.found ? tool.path : tool.hint}
            </span>
            <span className={`chip ${tool.found ? "ok" : ""}`}>{tool.found ? "Found" : "Missing"}</span>
          </div>
        ))}
      </div>
      <span className="setting-title" style={{ fontSize: 13, fontWeight: 600 }}>
        Assistant CLIs
      </span>
      <div className="status-list">
        {backends.length === 0 && <div className="status-row">CLI detection is available in the desktop app.</div>}
        {backends.map((b) => (
          <div className="status-row" key={b.id}>
            <span className="status-name">{b.name}</span>
            <span className="status-detail" title={b.path ?? undefined}>
              {b.found ? b.path : b.hint}
            </span>
            <span className={`chip ${b.found ? "ok" : ""}`}>{b.found ? "Found" : "Missing"}</span>
          </div>
        ))}
      </div>
      <div>
        <button className="btn small" onClick={refresh}>
          <Icon name="refresh" size={14} /> Check again
        </button>
      </div>
      <p className="hint">
        Whisper transcription runs inside the app and does not need an external program. Models are managed in Tools → Transcribe audio.
      </p>
    </>
  );
}

function SignaturesSection() {
  const signatures = useApp((s) => s.settings.signatures);
  const updateSettings = useApp((s) => s.updateSettings);
  const toast = useApp((s) => s.toast);
  return (
    <>
      <h2>Signatures</h2>
      <p className="hint">Draw a signature with the mouse, trackpad or pen. Saved signatures appear under the Signature button in the toolbar; pick one to place it on the current page.</p>
      <SignaturePad
        onSave={(dataUrl) => {
          if (dataUrl.length > 600_000) {
            toast("That signature is too large to save. Try a shorter stroke.", "error");
            return;
          }
          updateSettings({ signatures: [...signatures, { id: uid(), dataUrl }] });
          toast("Signature saved", "success");
        }}
      />
      {signatures.length > 0 && (
        <div className="signature-list">
          {signatures.map((sig) => (
            <div className="signature-card" key={sig.id}>
              <img src={sig.dataUrl} alt="Saved signature" />
              <button
                aria-label="Delete signature"
                onClick={() => updateSettings({ signatures: signatures.filter((s) => s.id !== sig.id) })}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function SpeechSection() {
  const speech = useApp((s) => s.settings.speech);
  const updateSettings = useApp((s) => s.updateSettings);
  const { models, progress, error, refresh, download, cancel, remove } = useSpeech();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isTauri) {
    return (
      <>
        <h2>Speech</h2>
        <p className="hint">Speech tools run in the desktop app.</p>
      </>
    );
  }
  const mb = (bytes: number) => Math.round(bytes / 1_000_000);
  return (
    <>
      <h2>Speech</h2>
      <p className="hint">
        Used by the Transcribe audio tool and by the microphone button next to the text box tool, which dictates or transcribes an audio file straight into a text box. Whisper runs on this computer; models are one-time downloads from Hugging Face.
      </p>
      <div className="setting" style={{ gap: 8 }}>
        <span className="setting-title">Model</span>
        <div className="status-list">
          {models.length === 0 && <div className="status-row">Could not read the model folder.</div>}
          {models.map((m) => {
            const p = progress[m.id];
            const pct = p && p.total > 0 ? Math.min(100, Math.round((p.downloaded / p.total) * 100)) : 0;
            return (
              <label className="status-row" key={m.id} style={{ cursor: m.downloaded ? "pointer" : "default" }}>
                <input type="radio" name="speech-model" checked={speech.model === m.id && m.downloaded} disabled={!m.downloaded} onChange={() => updateSettings({ speech: { ...speech, model: m.id } })} />
                <span className="status-name">{m.name}</span>
                <span className="status-detail">{m.size_mb} MB</span>
                {m.downloaded ? (
                  <>
                    <span className="chip ok">
                      <Icon name="check" size={12} /> Ready
                    </span>
                    <button className="icon-btn" aria-label={`Delete ${m.name} model`} title="Delete downloaded model" onClick={(e) => (e.preventDefault(), void remove(m.id))}>
                      <Icon name="trash" size={15} />
                    </button>
                  </>
                ) : p ? (
                  <>
                    <span className="progress" style={{ width: 90 }} aria-label={`Downloading ${m.name}`}>
                      <div style={{ width: `${pct}%` }} />
                    </span>
                    <span className="status-detail">{pct}%</span>
                    <button className="btn small" onClick={(e) => (e.preventDefault(), cancel(m.id))}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    {m.partial > 0 && <span className="status-detail">{mb(m.partial)} MB saved</span>}
                    <button className="btn small" onClick={(e) => (e.preventDefault(), void download(m.id))}>
                      {m.partial > 0 ? "Resume" : "Download"}
                    </button>
                    {m.partial > 0 && (
                      <button className="icon-btn" aria-label={`Discard the partial ${m.name} download`} title="Discard the partial download" onClick={(e) => (e.preventDefault(), void remove(m.id))}>
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </>
                )}
              </label>
            );
          })}
        </div>
        <ErrorLine message={error} />
      </div>
      <div className="setting">
        <span className="setting-title">Spoken language</span>
        <div className="form-row" style={{ alignItems: "center" }}>
          <select aria-label="Spoken language" value={speech.language} onChange={(e) => updateSettings({ speech: { ...speech, language: e.target.value } })} style={{ width: 190 }}>
            {SPEECH_LANGS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={speech.translate} onChange={(e) => updateSettings({ speech: { ...speech, translate: e.target.checked } })} /> Translate to English
          </label>
        </div>
        <span className="setting-desc">Picking the language is faster and more accurate than detecting it, especially for dictation of short phrases.</span>
      </div>
    </>
  );
}

function AboutSection() {
  return (
    <>
      <h2>About oort</h2>
      <p style={{ fontSize: 13.5, lineHeight: 1.6, color: "var(--text-2)" }}>
        oort is a desktop PDF reader, annotator and toolbox. Version 0.1.0. It is built with Tauri, React, pdf.js and pdf-lib, and licensed under the MIT licence.
      </p>
      <div className="form-row">
        <button className="btn" onClick={() => void openExternal("https://github.com/Zac06/oort")}>
          <Icon name="external" size={14} /> Source on GitHub
        </button>
        <button className="btn" onClick={() => void openExternal("https://github.com/Zac06/oort/releases")}>
          <Icon name="download" size={14} /> Releases
        </button>
      </div>
      <div className="setting">
        <span className="setting-title">Keyboard shortcuts</span>
        <div className="status-list">
          {(
            [
              ["Ctrl + O", "Open a PDF"],
              ["Ctrl + (Shift +) Tab", "Next / previous tab"],
              ["Ctrl + Shift + T", "Reopen the last closed tab"],
              ["Ctrl + W", "Close the tab"],
              ["Ctrl + S / Ctrl + Shift + S", "Save / Save as"],
              ["Ctrl + F", "Search in the document"],
              ["Ctrl + Z / Ctrl + Y", "Undo / Redo an annotation change"],
              ["Ctrl + + / − / 0", "Zoom in / out / 100%"],
              ["F5", "Presentation mode (arrows or clicking a side change page, Esc exits)"],
              ["Delete", "Remove the selected annotation"],
            ] as const
          ).map(([keys, action]) => (
            <div className="status-row" key={keys}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, width: 210, flex: "none" }}>{keys}</span>
              <span className="status-detail" style={{ color: "var(--text-2)" }}>
                {action}
              </span>
            </div>
          ))}
        </div>
      </div>
      <p className="hint">On macOS, use Command in place of Ctrl.</p>
    </>
  );
}

export function SettingsDialog() {
  const open = useApp((s) => s.ui.settingsOpen);
  const section = useApp((s) => s.ui.settingsSection);
  const setUi = useApp((s) => s.setUi);
  const [active, setActive] = useState(section ?? "appearance");
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [backends, setBackends] = useState<CliBackend[]>([]);

  const refresh = () => {
    void detectTools().then(setTools);
    void detectCliBackends().then(setBackends);
  };

  useEffect(() => {
    if (!open) return;
    if (section) setActive(section);
    refresh();
  }, [open, section]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUi({ settingsOpen: false, settingsSection: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setUi]);

  if (!open) return null;
  const close = () => setUi({ settingsOpen: false, settingsSection: null });

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal settings" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="modal-head" style={{ paddingBottom: 12, borderBottom: "1px solid var(--line)" }}>
          <h2>Settings</h2>
          <button className="icon-btn" aria-label="Close settings" onClick={close}>
            <Icon name="x" size={17} />
          </button>
        </div>
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="Settings sections">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                className={active === s.id ? "active" : ""}
                aria-current={active === s.id ? "page" : undefined}
                onClick={() => {
                  setActive(s.id);
                  setUi({ settingsSection: s.id });
                }}
              >
                <Icon name={s.icon} size={16} /> {s.label}
              </button>
            ))}
          </nav>
          <div className="settings-content">
            {active === "appearance" && <AppearanceSection />}
            {active === "viewing" && <ViewingSection />}
            {active === "updates" && <UpdatesSection />}
            {active === "ai" && <AiSection backends={backends} />}
            {active === "speech" && <SpeechSection />}
            {active === "tools" && <ToolsSection tools={tools} backends={backends} refresh={refresh} />}
            {active === "signatures" && <SignaturesSection />}
            {active === "about" && <AboutSection />}
          </div>
        </div>
      </div>
    </div>
  );
}
