import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FakeEmbedder, FakeOcr } from "../../worker/src/ai/fake";
import { TransientError } from "../../worker/src/ai/types";
import type { WorkerConfig } from "../../worker/src/config";
import { nextIstMidnight } from "../../worker/src/index/quota";
import { handlers } from "../../worker/src/jobs";
import { runOnce, type Deps } from "../../worker/src/runner";
import { MemoryStorage } from "../../worker/src/storage";
import { createTestDb, newUser, type TestDb } from "../db/harness";

const fx = (f: string) => readFileSync(join(__dirname, "..", "fixtures", f));

let t: TestDb;
let pool: Pool;
let user: string;
let subject: string;
let timersTopic: string;
const storage = new MemoryStorage();
const embedder = new FakeEmbedder();

const config: WorkerConfig = {
  workerId: "test",
  concurrency: 2,
  pollMs: 10,
  maxAttempts: 5,
  ocrPagesPerDay: 60,
  topicMinScore: 0.3,
};

function deps(over: Partial<Deps> = {}): Deps {
  return { db: pool, storage, ocr: new FakeOcr(), embedder, config, now: () => new Date(), log: () => {}, ...over };
}

async function makeUpload(file: string, mimeType: string): Promise<string> {
  const id = crypto.randomUUID();
  const path = `${user}/${id}/${file}`;
  storage.put(path, fx(file));
  await pool.query(
    `insert into uploads (id, user_id, subject_id, kind, storage_path, original_name, mime_type, size_bytes, status, uploaded_at)
     values ($1, $2, $3, 'notes', $4, $5, $6, 100, 'uploaded', now())`,
    [id, user, subject, path, file, mimeType],
  );
  await pool.query("insert into jobs (kind, payload) values ('ingest_upload', $1)", [{ upload_id: id }]);
  return id;
}

const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await pool.query(sql, params)).rows[0] as T;
const count = async (sql: string, params: unknown[] = []) => Number((await one<{ n: string }>(sql, params)).n);

beforeAll(async () => {
  t = await createTestDb("ingest");
  pool = new Pool({ connectionString: t.url, max: 4 });
  user = await newUser(t.db, "ingest@example.com");
  subject = (await one<{ id: string }>("select id from subjects where code = 'PBECT404'")).id;
  await pool.query("insert into student_subjects (user_id, subject_id) values ($1, $2)", [user, subject]);
  const texts = ["Timers and counters: timer modes, overflow flag TF0, timer interrupt", "Serial communication: UART baud rate"];
  const { vectors } = await embedder.embed(texts, "document");
  const r = await pool.query(
    `insert into topics (subject_id, module, code, title, embedding) values
       ($1, 2, 'M2.1', 'Timers and counters', $2::extensions.vector),
       ($1, 3, 'M3.1', 'Serial communication', $3::extensions.vector) returning id, code`,
    [subject, `[${vectors[0].join(",")}]`, `[${vectors[1].join(",")}]`],
  );
  timersTopic = r.rows.find((x) => x.code === "M2.1").id;
});

afterAll(async () => {
  await pool?.end();
  await t?.drop();
});

beforeEach(async () => {
  await pool.query("truncate jobs, ai_usage restart identity");
  await pool.query("delete from uploads");
});

