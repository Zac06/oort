/** Parses ranges like "1-3, 5, 8-" into a 1-based page list, preserving order and duplicates removed. */
export function parsePageRanges(input: string, pageCount: number): number[] {
  const pages: number[] = [];
  const seen = new Set<number>();
  for (const part of input.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const match = /^(\d+)(?:\s*-\s*(\d*))?$/.exec(token);
    if (!match) throw new Error(`"${token}" is not a page or range`);
    const start = parseInt(match[1], 10);
    const hasDash = token.includes("-");
    const end = hasDash ? (match[2] ? parseInt(match[2], 10) : pageCount) : start;
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
      throw new Error(`Page ${start > pageCount ? start : end} is outside 1–${pageCount}`);
    }
    const step = start <= end ? 1 : -1;
    for (let p = start; step > 0 ? p <= end : p >= end; p += step) {
      if (!seen.has(p)) {
        seen.add(p);
        pages.push(p);
      }
    }
  }
  return pages;
}

/** Groups for splitting: explicit ranges separated by ";" keep their own group, otherwise ranges are independent chunks. */
export function splitGroups(input: string, pageCount: number): number[][] {
  return input
    .split(";")
    .map((chunk) => parsePageRanges(chunk, pageCount))
    .filter((group) => group.length > 0);
}

export function everyNPages(n: number, pageCount: number): number[][] {
  const groups: number[][] = [];
  const size = Math.max(1, Math.floor(n));
  for (let start = 1; start <= pageCount; start += size) {
    const group: number[] = [];
    for (let p = start; p < start + size && p <= pageCount; p++) group.push(p);
    groups.push(group);
  }
  return groups;
}
