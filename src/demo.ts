import { DEMO_ANCHORS } from "./demoAnchors";
import { fitTextBox } from "./lib/annotations";
import { latexToSvg } from "./lib/latex";
import type { Annotation, CommentAnn, HighlightAnn, InkAnn, LatexAnn, TextAnn } from "./lib/types";
import { useApp } from "./state/store";

function demoAnnotations(pageW: number, pageH: number): Annotation[] {
  const A = DEMO_ANCHORS;
  const list: Annotation[] = [];

  A.highlightRects.forEach((r, i) => {
    const h: HighlightAnn = { id: `demo-highlight-${i}`, type: "highlight", page: 0, x: r.x, y: r.y, w: r.w, h: r.h, color: i === 0 ? "#FFE066" : "#B8F27C" };
    list.push(h);
  });

  const note: TextAnn = fitTextBox(
    {
      id: "demo-note",
      type: "text",
      page: 0,
      x: A.textNote.x,
      y: A.textNote.y,
      w: A.textNote.w,
      h: 0.04,
      text: A.textNote.text,
      font: "helvetica",
      size: 13,
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      color: "#2F5BE0",
    },
    pageW,
    pageH,
  );
  list.push(note);

  const xs = A.swoosh.map((p) => p.x);
  const ys = A.swoosh.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const ink: InkAnn = {
    id: "demo-ink",
    type: "ink",
    page: 0,
    x: x0,
    y: y0,
    w: Math.max(0.001, Math.max(...xs) - x0),
    h: Math.max(0.001, Math.max(...ys) - y0),
    points: A.swoosh.map((p) => ({ x: p.x, y: p.y })),
    color: "#2F5BE0",
    width: 2.2,
  };
  list.push(ink);

  const out = latexToSvg("T = 75.3 + 0.4\\,\\mathrm{yr}", 16);
  const w = A.formula.w;
  const h = w * (out.heightPt / out.widthPt) * (pageW / pageH);
  const formula: LatexAnn = {
    id: "demo-formula",
    type: "latex",
    page: 0,
    x: A.formula.x,
    y: A.formula.y,
    w,
    h,
    latex: "T = 75.3 + 0.4\\,\\mathrm{yr}",
    svg: out.svg,
    size: 16,
  };
  list.push(formula);

  const pinW = 22.5 / pageW;
  const pinH = 22.5 / pageH;
  const comment: CommentAnn = {
    id: "demo-comment",
    type: "comment",
    page: 0,
    x: A.comment.x,
    y: A.comment.y,
    w: pinW,
    h: pinH,
    text: "Ask R. for the revised visibility table before Monday's call.",
    color: "#2F5BE0",
  };
  list.push(comment);

  return list;
}

/** Loads ?demo=sample.pdf for the landing page screenshots and the web preview. */
export async function loadDemoIfRequested(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const demo = params.get("demo");
  if (!demo || useApp.getState().tabs.length > 0) return;
  try {
    const url = demo.startsWith("/") || demo.startsWith("http") ? demo : `/${demo}`;
    const response = await fetch(url);
    if (!response.ok) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const name = demo.split("/").pop() || "sample.pdf";
    const result = await useApp.getState().openDocument({ name, path: null, bytes });
    if (!("tabId" in result)) return;
    const id = result.tabId;
    const store = useApp.getState();
    const tab = store.tabs.find((t) => t.id === id);
    if (!tab) return;
    const size = tab.pageSizes[0];
    if (params.get("annotated") === "1" && size) {
      store.patchTab(id, { annotations: demoAnnotations(size.w, size.h), dirty: false, past: [], future: [] });
    }
    const zoom = parseFloat(params.get("zoom") ?? "");
    if (Number.isFinite(zoom) && zoom > 0.2) store.patchTab(id, { zoomMode: "manual", manualZoom: zoom });
    const panel = params.get("panel");
    if (panel === "chat" || panel === "tools") store.setUi({ rightPanel: panel });
    if (params.get("demoChat") === "1") {
      const chatId = "demo-chat";
      useApp.setState({
        conversations: [
          {
            id: chatId,
            title: "What changed for the 2061 apparition?",
            createdAt: Date.now(),
            messages: [
              {
                id: "demo-m1",
                role: "user",
                content: "Summarise what the abstract says about the 2061 apparition, and check it against the rest of page 1.",
                attachments: [name],
              },
              {
                id: "demo-m2",
                role: "assistant",
                content:
                  "The abstract puts the 2061 perihelion window within nine hours, from archival astrometry plus a revised outgassing model, and calls the plan for the next apparition tighter as a result.\n\nSection 2 agrees on the date and adds the geometry: perihelion falls in late July 2061, the comet sits low in the evening sky in Gemini, and by September it has moved into the morning sky near magnitude zero. So the nine-hour figure is the timing result; the observing detail lives in Section 2 rather than the abstract.",
              },
            ],
          },
        ],
        activeConversationId: chatId,
      });
    }
  } catch (e) {
    console.error("Demo PDF failed to load", e);
  }
}
