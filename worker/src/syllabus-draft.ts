import { geminiJson } from "./ai/gemini";
import type { Usage } from "./ai/types";
import { parseSyllabus, type Syllabus } from "./syllabus";

const PROMPT = `Below is the text of an official KTU B.Tech course syllabus. Extract its module-wise topic list.

Rules:
- Use only what the syllabus says. Do not add, merge, reorder or explain topics.
- One topic per distinct item listed in a module (split comma/semicolon-separated lists into separate topics).
- "title": the topic as written (short). "description": sub-points the syllabus lists for it, or omit.
- "code": "M<module>.<n>" numbering topics from 1 within each module.
- Ignore course outcomes, assessment patterns, textbooks and references.

Syllabus text:
"""
{TEXT}
"""`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    modules: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          module: { type: "INTEGER" },
          title: { type: "STRING" },
          topics: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { code: { type: "STRING" }, title: { type: "STRING" }, description: { type: "STRING" } },
              required: ["code", "title"],
            },
          },
        },
        required: ["module", "title", "topics"],
      },
    },
  },
  required: ["modules"],
};

/**
 * Drafts a syllabus JSON from the course PDF's text. The draft is for a person to check
 * against the PDF before import — it is never imported automatically.
 */
export async function draftSyllabus(
  input: { text: string; subjectCode: string; scheme: string; sourceUrl?: string },
  gemini: { apiKey: string; model?: string; fetch?: typeof fetch },
): Promise<{ syllabus: Syllabus; usage: Usage }> {
  const text = input.text.trim();
  if (text.length < 200) throw new Error("The PDF has almost no text layer — is it a scan? Draft the JSON by hand.");
  const { data, usage } = await geminiJson<{ modules: unknown }>(gemini, PROMPT.replace("{TEXT}", text.slice(0, 120_000)), SCHEMA);
  const syllabus = parseSyllabus({
    subject_code: input.subjectCode,
    scheme: input.scheme,
    source_url: input.sourceUrl,
    modules: data.modules,
  });
  return { syllabus, usage };
}
