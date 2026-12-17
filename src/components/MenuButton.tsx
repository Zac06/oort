import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";

export type MenuItem =
  | "separator"
  | { label: string; icon?: string; checked?: boolean; disabled?: boolean; onClick: () => void };

/** A button that opens a small menu under it. Closes on outside click, Escape, resize and after a choice. */
export function MenuButton({
  className,
  title,
  label,
  disabled,
  items,
  children,
}: {
  className: string;
  title: string;
  label?: string;
  disabled?: boolean;
  items: MenuItem[];
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  const toggle = () => {
    if (pos) return setPos(null);
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) setPos({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 220)) });
  };

  return (
    <div className="menu-wrap" ref={wrapRef}>
      <button className={className} title={title} aria-label={label ?? title} aria-haspopup="menu" aria-expanded={!!pos} disabled={disabled} onClick={toggle}>
        {children}
      </button>
      {pos && (
        <div className="menu" role="menu" aria-label={label ?? title} style={{ top: pos.top, left: pos.left }}>
          {items.map((item, i) =>
            item === "separator" ? (
              <div key={i} className="menu-sep" role="separator" />
            ) : (
              <button
                key={i}
                role="menuitemradio"
                aria-checked={item.checked}
                disabled={item.disabled}
                onClick={() => {
                  setPos(null);
                  item.onClick();
                }}
              >
                {item.icon ? <Icon name={item.icon} size={15} /> : <span className="menu-check">{item.checked && <Icon name="check" size={14} />}</span>}
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
