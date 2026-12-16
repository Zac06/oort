import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./tauri";
import type { AiConfig, Conversation } from "./types";

export interface AiRequest {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
}

export interface AttachedDoc {
  name: string;
  text: string;
}

export const DOC_CONTEXT_LIMIT = 60_000;

export function attachmentBlock(docs: AttachedDoc[]): string {
  if (docs.length === 0) return "";
  const parts = docs.map(
    (d) =>
      `<document name="${d.name.replace(/"/g, "'")}">\n${
        d.text.length > DOC_CONTEXT_LIMIT ? `${d.text.slice(0, DOC_CONTEXT_LIMIT)}\n[truncated]` : d.text
      }\n</document>`,
  );
  return `The user attached the following documents for this conversation:\n${parts.join("\n")}`;
}

async function* sseLines(response: Response): AsyncGenerator<string> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      yield buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
    }
  }
  if (buffer.trim()) yield buffer;
}

async function readError(response: Response): Promise<string> {
  let body = "";
  try {
    body = await response.text();
  } catch {
    // ignore
  }
  try {
    const json = JSON.parse(body);
    const message = json?.error?.message ?? json?.message;
    if (message) return `${response.status}: ${message}`;
  } catch {
    // not JSON
  }
  return `${response.status} ${response.statusText}${body ? `: ${body.slice(0, 300)}` : ""}`;
}

const ANTHROPIC_BUDGET: Record<string, number> = { low: 1024, medium: 4096, high: 8192 };

async function askOpenAi(cfg: AiConfig["openai"], req: AiRequest, onDelta: (t: string) => void, signal?: AbortSignal): Promise<string> {
  if (!cfg.apiKey.trim()) throw new Error("Add an API key in Settings → AI.");
  if (!cfg.model.trim()) throw new Error("Set a model name in Settings → AI.");
  const base = cfg.baseUrl.trim().replace(/\/+$/, "") || "https://api.openai.com/v1";
  const body: Record<string, unknown> = {
    model: cfg.model.trim(),
    stream: true,
    messages: [{ role: "system", content: req.system }, ...req.messages],
  };
  if (cfg.reasoning && cfg.reasoning !== "off") body.reasoning_effort = cfg.reasoning;
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey.trim()}` },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(await readError(response));
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    const json = await response.json();
    const text: string = json?.choices?.[0]?.message?.content ?? "";
    if (!text) throw new Error("The model returned an empty answer.");
    onDelta(text);
    return text;
  }
  let full = "";
  for await (const line of sseLines(response)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (payload === "[DONE]") break;
    try {
      const json = JSON.parse(payload);
      if (json.error) throw new Error(json.error.message ?? "The provider returned an error.");
      const delta = json.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        full += delta;
        onDelta(delta);
      }
    } catch (e) {
      if (e instanceof Error && !(e instanceof SyntaxError)) throw e;
    }
  }
  return full;
}

async function askAnthropic(cfg: AiConfig["anthropic"], req: AiRequest, onDelta: (t: string) => void, signal?: AbortSignal): Promise<string> {
  if (!cfg.apiKey.trim()) throw new Error("Add an API key in Settings → AI.");
  if (!cfg.model.trim()) throw new Error("Set a model name in Settings → AI.");
  const messages: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of req.messages) {
    const last = messages[messages.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else messages.push({ ...m });
  }
  if (messages[0]?.role === "assistant") messages.unshift({ role: "user", content: "Continue." });
  const body: Record<string, unknown> = { model: cfg.model.trim(), max_tokens: 8192, system: req.system, messages, stream: true };
  const budget = ANTHROPIC_BUDGET[cfg.reasoning];
  if (budget) {
    body.thinking = { type: "enabled", budget_tokens: budget };
    body.max_tokens = budget + 8192;
  }
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": cfg.apiKey.trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(await readError(response));
  let full = "";
  for await (const line of sseLines(response)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload) continue;
    try {
      const json = JSON.parse(payload);
      if (json.type === "error") throw new Error(json.error?.message ?? "Anthropic returned an error.");
      if (json.type === "content_block_delta" && json.delta?.type === "text_delta") {
        full += json.delta.text;
        onDelta(json.delta.text);
      }
    } catch (e) {
      if (e instanceof Error && !(e instanceof SyntaxError)) throw e;
    }
  }
  return full;
}

async function askCli(cfg: AiConfig, req: AiRequest, onDelta: (t: string) => void): Promise<string> {
  if (cfg.backend === "api") throw new Error("Not a CLI backend");
  if (!isTauri) throw new Error("CLI backends are available in the desktop app.");
  const backend = cfg.cli[cfg.backend];
  const transcript = req.messages.map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`).join("\n\n");
  const prompt = `${req.system}\n\nConversation so far:\n${transcript}\n\nReply with your next assistant message only.`;
  const text: string = await invoke("run_cli", {
    backend: cfg.backend,
    model: backend.model ?? "",
    effort: backend.effort ?? "",
    prompt,
  });
  onDelta(text);
  return text;
}

export async function askAi(cfg: AiConfig, req: AiRequest, onDelta: (t: string) => void, signal?: AbortSignal): Promise<string> {
  if (cfg.backend !== "api") return askCli(cfg, req, onDelta);
  if (cfg.apiProvider === "anthropic") return askAnthropic(cfg.anthropic, req, onDelta, signal);
  return askOpenAi(cfg.openai, req, onDelta, signal);
}

export const SYSTEM_PROMPT =
  "You are the assistant inside oort, a desktop PDF reader. Help the user understand, summarise and work with the documents they attach. Be concise and refer to page numbers when you can. If no document is attached, answer from general knowledge and say so when a question depends on a document.";

export function buildRequest(conversation: Conversation, attachments: AttachedDoc[]): AiRequest {
  const block = attachmentBlock(attachments);
  const messages = conversation.messages
    .filter((m) => !m.error && m.content.trim().length > 0)
    .map((m) => ({ role: m.role, content: m.content }));
  if (block) {
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser) lastUser.content = `${block}\n\n${lastUser.content}`;
  }
  return { system: SYSTEM_PROMPT, messages };
}

export function listCliModels(backend: string): Promise<string[]> {
  if (!isTauri) return Promise.resolve([]);
  return invoke<string[]>("list_cli_models", { backend });
}
