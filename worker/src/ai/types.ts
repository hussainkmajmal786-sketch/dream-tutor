export type Usage = { provider: string; model: string; inputTokens: number; outputTokens: number; units: number };

export type OcrResult = { text: string; confidence: number; usage: Usage };

/** Reads one page image (photo or rendered PDF page) into text. */
export interface Ocr {
  readonly model: string;
  ocrPage(img: { data: Buffer; mimeType: string }): Promise<OcrResult>;
}

export type EmbedKind = "document" | "query";

export interface Embedder {
  readonly model: string;
  readonly dims: number;
  embed(texts: string[], kind: EmbedKind): Promise<{ vectors: number[][]; usage: Usage }>;
}

/** Network blips, rate limits, 5xx: retry later. */
export class TransientError extends Error {
  readonly transient = true;
}
/** Bad input or a response we can't use: retrying won't help. */
export class PermanentError extends Error {
  readonly transient = false;
}
