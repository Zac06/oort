import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const tex = new TeX({
  // The html package lets formulas inject links and styles; chat formulas are rendered as live SVG.
  packages: AllPackages.filter((p) => p !== "html"),
  // MathJax normally draws TeX errors in red inside the formula; surface them as exceptions instead.
  formatError: (_jax: unknown, err: Error) => {
    throw err;
  },
});
const output = new SVG({ fontCache: "none" });
const html = mathjax.document("", { InputJax: tex, OutputJax: output });

// One ex is fixed at half the font size; the same rule sizes the on-page box and the PDF raster.
export function latexToSvg(latex: string, sizePt: number): { svg: string; widthPt: number; heightPt: number } {
  const node = html.convert(latex, { display: true, em: sizePt, ex: sizePt / 2, containerWidth: 100000 });
  const markup = adaptor.innerHTML(node);
  // MathJax paints unknown macros red instead of raising a TeX error.
  if (markup.includes('fill="red" stroke="red"')) throw new Error("Unknown command in formula");
  const match = /<svg[\s\S]*<\/svg>/.exec(markup);
  const raw = match ? match[0] : `<svg xmlns="http://www.w3.org/2000/svg" width="4ex" height="6ex" viewBox="0 0 4 6"></svg>`;
  const wMatch = /\swidth="([\d.]+)ex"/.exec(raw);
  const hMatch = /\sheight="([\d.]+)ex"/.exec(raw);
  const widthPt = Math.max(1, (wMatch ? parseFloat(wMatch[1]) : 4) * (sizePt / 2));
  const heightPt = Math.max(1, (hMatch ? parseFloat(hMatch[1]) : 6) * (sizePt / 2));
  // The stored SVG stretches to its annotation box; export rewrites these to pixel sizes for rasterizing.
  const svg = raw
    .replace(/\sstyle="[^"]*"/, "")
    .replace(/\swidth="[^"]*"/, ' width="100%"')
    .replace(/\sheight="[^"]*"/, ' height="100%"');
  return { svg, widthPt, heightPt };
}
