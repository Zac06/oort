import type { ReactNode } from "react";
import { CSS_PX_PER_PT } from "./coords";
import { latexToSvg } from "./latex";

interface RenderedMath {
  svg: string;
  width: number;
  height: number;
}

const mathCache = new Map<string, RenderedMath | null>();

function renderLatex(source: string, size: number): RenderedMath | null {
  const key = `${size}\u0000${source}`;
  if (mathCache.has(key)) return mathCache.get(key) ?? null;
  let value: RenderedMath | null = null;
  try {
    const out = latexToSvg(source, size);
    value = {
      svg: out.svg,
      width: Math.max(6, Math.round(out.widthPt * CSS_PX_PER_PT)),
      height: Math.max(6, Math.round(out.heightPt * CSS_PX_PER_PT)),
    };
  } catch {
    value = null;
  }
  if (mathCache.size > 200) mathCache.clear();
  mathCache.set(key, value);
  return value;
}

function mathNode(source: string, display: boolean, key: string): ReactNode {
  const rendered = renderLatex(source, display ? 15 : 12.5);
  if (!rendered) {
    return (
      <code key={key} className="md-code-inline">
        {display ? `$$${source}$$` : `$${source}$`}
      </code>
    );
  }
  return (
    <span
      key={key}
      className={`md-math ${display ? "md-math-display" : "md-math-inline"}`}
      style={{ width: rendered.width, aspectRatio: `${rendered.width} / ${rendered.height}` }}
      role="img"
      aria-label={`Formula: ${source}`}
    >
      <span className="md-math-svg" dangerouslySetInnerHTML={{ __html: rendered.svg }} />
    </span>
  );
}

function parseInline(text: string, prefix = "i"): ReactNode[] {
  const nodes: ReactNode[] = [];
  let textStart = 0;
  let i = 0;
  let seq = 0;
  const nextKey = () => `${prefix}-${seq++}`;
  const flush = (end: number) => {
    if (end > textStart) nodes.push(text.slice(textStart, end));
  };

  while (i < text.length) {
    const ch = text[i];

    if (ch === "\n") {
      flush(i);
      nodes.push(<br key={nextKey()} />);
      i += 1;
      textStart = i;
      continue;
    }

    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush(i);
        nodes.push(
          <code key={nextKey()} className="md-code-inline">
            {text.slice(i + 1, end)}
          </code>,
        );
        i = end + 1;
        textStart = i;
        continue;
      }
    }

    if (ch === "\\" && (text[i + 1] === "(" || text[i + 1] === "[")) {
      const display = text[i + 1] === "[";
      const closer = display ? "\\]" : "\\)";
      const end = text.indexOf(closer, i + 2);
      if (end > i + 2) {
        const formula = text.slice(i + 2, end).trim();
        if (formula) {
          flush(i);
          nodes.push(mathNode(formula, display, nextKey()));
          i = end + closer.length;
          textStart = i;
          continue;
        }
      }
    }

    if (ch === "\\") {
      const next = text[i + 1] ?? "";
      if (/[\\`*_{}\[\]()#+\-.!$]/.test(next)) {
        flush(i);
        nodes.push(next);
        i += 2;
        textStart = i;
        continue;
      }
    }

    if (ch === "$") {
      if (text[i + 1] === "$") {
        const end = text.indexOf("$$", i + 2);
        if (end > i + 2) {
          const formula = text.slice(i + 2, end).trim();
          if (formula) {
            flush(i);
            nodes.push(mathNode(formula, true, nextKey()));
            i = end + 2;
            textStart = i;
            continue;
          }
        }
      }
      const lineEnd = text.indexOf("\n", i + 1);
      const limit = lineEnd < 0 ? text.length : lineEnd;
      const end = text.indexOf("$", i + 1);
      if (end > i + 1 && end < limit) {
        const formula = text.slice(i + 1, end);
        if (formula.trim() && !/^\s/.test(formula) && !/\s$/.test(formula)) {
          flush(i);
          nodes.push(mathNode(formula, false, nextKey()));
          i = end + 1;
          textStart = i;
          continue;
        }
      }
    }

    if (ch === "*" || ch === "_") {
      // Underscores inside identifiers (snake_case) are text, not emphasis.
      if (ch === "_" && i > 0 && /[A-Za-z0-9]/.test(text[i - 1])) {
        i += 1;
        continue;
      }
      const triple = ch + ch + ch;
      if (text.startsWith(triple, i)) {
        const end = findEmphasisClose(text, i + 3, triple, ch);
        if (end > i + 3) {
          flush(i);
          nodes.push(
            <strong key={nextKey()}>
              <em>{parseInline(text.slice(i + 3, end), nextKey())}</em>
            </strong>,
          );
          i = end + 3;
          textStart = i;
          continue;
        }
      }
      const double = text[i + 1] === ch;
      const delim = double ? ch + ch : ch;
      const start = i + delim.length;
      if (start < text.length && !/\s/.test(text[start])) {
        const end = findEmphasisClose(text, start, delim, ch);
        if (end > start) {
          flush(i);
          const inner = parseInline(text.slice(start, end), nextKey());
          nodes.push(double ? <strong key={nextKey()}>{inner}</strong> : <em key={nextKey()}>{inner}</em>);
          i = end + delim.length;
          textStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  flush(text.length);
  return nodes;
}

function findEmphasisClose(text: string, from: number, delim: string, marker: string): number {
  let search = from;
  while (search < text.length) {
    const at = text.indexOf(delim, search);
    if (at < 0) return -1;
    if (delim.length === 1 && (text[at - 1] === marker || text[at + 1] === marker)) {
      search = at + 1;
      continue;
    }
    const before = text[at - 1] ?? "";
    const after = text[at + delim.length] ?? "";
    const spaceBefore = /\s/.test(before);
    const wordAfter = /[A-Za-z0-9]/.test(after);
    const boundaryOk = marker === "_" ? !wordAfter : true;
    if (at > from && !spaceBefore && boundaryOk) return at;
    search = at + delim.length;
  }
  return -1;
}

function isBlockStart(line: string): boolean {
  const trimmed = line.trim();
  return (
    /^(```|~~~)/.test(trimmed) ||
    trimmed.startsWith("$$") ||
    trimmed.startsWith("\\[") ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line)
  );
}

