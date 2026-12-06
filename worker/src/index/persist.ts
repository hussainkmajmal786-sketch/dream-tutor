import type { PoolClient } from "pg";
import { costUsd } from "../ai/cost";
import type { Usage } from "../ai/types";

/** pgvector text literal. */
export const toVector = (v: number[]) => `[${v.join(",")}]`;

export async function recordUsage(
  c: PoolClient,
  rows: { usage: Usage; purpose: "ocr" | "embed" | "syllabus"; userId: string | null; jobId: number | null }[],
) {
  for (const { usage: u, purpose, userId, jobId } of rows) {
    await c.query(
      `insert into ai_usage (user_id, job_id, purpose, provider, model, input_tokens, output_tokens, units, cost_usd)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [userId, jobId, purpose, u.provider, u.model, u.inputTokens, u.outputTokens, u.units, costUsd(u.model, u.inputTokens, u.outputTokens)],
    );
  }
}

export async function loadTopicVectors(c: { query: PoolClient["query"] }, subjectId: string) {
  const { rows } = await c.query<{ id: string; embedding: string }>(
    "select id, embedding::text as embedding from topics where subject_id = $1 and embedding is not null",
    [subjectId],
  );
  return rows.map((r) => ({ id: r.id, embedding: JSON.parse(r.embedding) as number[] }));
}
