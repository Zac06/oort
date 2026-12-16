import { useEffect, useRef } from "react";
import { findOccurrences } from "../lib/pdf";
import { activeTab, useApp } from "../state/store";
import { Icon } from "./Icon";

let searchTimer: ReturnType<typeof setTimeout> | undefined;

export async function runSearch(query: string, keepActive = false) {
  const store = useApp.getState();
  const tab = activeTab(store);
  if (!tab) return;
  if (!query.trim()) {
    store.setSearch({ query, hits: [], active: 0, searching: false });
    return;
  }
  store.setSearch({ query, searching: true });
  const hits: { page: number; x: number; y: number; w: number; h: number }[] = [];
  for (let page = 0; page < tab.pageCount; page++) {
    const text = await useApp.getState().ensurePageText(tab.id, page);
    if (!text) continue;
    for (const occ of findOccurrences(text, query)) hits.push({ page, x: occ.x, y: occ.y, w: occ.w, h: occ.h });
    if (useApp.getState().ui.search.query !== query) return; // a newer query superseded this one
  }
  if (useApp.getState().ui.search.query !== query) return;
  const active = keepActive ? Math.min(useApp.getState().ui.search.active, Math.max(0, hits.length - 1)) : 0;
  useApp.getState().setSearch({ hits, active, searching: false });
  if (hits.length > 0) {
    const hit = hits[active];
    useApp.getState().goToPage(tab.id, hit.page, { y: hit.y, h: hit.h });
  }
}

export function stepSearch(delta: number) {
  const store = useApp.getState();
  const { hits, active } = store.ui.search;
  const tab = activeTab(store);
  if (!tab || hits.length === 0) return;
  const next = (active + delta + hits.length) % hits.length;
  store.setSearch({ active: next });
  const hit = hits[next];
  store.goToPage(tab.id, hit.page, { y: hit.y, h: hit.h });
}

export function SearchBar() {
  const search = useApp((s) => s.ui.search);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const onChange = (value: string) => {
    useApp.getState().setSearch({ query: value });
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void runSearch(value, false), 220);
  };

  const close = () => {
    useApp.getState().setSearch({ open: false });
  };

  return (
    <div className="search-bar" role="search">
      <Icon name="search" size={15} />
      <input
        ref={inputRef}
        type="search"
        aria-label="Search in document"
        placeholder="Search in document"
        value={search.query}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) stepSearch(-1);
            else if (search.hits.length === 0 && search.query) void runSearch(search.query, false);
            else stepSearch(1);
          } else if (e.key === "Escape") {
            close();
          }
        }}
      />
      <span className="search-count">
        {search.searching ? "searching…" : search.hits.length > 0 ? `${search.active + 1} of ${search.hits.length}` : search.query ? "no matches" : ""}
      </span>
      <button className="icon-btn" aria-label="Previous match" disabled={search.hits.length === 0} onClick={() => stepSearch(-1)}>
        <Icon name="chevron-left" size={16} />
      </button>
      <button className="icon-btn" aria-label="Next match" disabled={search.hits.length === 0} onClick={() => stepSearch(1)}>
        <Icon name="chevron-right" size={16} />
      </button>
      <button className="icon-btn" aria-label="Close search" onClick={close}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}
