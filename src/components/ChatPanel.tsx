import { useEffect, useMemo, useRef, useState } from "react";
import { askAi, buildRequest, type AttachedDoc } from "../lib/ai";
import { Markdown } from "../lib/markdown";
import { errorMessage, uid } from "../lib/tauri";
import { useApp } from "../state/store";
import { Icon } from "./Icon";

export function isAiConfigured(): boolean {
  const cfg = useApp.getState().settings.ai;
  if (cfg.backend !== "api") return true;
  if (cfg.apiProvider === "anthropic") return !!cfg.anthropic.apiKey.trim() && !!cfg.anthropic.model.trim();
  return !!cfg.openai.apiKey.trim() && !!cfg.openai.model.trim();
}

function providerLabel(): string {
  const cfg = useApp.getState().settings.ai;
  if (cfg.backend !== "api") return cfg.backend;
  if (cfg.apiProvider === "anthropic") return cfg.anthropic.model || "Anthropic";
  return cfg.openai.model || "OpenAI-compatible";
}

async function collectDocs(tabIds: string[]): Promise<AttachedDoc[]> {
  const store = useApp.getState();
  const docs: AttachedDoc[] = [];
  for (const id of tabIds) {
    const tab = store.tabs.find((t) => t.id === id);
    if (!tab) continue;
    const parts: string[] = [];
    for (let page = 0; page < tab.pageCount; page++) {
      const text = await useApp.getState().ensurePageText(id, page);
      if (text?.text.trim()) parts.push(`--- Page ${page + 1} ---\n${text.text.trim()}`);
    }
    docs.push({ name: tab.name, text: parts.join("\n\n") || "(no extractable text on these pages)" });
  }
  return docs;
}

