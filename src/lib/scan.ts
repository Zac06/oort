/**
 * Pages within `margin` of the viewport [top, bottom] and the page nearest `mid`.
 * `edge(i)` gives a page's [top, bottom] in scroll coordinates (ascending), or undefined if it has no frame yet.
 * Binary search for the first page, then walk only the visible ones: cost is O(log n + visible), not O(n).
 */
export function scanPages(
  count: number,
  edge: (i: number) => readonly [number, number] | undefined,
  top: number,
  bottom: number,
  mid: number,
  margin: number,
): { first: number; last: number; best: number } | null {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    const e = edge(m);
    if (e && e[1] < top - margin) lo = m + 1;
    else hi = m;
  }
  let first = count;
  let last = -1;
  let best = -1;
  let bestScore = Infinity;
  for (let i = lo; i < count; i++) {
    const e = edge(i);
    if (!e) continue; // a frame that has not registered yet must not end the scan
    if (e[0] > bottom + margin) break;
    first = Math.min(first, i);
    last = i;
    const score = mid >= e[0] && mid <= e[1] ? 0 : Math.min(Math.abs(e[0] - mid), Math.abs(e[1] - mid));
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return last < 0 ? null : { first, last, best };
}
