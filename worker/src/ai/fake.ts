import type { Embedder, EmbedKind, Ocr, OcrResult, Usage } from "./types";

const DIMS = 768;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((t) => (t.length > 3 ? t.replace(/s$/, "") : t));
}

/** Deterministic bag-of-words embedder for tests and offline dev. Not semantic beyond shared words. */
export class FakeEmbedder implements Embedder {
  readonly model = "fake";
  readonly dims = DIMS;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- same signature as the real embedder
  async embed(texts: string[], _kind: EmbedKind) {
    const vectors = texts.map((t) => {
      const v = new Array<number>(DIMS).fill(0);
      for (const tok of tokens(t)) v[hash(tok) % DIMS] += 1;
      const n = Math.hypot(...v);
      if (n === 0) v[0] = 1;
      return n === 0 ? v : v.map((x) => x / n);
    });
    const usage: Usage = { provider: "fake", model: "fake", inputTokens: texts.join(" ").length, outputTokens: 0, units: texts.length };
    return { vectors, usage };
  }
}

/** Returns a fixed transcription (or one computed from the image bytes) — for tests and offline dev. */
export class FakeOcr implements Ocr {
  readonly model = "fake";
  calls = 0;
  constructor(private readonly reply: (img: { data: Buffer; mimeType: string }) => { text: string; confidence: number } = () => ({
    text: "Timers and counters. Timer mode 1 is a 16-bit timer; overflow sets TF0 and can raise an interrupt.",
    confidence: 0.9,
  })) {}
  async ocrPage(img: { data: Buffer; mimeType: string }): Promise<OcrResult> {
    this.calls++;
    const r = this.reply(img);
    return { ...r, usage: { provider: "fake", model: "fake", inputTokens: 1000, outputTokens: 200, units: 1 } };
  }
}
