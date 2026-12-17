import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { stopDictation } from "../lib/dictation";
import { useApp } from "../state/store";

/** Floating status while the microphone is in use: loading, listening (with a level meter), finishing. */
export function DictationBar() {
  const phase = useApp((s) => s.ui.dictation);
  const [level, setLevel] = useState(0);
  const active = phase !== "off";

  useEffect(() => {
    if (!active) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void listen<{ kind: string; level?: number }>("dictation", (e) => {
      if (e.payload.kind === "level") setLevel(Math.min(1, (e.payload.level ?? 0) * 8));
    }).then((un) => (gone ? un() : (stop = un)));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") stopDictation();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      gone = true;
      stop?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [active]);

  if (!active) return null;
  const text = phase === "loading" ? "Loading the speech model…" : phase === "stopping" ? "Finishing the last phrase…" : "Listening. Text appears after each pause.";
  return (
    <div className="dictation-bar" role="status" aria-live="polite">
      <span className={`rec-dot${phase === "listening" ? " live" : ""}`} aria-hidden="true" />
      <span className="dictation-text">{text}</span>
      <span className="level-meter" aria-hidden="true">
        <i style={{ transform: `scaleX(${phase === "listening" ? level : 0})` }} />
      </span>
      <button className="btn small primary" disabled={phase !== "listening"} onClick={stopDictation}>
        Stop
      </button>
    </div>
  );
}
