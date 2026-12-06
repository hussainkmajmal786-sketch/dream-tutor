import { PermanentError } from "../ai/types";
import { chunkPages } from "../ingest/chunk";
import { extractPages } from "../ingest/extract";
import { loadTopicVectors, recordUsage, toVector } from "../index/persist";
import { istDayWindow, nextIstMidnight } from "../index/quota";
import { mapTopic } from "../index/topics";
import type { Deps, Handler, Job } from "../runner";

const LOW_CONFIDENCE = 0.6;
const GENERIC_FAILURE = "We couldn't read this file. Try uploading it again, or as a clearer photo.";

type Payload = { upload_id: string; from_page?: number };
type UploadRow = { id: string; user_id: string; subject_id: string; storage_path: string; mime_type: string; status: string };

async function ocrPagesUsedToday(deps: Deps, userId: string): Promise<number> {
  const { start, end } = istDayWindow(deps.now());
  const { rows } = await deps.db.query<{ n: string }>(
    "select coalesce(sum(units), 0) n from ai_usage where user_id = $1 and purpose = 'ocr' and created_at >= $2 and created_at < $3",
    [userId, start, end],
  );
  return Number(rows[0].n);
}

async function run(deps: Deps, job: Job): Promise<void> {
  const { upload_id, from_page: fromPage = 1 } = job.payload as Payload;
  const { rows } = await deps.db.query<UploadRow>(
    "select id, user_id, subject_id, storage_path, mime_type, status from uploads where id = $1",
    [upload_id],
  );
  const up = rows[0];
  if (!up || up.status !== "uploaded") return; // deleted or never finished: nothing to read

  await deps.db.query("update uploads set processing = 'reading', processing_error = null where id = $1", [up.id]);

  // 1. Read (network-heavy, outside any transaction)
  const remaining = Math.max(0, deps.config.ocrPagesPerDay - (await ocrPagesUsedToday(deps, up.user_id)));
  const file = { data: await deps.storage.download(up.storage_path), mimeType: up.mime_type };
  const ex = await extractPages(file, deps.ocr, { maxOcrPages: remaining, fromPage });

  // 2. Index
  const chunks = chunkPages(ex.pages.map((p) => ({ pageNo: p.pageNo, text: p.text })));
  const emb = chunks.length ? await deps.embedder.embed(chunks.map((c) => c.content), "document") : null;
  const topics = await loadTopicVectors(deps.db, up.subject_id);
  const mapped = chunks.map((_, i) => mapTopic(emb!.vectors[i], topics, deps.config.topicMinScore));

  // 3. Save atomically; replace anything from an earlier run of the same pages
  const c = await deps.db.connect();
  try {
    await c.query("begin");
    await c.query("delete from upload_pages where upload_id = $1 and page_no >= $2", [up.id, fromPage]);
    await c.query("delete from chunks where upload_id = $1 and page_no >= $2", [up.id, fromPage]);
    for (const p of ex.pages) {
      await c.query(
        `insert into upload_pages (upload_id, page_no, user_id, text, source, confidence, model)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [up.id, p.pageNo, up.user_id, p.text, p.source, p.confidence, p.model],
      );
    }
    for (const [i, ch] of chunks.entries()) {
      await c.query(
        `insert into chunks (user_id, upload_id, subject_id, page_no, ord, content, embedding, topic_id, topic_score)
         values ($1, $2, $3, $4, $5, $6, $7::extensions.vector, $8, $9)`,
        [up.user_id, up.id, up.subject_id, ch.pageNo, ch.ord, ch.content, toVector(emb!.vectors[i]), mapped[i].topicId, mapped[i].score],
      );
    }
    await recordUsage(c, [
      ...ex.usages.map((usage) => ({ usage, purpose: "ocr" as const, userId: up.user_id, jobId: job.id })),
      ...(emb ? [{ usage: emb.usage, purpose: "embed" as const, userId: up.user_id, jobId: job.id }] : []),
    ]);

    const deferred = ex.deferredFrom !== undefined;
    if (deferred) {
      await c.query("insert into jobs (kind, payload, run_after) values ('ingest_upload', $1, $2)", [
        { upload_id: up.id, from_page: ex.deferredFrom },
        nextIstMidnight(deps.now()),
      ]);
    }
    await c.query(
      `update uploads set
         processing = $2,
         page_count = (select count(*) from upload_pages where upload_id = $1),
         low_confidence = exists (select 1 from upload_pages where upload_id = $1 and confidence < $3)
       where id = $1`,
      [up.id, deferred ? "deferred" : "ready", LOW_CONFIDENCE],
    );
    await c.query("commit");
    deps.log("info", "upload indexed", {
      upload: up.id,
      pages: ex.pages.length,
      chunks: chunks.length,
      mapped: mapped.filter((m) => m.topicId).length,
      deferredFrom: ex.deferredFrom,
    });
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

async function onGiveUp(deps: Deps, job: Job, err: unknown): Promise<void> {
  // Our own PermanentErrors are written for students; vendor/system errors are not.
  const msg = err instanceof PermanentError && !/^Gemini|^Expected|^Embedding/.test(err.message) ? err.message : GENERIC_FAILURE;
  await deps.db.query("update uploads set processing = 'failed', processing_error = $2 where id = $1", [
    (job.payload as Payload).upload_id,
    msg,
  ]);
}

export const ingestUpload: Handler = { run, onGiveUp };
