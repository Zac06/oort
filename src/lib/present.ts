import { activeTab, useApp } from "../state/store";

export async function enterPresentation(): Promise<void> {
  const store = useApp.getState();
  if (!activeTab(store)) {
    store.toast("Open a PDF first.", "info");
    return;
  }
  store.setUi({ presentation: true });
  try {
    await document.documentElement.requestFullscreen?.();
  } catch {
    // fullscreen can be refused by the webview; the in-app presentation layout still applies
  }
}

export async function exitPresentation(): Promise<void> {
  const store = useApp.getState();
  const tab = activeTab(store);
  store.setUi({ presentation: false });
  if (tab) {
    // Once the scrolling layout is back, bring the page shown during the presentation into view.
    setTimeout(() => {
      const current = activeTab(useApp.getState());
      if (current) useApp.getState().goToPage(current.id, current.currentPage);
    }, 80);
  }
  if (document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      // already left fullscreen
    }
  }
}
