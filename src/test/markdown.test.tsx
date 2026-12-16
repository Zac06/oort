import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { readBookmarks, readCaptions, type PDFDocumentProxy } from "../lib/pdf";
import { Markdown } from "../lib/markdown";

function html(text: string): string {
  return renderToStaticMarkup(<Markdown text={text} />);
}

describe("chat markdown", () => {
  it("renders bold, italic and inline code", () => {
    const out = html("Use **bold**, *italic* and `foo_bar`.");
    expect(out).toContain("<strong>bold</strong>");
    expect(out).toContain("<em>italic</em>");
    expect(out).toContain('<code class="md-code-inline">foo_bar</code>');
  });

  it("keeps snake_case identifiers literal while parsing emphasis", () => {
    const out = html("snake_case and _real_");
    expect(out).toContain("snake_case");
    expect(out).toContain("<em>real</em>");
  });

  it("renders fenced code blocks without interpreting markup inside", () => {
    const out = html("```ts\nconst x = **not bold**;\n```");
    expect(out).toContain('<pre class="md-code-block"><code>const x = **not bold**;</code></pre>');
    expect(out).not.toContain("<strong>");
  });

  it("renders display and inline math as MathJax SVG", () => {
    const out = html("$$\n\\frac{a}{b}\n$$\n\nInline $x^2$.");
    expect(out.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out).toContain("md-math-block");
    expect(out).toContain("md-math-inline");
    expect(out).not.toContain("$$");
  });

  it("renders headings and lists", () => {
    const out = html("## Summary\n\n- first\n- second\n\n1. one\n2. two");
    expect(out).toContain('<h4 class="md-heading">Summary</h4>');
    expect(out).toContain("<ul class=\"md-list\"><li>first</li><li>second</li></ul>");
    expect(out).toContain("<ol class=\"md-list\"><li>one</li><li>two</li></ol>");
  });

  it("keeps raw HTML inert and shows invalid math as code", () => {
    const out = html("<img src=x onerror=alert(1)> **x**");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
    expect(out).toContain("<strong>x</strong>");
    expect(html("$$\\frac{$$")).toContain("md-code-inline");
  });

  it("keeps escaped punctuation and disabled HTML macros literal", () => {
    const out = html("Costs \\$5 and \\$10, not \\*literal\\*.");
    expect(out).toContain("Costs $5 and $10, not *literal*.");
    expect(out).not.toContain("<strong>");
    expect(out).not.toContain("<em>");
    expect(out).not.toContain("<code");
    const link = html("$$\\href{javascript:alert(1)}{click}$$");
    expect(link).not.toContain("<a");
    expect(link).not.toContain("href=");
    expect(link).toContain("md-code-inline");
  });
});

describe("bookmarks", () => {
  const doc = {
    getOutline: async () => [
      { title: "Intro", dest: "intro", items: [] },
      { title: "Methods", dest: [{ num: 2 }], items: [{ title: "Sub", dest: [{ num: 3 }], items: [] }] },
      { title: "Broken", dest: "missing", items: [] },
    ],
    getDestination: async (name: string) => {
      if (name === "intro") return [{ num: 1 }];
      if (name === "missing") throw new Error("bad destination");
      return null;
    },
    getPageIndex: async (ref: { num: number }) => ref.num - 1,
    getPageLabels: async () => ["1", "2", "3"],
  } as unknown as PDFDocumentProxy;

  it("returns nested bookmarks with resolved pages and captions", async () => {
    const bookmarks = await readBookmarks(doc);
    expect(bookmarks).toEqual([
      { title: "Intro", page: 0, children: [] },
      { title: "Methods", page: 1, children: [{ title: "Sub", page: 2, children: [] }] },
      { title: "Broken", page: null, children: [] },
    ]);
    const captions = await readCaptions(doc, bookmarks);
    expect(captions[1]).toBe("Intro");
    expect(captions[2]).toBe("Methods");
    expect(captions[3]).toBe("Sub");
  });

  it("treats a document without an outline as empty", async () => {
    const none = { getOutline: async () => null } as unknown as PDFDocumentProxy;
    expect(await readBookmarks(none)).toEqual([]);
  });
});
