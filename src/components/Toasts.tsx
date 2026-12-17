import { useApp } from "../state/store";
import { Icon } from "./Icon";

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
          <span className="toast-icon">
            <Icon name={t.kind === "error" ? "alert" : t.kind === "success" ? "check" : "sparkles"} size={16} />
          </span>
          <span className="toast-text">{t.message}</span>
          {t.action && (
            <button
              className="btn small toast-action"
              onClick={() => {
                t.action?.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-btn" aria-label="Dismiss notification" onClick={() => dismiss(t.id)} style={{ width: 22, height: 22 }}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
