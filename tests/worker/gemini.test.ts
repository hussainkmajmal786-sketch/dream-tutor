import { describe, expect, it } from "vitest";
import { GeminiEmbedder, GeminiOcr } from "../../worker/src/ai/gemini";
import { PermanentError, TransientError } from "../../worker/src/ai/types";

type Call = { url: string; init: RequestInit };
function mockFetch(responses: Array<{ status?: number; body: unknown } | Error>) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const ocrReply = (inner: unknown, extra: Record<string, unknown> = {}) => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify(inner) }] }, finishReason: "STOP", ...extra }],
  usageMetadata: { promptTokenCount: 1300, candidatesTokenCount: 250, thoughtsTokenCount: 50 },
});

const img = { data: Buffer.from("fake-png"), mimeType: "image/png" };

describe("GeminiOcr", () => {
  it("sends the image with a JSON schema at temperature 0, using the API key header", async () => {
    const { fn, calls } = mockFetch([{ body: ocrReply({ text: "V = IR", confidence: 0.92, language: "en" }) }]);
    const ocr = new GeminiOcr({ apiKey: "k", model: "gemini-3.1-flash-lite", fetch: fn });
    const res = await ocr.ocrPage(img);

    expect(calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",
    );
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.generationConfig).toMatchObject({ temperature: 0, responseMimeType: "application/json" });
    expect(body.generationConfig.responseSchema.required).toEqual(["text", "confidence"]);
    expect(body.contents[0].parts[1].inline_data).toEqual({ mime_type: "image/png", data: img.data.toString("base64") });
    expect(body.contents[0].parts[0].text).toMatch(/never add/i);

    expect(res).toEqual({
      text: "V = IR",
      confidence: 0.92,
      usage: { provider: "gemini", model: "gemini-3.1-flash-lite", inputTokens: 1300, outputTokens: 300, units: 1 },
    });
  });

  it("clamps confidence into 0..1", async () => {
    const { fn } = mockFetch([{ body: ocrReply({ text: "x", confidence: 7 }) }]);
    expect((await new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img)).confidence).toBe(1);
  });

  it("a blocked page (e.g. textbook recitation) becomes unreadable, not an error", async () => {
    const { fn } = mockFetch([
      { body: { candidates: [{ finishReason: "RECITATION" }], usageMetadata: { promptTokenCount: 1300 } } },
    ]);
    const res = await new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img);
    expect(res.text).toBe("");
    expect(res.confidence).toBe(0);
    expect(res.usage.inputTokens).toBe(1300);
  });

  it("rate limits and server errors are transient; bad requests are permanent", async () => {
    for (const status of [429, 500, 503]) {
      const { fn } = mockFetch([{ status, body: { error: { message: "busy" } } }]);
      await expect(new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img)).rejects.toBeInstanceOf(TransientError);
    }
    const { fn } = mockFetch([{ status: 400, body: { error: { message: "Unsupported MIME type" } } }]);
    await expect(new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img)).rejects.toThrow(PermanentError);
  });

  it("network failures are transient", async () => {
    const { fn } = mockFetch([new TypeError("fetch failed")]);
    await expect(new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img)).rejects.toBeInstanceOf(TransientError);
  });

  it("malformed model output is permanent", async () => {
    const { fn } = mockFetch([{ body: { candidates: [{ content: { parts: [{ text: "not json" }] }, finishReason: "STOP" }] } }]);
    await expect(new GeminiOcr({ apiKey: "k", fetch: fn }).ocrPage(img)).rejects.toBeInstanceOf(PermanentError);
  });
});

describe("GeminiEmbedder", () => {
  const vec = (n: number) => Array.from({ length: 768 }, (_, i) => (i === n % 768 ? 3 : 0));

  it("batches 150 texts into 2 calls and returns unit vectors in order", async () => {
    const reply = (k: number) => ({ embeddings: Array.from({ length: k }, (_, i) => ({ values: vec(i) })) });
    const { fn, calls } = mockFetch([{ body: reply(100) }, { body: reply(50) }]);
    const e = new GeminiEmbedder({ apiKey: "k", fetch: fn });
    const texts = Array.from({ length: 150 }, (_, i) => `chunk ${i}`);
    const { vectors, usage } = await e.embed(texts, "document");

    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
    );
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.requests).toHaveLength(100);
    expect(body.requests[0]).toMatchObject({
      model: "models/gemini-embedding-001",
      taskType: "RETRIEVAL_DOCUMENT",
      outputDimensionality: 768,
      content: { parts: [{ text: "chunk 0" }] },
    });
    expect(vectors).toHaveLength(150);
    expect(Math.hypot(...vectors[0])).toBeCloseTo(1);
    expect(usage.units).toBe(150);
    expect(usage.inputTokens).toBeGreaterThan(0);
  });

  it("uses the query task type for queries", async () => {
    const { fn, calls } = mockFetch([{ body: { embeddings: [{ values: vec(1) }] } }]);
    await new GeminiEmbedder({ apiKey: "k", fetch: fn }).embed(["what is a timer"], "query");
    expect(JSON.parse(String(calls[0].init.body)).requests[0].taskType).toBe("RETRIEVAL_QUERY");
  });

  it("rejects a response with the wrong number of vectors", async () => {
    const { fn } = mockFetch([{ body: { embeddings: [] } }]);
    await expect(new GeminiEmbedder({ apiKey: "k", fetch: fn }).embed(["a"], "document")).rejects.toBeInstanceOf(
      PermanentError,
    );
  });
});
