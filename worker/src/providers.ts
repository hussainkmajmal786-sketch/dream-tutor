import { FakeEmbedder, FakeOcr } from "./ai/fake";
import { GeminiEmbedder, GeminiOcr } from "./ai/gemini";
import type { Embedder, Ocr } from "./ai/types";

export function makeProviders(env = process.env): { ocr: Ocr; embedder: Embedder } {
  const provider = env.AI_PROVIDER ?? "gemini";
  if (provider === "fake") {
    // Never let fake transcriptions reach real students.
    if (env.NODE_ENV === "production") throw new Error("AI_PROVIDER=fake is not allowed in production");
    return { ocr: new FakeOcr(), embedder: new FakeEmbedder() };
  }
  if (provider !== "gemini") throw new Error(`Unknown AI_PROVIDER: ${provider}`);
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is required (or AI_PROVIDER=fake for local dev)");
  return {
    ocr: new GeminiOcr({ apiKey, model: env.GEMINI_OCR_MODEL }),
    embedder: new GeminiEmbedder({ apiKey, model: env.GEMINI_EMBED_MODEL }),
  };
}