export function ChatPanel() {
  const conversations = useApp((s) => s.conversations);
  const activeConversationId = useApp((s) => s.activeConversationId);
  const tabs = useApp((s) => s.tabs);
  const activeTabId = useApp((s) => s.activeTabId);
  const chatBusy = useApp((s) => s.chatBusy);
  const aiConfig = useApp((s) => s.settings.ai);
  const toggleRightPanel = useApp((s) => s.toggleRightPanel);

  const [input, setInput] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>(() => (activeTabId ? { [activeTabId]: true } : {}));
  const [preparing, setPreparing] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const conversation = useMemo(() => conversations.find((c) => c.id === activeConversationId) ?? null, [conversations, activeConversationId]);
  const messages = conversation?.messages ?? [];
  const configured = isAiConfigured();
  const attachedTabs = tabs.filter((t) => selected[t.id]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.content, activeConversationId]);

  // Drop selections for tabs that were closed.
  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(tabs.map((t) => t.id));
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [id, on] of Object.entries(prev)) {
        if (ids.has(id)) next[id] = on;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [tabs]);

  const stop = () => {
    abortRef.current?.abort();
  };

  const send = async () => {
    const text = input.trim();
    if (!text || chatBusy) return;
    const store = useApp.getState();
    if (!isAiConfigured()) {
      store.toast("Configure an AI provider in Settings first.", "error");
      return;
    }
    const tabIds = tabs.filter((t) => selected[t.id]).map((t) => t.id);
    setInput("");
    setPreparing(true);
    let docs: AttachedDoc[] = [];
    try {
      docs = await collectDocs(tabIds);
    } finally {
      setPreparing(false);
    }
    const fresh = useApp.getState();
    let convId = fresh.activeConversationId;
    if (!convId || !fresh.conversations.some((c) => c.id === convId)) {
      convId = fresh.newConversation();
    }
    const attachments = docs.map((d) => d.name);
    fresh.addMessage(convId, { id: uid(), role: "user", content: text, attachments: attachments.length ? attachments : undefined });
    const withUser = useApp.getState().conversations.find((c) => c.id === convId);
    if (!withUser) return;
    const request = buildRequest(withUser, docs);
    const assistantId = uid();
    useApp.getState().addMessage(convId, { id: assistantId, role: "assistant", content: "" });
    useApp.getState().setChatBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const convIdFinal = convId;
    try {
      const cfg = useApp.getState().settings.ai;
      await askAi(cfg, request, (delta) => {
        const current = useApp.getState().conversations.find((c) => c.id === convIdFinal)?.messages.find((m) => m.id === assistantId);
        useApp.getState().patchMessage(convIdFinal, assistantId, { content: (current?.content ?? "") + delta });
      }, controller.signal);
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      const current = useApp.getState().conversations.find((c) => c.id === convIdFinal)?.messages.find((m) => m.id === assistantId);
      if (aborted) {
        if (!current?.content) {
          useApp.getState().patchMessage(convIdFinal, assistantId, { content: "Stopped.", error: true });
        }
      } else {
        const message = errorMessage(e);
        useApp.getState().patchMessage(convIdFinal, assistantId, {
          content: current?.content ? `${current.content}\n\n[${message}]` : message,
          error: true,
        });
      }
    } finally {
      abortRef.current = null;
      useApp.getState().setChatBusy(false);
      textRef.current?.focus();
    }
  };

  const copy = (content: string) => {
    const store = useApp.getState();
    void navigator.clipboard?.writeText(content).then(
      () => store.toast("Copied to clipboard", "success"),
      () => store.toast("Clipboard is not available", "error"),
    );
  };

  const selectedConversation = conversations.find((c) => c.id === activeConversationId) ?? null;
  return (
    <>
      <div className="panel-head">
        <span className="panel-title">Assistant</span>
        <button
          className="icon-btn"
          aria-label="New chat"
          title="New chat"
          onClick={() => {
            stop();
            useApp.getState().newConversation();
            textRef.current?.focus();
          }}
        >
          <Icon name="plus" size={16} />
        </button>
        <button className="icon-btn" aria-label="Close assistant panel" onClick={() => toggleRightPanel("chat")}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div className="chat-toolbar">
        <select
          aria-label="Conversation"
          style={{ flex: 1 }}
          value={activeConversationId ?? ""}
          onChange={(e) => {
            stop();
            const value = e.target.value;
            if (value === "") useApp.getState().newConversation();
            else useApp.getState().selectConversation(value);
          }}
        >
          {!selectedConversation && <option value="">New chat</option>}
          {conversations.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <button
          className="icon-btn"
          aria-label="Delete conversation"
          title="Delete this conversation"
          disabled={!selectedConversation}
          onClick={() => {
            if (!selectedConversation) return;
            stop();
            useApp.getState().deleteConversation(selectedConversation.id);
          }}
        >
          <Icon name="trash" size={15} />
        </button>
      </div>

      {!configured && messages.length === 0 && (
        <div className="chat-config-note">
          <Icon name="alert" size={15} />
          <span className="grow">Add a provider and API key to start chatting.</span>
          <button className="link-btn" onClick={() => useApp.getState().setUi({ settingsOpen: true, settingsSection: "ai" })}>
            Open settings
          </button>
        </div>
      )}

      <div className="chat-messages" ref={listRef}>
        {messages.length === 0 ? (
          <div className="chat-empty">
            <Icon name="sparkles" size={24} />
            <h3>Ask about your document</h3>
            <p className="hint">
              Tick a document below to send its text with your question. The assistant is running on <strong>{providerLabel()}</strong> via{" "}
              {aiConfig.backend === "api" ? (aiConfig.apiProvider === "anthropic" ? "Anthropic" : "an OpenAI-compatible API") : `the ${aiConfig.backend} CLI`}.
            </p>
            <p className="hint">Answers are kept in the conversation list, so you can come back later.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-msg ${m.role}${m.error ? " error" : ""}`}>
              <span className="msg-role">{m.role === "user" ? "YOU" : "ASSISTANT"}</span>
              {m.attachments && m.attachments.length > 0 && (
                <div className="msg-docs">
                  {m.attachments.map((name) => (
                    <span className="chip" key={name}>
                      <Icon name="file" size={11} /> {name}
                    </span>
                  ))}
                </div>
              )}
              <div className="msg-body">
                {m.content ? (
                  <Markdown text={m.content} />
                ) : chatBusy && m.id === messages[messages.length - 1]?.id ? (
                  "…"
                ) : null}
              </div>
              {m.role === "assistant" && m.content && !m.error && (
                <button className="link-btn" style={{ alignSelf: "flex-start", fontSize: 11.5 }} onClick={() => copy(m.content)}>
                  Copy
                </button>
              )}
            </div>
          ))
        )}
      </div>

      <div className="chat-composer">
        {tabs.length > 0 && (
          <div className="composer-row">
            <span className="hint">Attach:</span>
            {tabs.map((t) => {
              const on = !!selected[t.id];
              return (
                <button
                  key={t.id}
                  className={`doc-toggle${on ? " on" : ""}`}
                  aria-pressed={on}
                  title={on ? `Stop sending ${t.name}` : `Send ${t.name} with the next message`}
                  onClick={() => setSelected((prev) => ({ ...prev, [t.id]: !prev[t.id] }))}
                >
                  <Icon name={on ? "check" : "file"} size={12} />
                  <span>{t.name}</span>
                </button>
              );
            })}
          </div>
        )}
        <textarea
          ref={textRef}
          aria-label="Message"
          placeholder="Ask something about your PDF…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className="composer-row">
          <span className="hint">
            {preparing
              ? "Reading attached documents…"
              : attachedTabs.length > 0
                ? `${attachedTabs.length} document${attachedTabs.length === 1 ? "" : "s"} attached`
                : "No documents attached"}
          </span>
          <span className="spacer" />
          {chatBusy ? (
            <button className="btn small" onClick={stop} disabled={aiConfig.backend !== "api"}>
              <Icon name="stop" size={13} /> Stop
            </button>
          ) : null}
          <button className="btn primary small" disabled={!input.trim() || chatBusy || preparing} onClick={() => void send()}>
            <Icon name="send" size={14} /> Send
          </button>
        </div>
      </div>
    </>
  );
}
