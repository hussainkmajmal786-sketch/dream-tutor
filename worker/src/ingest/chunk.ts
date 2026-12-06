export type PageText = { pageNo: number; text: string };
export type Chunk = { pageNo: number; ord: number; content: string };

const TARGET = 1200;
const MAX = 1600;
const OVERLAP = 200;
const MIN_SIGNAL = 20; // non-space characters, after removing [illegible] markers

function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function hasSignal(s: string): boolean {
  return s.replace(/\[illegible\]/gi, "").replace(/\s+/g, "").length >= MIN_SIGNAL;
}

/** Best place to end a chunk inside `window`: paragraph, then sentence, then word. */
function breakPoint(window: string): number {
  const lo = Math.floor(TARGET * 0.5);
  const pick = (re: RegExp) => {
    let best = -1;
    for (const m of window.matchAll(re)) {
      const end = m.index! + m[0].length;
      if (end >= lo && end <= MAX && (best < 0 || Math.abs(end - TARGET) < Math.abs(best - TARGET))) best = end;
    }
    return best;
  };
  for (const re of [/\n\n/g, /[.!?।](?=\s)/g, /\s/g]) {
    const b = pick(re);
    if (b > 0) return b;
  }
  return Math.min(window.length, TARGET); // one enormous "word": hard cut
}

/**
 * Splits page text into ~1200-char chunks with ~200 chars of overlap.
 * Chunks never span pages, so a lesson can cite "your notes, p. 3".
 */
export function chunkPages(pages: PageText[]): Chunk[] {
  const out: Chunk[] = [];
  for (const page of pages) {
    const text = normalize(page.text);
    let start = 0;
    while (start < text.length) {
      const rest = text.length - start;
      const len = rest <= MAX ? rest : breakPoint(text.slice(start, start + MAX));
      const content = text.slice(start, start + len).trim();
      if (hasSignal(content)) out.push({ pageNo: page.pageNo, ord: out.length, content });
      if (start + len >= text.length) break;
      // step back for overlap, then forward to the next word start
      let next = start + len - OVERLAP;
      const ws = text.slice(next).search(/\s\S/);
      next = ws >= 0 ? next + ws + 1 : start + len;
      start = next > start ? next : start + len;
    }
  }
  return out;
}
