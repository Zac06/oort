import { useApp } from "../state/store";
import { Icon, OortMark } from "./Icon";

export function TabBar() {
  const tabs = useApp((s) => s.tabs);
  const activeTabId = useApp((s) => s.activeTabId);

  const openMore = async () => {
    const { openWithDialog } = await import("../state/store");
    void openWithDialog(false);
  };

  return (
    <div className="tabstrip" role="tablist" aria-label="Open documents">
      <div className="tabstrip-brand" title="oort">
        <OortMark size={20} />
        oort
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === activeTabId}
          tabIndex={0}
          className={`doc-tab${tab.id === activeTabId ? " active" : ""}`}
          title={tab.path ?? tab.name}
          onClick={() => useApp.getState().setActiveTab(tab.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              useApp.getState().setActiveTab(tab.id);
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) useApp.getState().closeTab(tab.id);
          }}
        >
          {tab.dirty && <span className="tab-dot" title="Unsaved changes" />}
          <span className="tab-name">{tab.name}</span>
          <button
            className="tab-close"
            aria-label={`Close ${tab.name}`}
            onClick={(e) => {
              e.stopPropagation();
              useApp.getState().closeTab(tab.id);
            }}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
      <button className="doc-tab add" aria-label="Open a PDF" title="Open a PDF (Ctrl+O)" onClick={() => void openMore()}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}