describe("ingest_upload", () => {
  it("reads a photo, chunks, embeds, maps to the syllabus topic, records cost", async () => {
    const id = await makeUpload("note.png", "image/png");
    expect(await runOnce(deps(), handlers)).toBe(1);

    const up = await one("select processing, page_count, low_confidence from uploads where id = $1", [id]);
    expect(up).toEqual({ processing: "ready", page_count: 1, low_confidence: false });
    const page = await one("select source, model, confidence from upload_pages where upload_id = $1", [id]);
    expect(page).toEqual({ source: "ocr", model: "fake", confidence: 0.9 });
    const chunk = await one<{ topic_id: string; dims: number; user_id: string }>(
      "select topic_id, extensions.vector_dims(embedding) as dims, user_id from chunks where upload_id = $1",
      [id],
    );
    expect(chunk).toEqual({ topic_id: timersTopic, dims: 768, user_id: user });
    const usage = (await pool.query("select purpose, units from ai_usage where user_id = $1 order by purpose", [user])).rows;
    expect(usage).toEqual([
      { purpose: "embed", units: 1 },
      { purpose: "ocr", units: 1 },
    ]);
    expect(await one("select status from jobs")).toEqual({ status: "done" });
  });

  it("running the same job again replaces rather than duplicates", async () => {
    const id = await makeUpload("note.png", "image/png");
    await runOnce(deps(), handlers);
    await pool.query("insert into jobs (kind, payload) values ('ingest_upload', $1)", [{ upload_id: id }]);
    await runOnce(deps(), handlers);
    expect(await count("select count(*) n from upload_pages where upload_id = $1", [id])).toBe(1);
    expect(await count("select count(*) n from chunks where upload_id = $1", [id])).toBe(1);
  });

  it("a PDF with a text layer costs no OCR", async () => {
    const id = await makeUpload("text.pdf", "application/pdf");
    const ocr = new FakeOcr();
    await runOnce(deps({ ocr }), handlers);
    expect(ocr.calls).toBe(0);
    expect(await one("select processing, page_count from uploads where id = $1", [id])).toEqual({
      processing: "ready",
      page_count: 2,
    });
    expect(await count("select count(*) n from ai_usage where purpose = 'ocr'")).toBe(0);
  });

  it("over the daily OCR limit: keeps what was read and resumes after IST midnight", async () => {
    const id = await makeUpload("scanned.pdf", "application/pdf");
    const now = new Date();
    await runOnce(deps({ config: { ...config, ocrPagesPerDay: 1 }, now: () => now }), handlers);

    expect(await one("select processing, page_count from uploads where id = $1", [id])).toEqual({
      processing: "deferred",
      page_count: 1,
    });
    const next = await one<{ payload: unknown; run_after: Date }>(
      "select payload, run_after from jobs where status = 'queued'",
    );
    expect(next.payload).toEqual({ upload_id: id, from_page: 2 });
    expect(next.run_after.toISOString()).toBe(nextIstMidnight(now).toISOString());

    // Next day: the resumed job finishes the file without re-reading page 1.
    await pool.query("update jobs set run_after = now() where status = 'queued'");
    const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
    const ocr = new FakeOcr();
    await runOnce(deps({ config: { ...config, ocrPagesPerDay: 1 }, now: () => tomorrow, ocr }), handlers);
    expect(ocr.calls).toBe(1);
    expect(await one("select processing, page_count from uploads where id = $1", [id])).toEqual({
      processing: "ready",
      page_count: 2,
    });
  });

  it("flags low-confidence handwriting instead of hiding it", async () => {
    const id = await makeUpload("note.png", "image/png");
    const ocr = new FakeOcr(() => ({ text: "Tim[illegible] mode [illegible] overflow sets TF0 flag in TCON", confidence: 0.4 }));
    await runOnce(deps({ ocr }), handlers);
    expect(await one("select processing, low_confidence from uploads where id = $1", [id])).toEqual({
      processing: "ready",
      low_confidence: true,
    });
  });

  it("a transient AI error retries later with backoff", async () => {
    await makeUpload("note.png", "image/png");
    const ocr = new FakeOcr(() => {
      throw new TransientError("Gemini HTTP 429");
    });
    await runOnce(deps({ ocr }), handlers);
    const job = await one<{ status: string; attempts: number; later: boolean; last_error: string }>(
      "select status, attempts, run_after > now() + interval '30 seconds' as later, last_error from jobs",
    );
    expect(job).toEqual({ status: "queued", attempts: 1, later: true, last_error: "Gemini HTTP 429" });
  });

  it("after the last attempt the student sees a readable failure", async () => {
    const id = await makeUpload("note.png", "image/png");
    await pool.query("update jobs set attempts = 4"); // this run is attempt 5
    const ocr = new FakeOcr(() => {
      throw new TransientError("Gemini HTTP 503: overloaded");
    });
    await runOnce(deps({ ocr }), handlers);
    expect(await one("select status from jobs")).toEqual({ status: "failed" });
    expect(await one("select processing, processing_error from uploads where id = $1", [id])).toEqual({
      processing: "failed",
      processing_error: "We couldn't read this file. Try uploading it again, or as a clearer photo.",
    });
  });

  it("a damaged PDF fails at once with the reason", async () => {
    const id = crypto.randomUUID();
    const path = `${user}/${id}/bad.pdf`;
    storage.put(path, Buffer.from("%PDF-1.4 broken"));
    await pool.query(
      `insert into uploads (id, user_id, subject_id, kind, storage_path, original_name, mime_type, size_bytes, status)
       values ($1, $2, $3, 'notes', $4, 'bad.pdf', 'application/pdf', 10, 'uploaded')`,
      [id, user, subject, path],
    );
    await pool.query("insert into jobs (kind, payload) values ('ingest_upload', $1)", [{ upload_id: id }]);
    await runOnce(deps(), handlers);
    expect(await one("select processing, processing_error from uploads where id = $1", [id])).toEqual({
      processing: "failed",
      processing_error: "This PDF couldn't be opened. It may be damaged — try exporting it again.",
    });
  });

  it("ignores a job whose upload no longer exists, and fails unknown job kinds", async () => {
    await pool.query("insert into jobs (kind, payload) values ('ingest_upload', $1), ('mystery', '{}')", [
      { upload_id: crypto.randomUUID() },
    ]);
    await runOnce(deps(), handlers);
    const rows = (await pool.query("select kind, status from jobs order by id")).rows;
    expect(rows).toEqual([
      { kind: "ingest_upload", status: "done" },
      { kind: "mystery", status: "failed" },
    ]);
  });
});
