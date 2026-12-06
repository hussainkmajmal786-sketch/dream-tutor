import type { Pool } from "pg";
import type { Embedder } from "./ai/types";
import { loadTopicVectors, recordUsage, toVector } from "./index/persist";
import { mapTopic } from "./index/topics";

export type SyllabusTopic = { code: string; title: string; description?: string };
export type SyllabusModule = { module: number; title: string; topics: SyllabusTopic[] };
export type Syllabus = { subject_code: string; scheme: string; source_url?: string; modules: SyllabusModule[] };

export class SyllabusError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid syllabus:\n- ${issues.join("\n- ")}`);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Validates a syllabus file and reports every problem at once (so a reviewer fixes them in one pass). */
export function parseSyllabus(input: unknown): Syllabus {
  const issues: string[] = [];
  const o = (input ?? {}) as Record<string, unknown>;
  const subject_code = str(o.subject_code).toUpperCase();
  const scheme = str(o.scheme);
  if (!/^[A-Z]{2,8}\d{3}[A-Z]?$/.test(subject_code)) issues.push(`subject_code "${o.subject_code ?? ""}" is not a KTU course code`);
  if (!scheme) issues.push("scheme is required (e.g. \"2024\")");
  const source_url = str(o.source_url) || undefined;
  if (source_url && !/^https?:\/\//.test(source_url)) issues.push("source_url must be an http(s) URL");

  const rawModules = Array.isArray(o.modules) ? o.modules : [];
  if (rawModules.length === 0) issues.push("modules is empty");

  const seenCodes = new Set<string>();
  const seenModules = new Set<number>();
  const modules: SyllabusModule[] = rawModules.map((m: Record<string, unknown>, mi) => {
    const where = `modules[${mi}]`;
    const moduleNo = Number(m?.module);
    if (!Number.isInteger(moduleNo) || moduleNo < 1) issues.push(`${where}.module must be a positive integer`);
    else if (seenModules.has(moduleNo)) issues.push(`module ${moduleNo} appears twice`);
    seenModules.add(moduleNo);
    const title = str(m?.title);
    if (!title) issues.push(`${where}.title is required`);
    const rawTopics = Array.isArray(m?.topics) ? m.topics : [];
    if (rawTopics.length === 0) issues.push(`module ${moduleNo || mi + 1} has no topics`);
    const topics = rawTopics.map((t: Record<string, unknown>, ti) => {
      const code = str(t?.code);
      const tTitle = str(t?.title);
      const description = str(t?.description) || undefined;
      if (!code) issues.push(`${where}.topics[${ti}].code is required`);
      else if (seenCodes.has(code)) issues.push(`topic code ${code} is used twice`);
      seenCodes.add(code);
      if (!tTitle) issues.push(`${where}.topics[${ti}].title is required`);
      return { code, title: tTitle, description };
    });
    return { module: moduleNo, title, topics };
  });

  if (issues.length) throw new SyllabusError(issues);
  return { subject_code, scheme, source_url, modules };
}

/** What gets embedded for a topic: the words a student's notes would share with it. */
export const topicText = (t: SyllabusTopic) => (t.description ? `${t.title}. ${t.description}` : t.title);

/**
 * Re-points every chunk of a subject (notes and library) at its nearest topic, using the
 * stored chunk embeddings — no AI calls. Run after the topic list changes.
 */
export async function remapSubjectChunks(db: Pool, subjectId: string, minScore: number): Promise<number> {
  const topics = await loadTopicVectors(db, subjectId);
  const { rows } = await db.query<{ id: string; embedding: string }>(
    "select id, embedding::text as embedding from chunks where subject_id = $1 and embedding is not null",
    [subjectId],
  );
  let changed = 0;
  for (const r of rows) {
    const { topicId, score } = mapTopic(JSON.parse(r.embedding), topics, minScore);
    const res = await db.query(
      `update chunks set topic_id = $2, topic_score = $3
       where id = $1 and (topic_id is distinct from $2 or topic_score is distinct from $3::real)`,
      [r.id, topicId, score],
    );
    changed += res.rowCount ?? 0;
  }
  return changed;
}

export type ImportResult = { subjectId: string; topics: number; removed: string[]; remapped: number };

/**
 * Upserts a subject's topics (always `verified = false`: a person signs them off), removes
 * topics no longer in the file, and remaps existing chunks. Safe to run repeatedly.
 */
export async function importSyllabus(
  db: Pool,
  embedder: Embedder,
  syl: Syllabus,
  opts: { minScore: number },
): Promise<ImportResult> {
  const subj = await db.query<{ id: string }>("select id from subjects where code = $1", [syl.subject_code]);
  if (!subj.rowCount) throw new Error(`Subject ${syl.subject_code} is not in the subjects table — add it first`);
  const subjectId = subj.rows[0].id;

  const flat = syl.modules.flatMap((m) => m.topics.map((t) => ({ ...t, module: m.module })));
  const { vectors, usage } = await embedder.embed(flat.map(topicText), "document");

  const c = await db.connect();
  let removed: string[];
  try {
    await c.query("begin");
    for (const [i, t] of flat.entries()) {
      await c.query(
        `insert into topics (subject_id, module, code, title, description, embedding, verified, sort)
         values ($1, $2, $3, $4, $5, $6::extensions.vector, false, $7)
         on conflict (subject_id, code) do update set
           module = excluded.module, title = excluded.title, description = excluded.description,
           embedding = excluded.embedding, verified = false, sort = excluded.sort`,
        [subjectId, t.module, t.code, t.title, t.description ?? null, toVector(vectors[i]), i],
      );
    }
    const del = await c.query<{ code: string }>(
      "delete from topics where subject_id = $1 and not (code = any($2::text[])) returning code",
      [subjectId, flat.map((t) => t.code)],
    );
    removed = del.rows.map((r) => r.code).sort();
    await recordUsage(c, [{ usage, purpose: "syllabus", userId: null, jobId: null }]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }

  const remapped = await remapSubjectChunks(db, subjectId, opts.minScore);
  return { subjectId, topics: flat.length, removed, remapped };
}
