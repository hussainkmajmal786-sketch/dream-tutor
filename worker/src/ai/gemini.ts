import { PermanentError, TransientError, type Embedder, type EmbedKind, type Ocr, type OcrResult, type Usage } from "./types";

const API = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 90_000;

type Opts = { apiKey: string; model?: string; fetch?: typeof fetch };

const OCR_PROMPT = `You are transcribing a page of an engineering student's notes (KTU B.Tech, Electronics and Communication).
The page may be handwritten, printed, or a question paper, in English or a Malayalam-English mix.

Rules:
- Transcribe faithfully, in reading order. Never add, correct, complete or explain content.
- Use Markdown: headings, lists, tables as written.
- Write mathematics in LaTeX between $...$ (inline) or $$...$$ (display).
- Describe each drawing in one line as [diagram: what it shows, with labels you can read].
- Write [illegible] for any word or part you cannot read with confidence. Do not guess.
- Keep Malayalam words in Malayalam script.

Return JSON: "text" = the transcription; "confidence" = 0..1 for how much of the page you read reliably
(1 = everything clear, 0.5 = about half uncertain, 0 = nothing readable); "language" = "en", "ml", or "mixed".`;

const OCR_SCHEMA = {
  type: "OBJECT",
  properties: {
    text: { type: "STRING" },
    confidence: { type: "NUMBER" },
    language: { type: "STRING" },
  },
  required: ["text", "confidence"],
};

// The model declined to transcribe (e.g. recitation of copyrighted text, safety).
const BLOCKED = new Set(["RECITATION", "SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "OTHER"]);

async function post(f: typeof fetch, url: string, apiKey: string, body: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new TransientError(`Gemini unreachable: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    const msg = `Gemini HTTP ${res.status}: ${detail.slice(0, 300)}`;
    if (res.status === 429 || res.status >= 500) throw new TransientError(msg);
    throw new PermanentError(msg);
  }
  return res.json();
}

type GenerateResponse = {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
};

export class GeminiOcr implements Ocr {
  readonly model: string;
  private readonly apiKey: string;
  private readonly f: typeof fetch;

  constructor({ apiKey, model = "gemini-3.1-flash-lite", fetch: f = fetch }: Opts) {
    this.apiKey = apiKey;
    this.model = model;
    this.f = f;
  }

  async ocrPage(img: { data: Buffer; mimeType: string }): Promise<OcrResult> {
    const json = (await post(this.f, `${API}/${this.model}:generateContent`, this.apiKey, {
      contents: [
        {
          role: "user",
          parts: [{ text: OCR_PROMPT }, { inline_data: { mime_type: img.mimeType, data: img.data.toString("base64") } }],
        },
      ],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: OCR_SCHEMA },
    })) as GenerateResponse;

    const u = json.usageMetadata ?? {};
    const usage = {
      provider: "gemini",
      model: this.model,
      inputTokens: u.promptTokenCount ?? 0,
      outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      units: 1,
    };

    const cand = json.candidates?.[0];
    if (!cand || BLOCKED.has(cand.finishReason ?? "")) return { text: "", confidence: 0, usage };

    const raw = cand.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    let parsed: { text?: unknown; confidence?: unknown };
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new PermanentError("Gemini returned malformed OCR JSON");
    }
    if (typeof parsed.text !== "string") throw new PermanentError("Gemini OCR JSON has no text");
    const c = Number(parsed.confidence);
    return { text: parsed.text, confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0, usage };
  }
}

const BATCH = 100;

export class GeminiEmbedder implements Embedder {
  readonly model: string;
  readonly dims = 768;
  private readonly apiKey: string;
  private readonly f: typeof fetch;

  constructor({ apiKey, model = "gemini-embedding-001", fetch: f = fetch }: Opts) {
    this.apiKey = apiKey;
    this.model = model;
    this.f = f;
  }

  async embed(texts: string[], kind: EmbedKind) {
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const batch = texts.slice(i, i + BATCH);
      const json = (await post(this.f, `${API}/${this.model}:batchEmbedContents`, this.apiKey, {
        requests: batch.map((text) => ({
          model: `models/${this.model}`,
          content: { parts: [{ text }] },
          taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
          outputDimensionality: this.dims,
        })),
      })) as { embeddings?: { values?: number[] }[] };
      const got = json.embeddings ?? [];
      if (got.length !== batch.length) throw new PermanentError(`Expected ${batch.length} embeddings, got ${got.length}`);
      for (const e of got) {
        const v = e.values ?? [];
        if (v.length !== this.dims) throw new PermanentError(`Embedding has ${v.length} dims, expected ${this.dims}`);
        // Truncated (<3072-dim) Gemini embeddings are not unit length: normalise for cosine.
        const n = Math.hypot(...v) || 1;
        vectors.push(v.map((x) => x / n));
      }
    }
    // batchEmbedContents reports no token counts; estimate ~4 characters per token.
    const inputTokens = Math.ceil(texts.reduce((s, t) => s + t.length, 0) / 4);
    return { vectors, usage: { provider: "gemini", model: this.model, inputTokens, outputTokens: 0, units: texts.length } };
  }
}

/** One text-in, JSON-out call (used by offline tools such as the syllabus drafter). */
export async function geminiJson<T>(
  { apiKey, model = "gemini-3.1-flash-lite", fetch: f = fetch }: Opts,
  prompt: string,
  schema: unknown,
): Promise<{ data: T; usage: Usage }> {
  const json = (await post(f, `${API}/${model}:generateContent`, apiKey, {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: schema },
  })) as GenerateResponse;
  const u = json.usageMetadata ?? {};
  const usage = {
    provider: "gemini",
    model,
    inputTokens: u.promptTokenCount ?? 0,
    outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    units: 1,
  };
  const cand = json.candidates?.[0];
  if (!cand || BLOCKED.has(cand.finishReason ?? "")) throw new PermanentError(`Gemini declined (${cand?.finishReason ?? "no candidate"})`);
  const raw = cand.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  try {
    return { data: JSON.parse(raw) as T, usage };
  } catch {
    throw new PermanentError("Gemini returned malformed JSON");
  }
}