function parseBlocks(source: string): ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let blockSeq = 0;
  const nextKey = () => `block-${blockSeq++}`;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const fenceLen = fence[1].length;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const close = /^\s*(`{3,}|~{3,})\s*$/.exec(lines[i]);
        if (close && close[1][0] === marker && close[1].length >= fenceLen) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push(
        <pre key={nextKey()} className="md-code-block">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const trimmed = line.trim();
    if (trimmed.startsWith("$$")) {
      const after = trimmed.slice(2);
      const sameLineClose = after.indexOf("$$");
      if (sameLineClose >= 0) {
        const formula = after.slice(0, sameLineClose).trim();
        if (formula) {
          blocks.push(
            <div key={nextKey()} className="md-math-block">
              {mathNode(formula, true, "math")}
            </div>,
          );
          i += 1;
          continue;
        }
      } else {
        let j = i + 1;
        let found = -1;
        let beforeClose = "";
        while (j < lines.length) {
          const at = lines[j].indexOf("$$");
          if (at >= 0) {
            beforeClose = lines[j].slice(0, at);
            found = j;
            break;
          }
          j += 1;
        }
        if (found >= 0) {
          const formula = [after, ...lines.slice(i + 1, found), beforeClose].join("\n").trim();
          if (formula) {
            blocks.push(
              <div key={nextKey()} className="md-math-block">
                {mathNode(formula, true, "math")}
              </div>,
            );
            i = found + 1;
            continue;
          }
        }
      }
    }

    if (trimmed.startsWith("\\[")) {
      const after = trimmed.slice(2);
      const sameLineClose = after.indexOf("\\]");
      if (sameLineClose >= 0) {
        const formula = after.slice(0, sameLineClose).trim();
        if (formula) {
          blocks.push(
            <div key={nextKey()} className="md-math-block">
              {mathNode(formula, true, "math")}
            </div>,
          );
          i += 1;
          continue;
        }
      } else {
        let j = i + 1;
        let found = -1;
        let beforeClose = "";
        while (j < lines.length) {
          const at = lines[j].indexOf("\\]");
          if (at >= 0) {
            beforeClose = lines[j].slice(0, at);
            found = j;
            break;
          }
          j += 1;
        }
        if (found >= 0) {
          const formula = [after, ...lines.slice(i + 1, found), beforeClose].join("\n").trim();
          if (formula) {
            blocks.push(
              <div key={nextKey()} className="md-math-block">
                {mathNode(formula, true, "math")}
              </div>,
            );
            i = found + 1;
            continue;
          }
        }
      }
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(
        <h4 key={nextKey()} className="md-heading">
          {parseInline(heading[2], nextKey())}
        </h4>,
      );
      i += 1;
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && (ordered ? /^\s*\d+[.)]\s+/.test(lines[i]) : /^\s*[-*+]\s+/.test(lines[i]))) {
        items.push(lines[i].replace(ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/, ""));
        i += 1;
      }
      const children = items.map((item, index) => <li key={index}>{parseInline(item, `${nextKey()}-${index}`)}</li>);
      blocks.push(ordered ? (
        <ol key={nextKey()} className="md-list">
          {children}
        </ol>
      ) : (
        <ul key={nextKey()} className="md-list">
          {children}
        </ul>
      ));
      continue;
    }

    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      if (!lines[i].trim() || isBlockStart(lines[i])) break;
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(<p key={nextKey()}>{parseInline(paraLines.join("\n"), nextKey())}</p>);
  }

  return blocks;
}

export function Markdown({ text }: { text: string }) {
  return <div className="md">{parseBlocks(text)}</div>;
}
