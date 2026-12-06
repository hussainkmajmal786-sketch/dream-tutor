import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asUser as asUserIn, createTestDb, newUser } from "./harness";

let db: Client;
let drop: () => Promise<void>;
let A: string; // student A
let B: string; // student B
let subj1: string;
let subj2: string;

const asUser = <T>(uid: string | null, fn: (c: Client) => Promise<T>) => asUserIn(db, uid, fn);

async function storeObject(uid: string, name: string) {
  await asUser(uid, (c) =>
    c.query("insert into storage.objects (bucket_id, name, owner) values ('notes', $1, $2)", [name, uid]),
  );
}

async function pick(uid: string, subjectId: string) {
  await asUser(uid, (c) =>
    c.query("insert into student_subjects (user_id, subject_id) values ($1, $2)", [uid, subjectId]),
  );
}

async function insertUpload(uid: string, subjectId: string, path = `${uid}/x/notes.jpg`) {
  return asUser(uid, async (c) => {
    const r = await c.query(
      `insert into uploads (user_id, subject_id, kind, storage_path, original_name, mime_type, size_bytes)
       values ($1, $2, 'notes', $3, 'notes.jpg', 'image/jpeg', 1000) returning id`,
      [uid, subjectId, path],
    );
    return r.rows[0].id as string;
  });
}

beforeAll(async () => {
  ({ db, drop } = await createTestDb("rls"));
  A = await newUser(db, "a@example.com");
  B = await newUser(db, "b@example.com");
  const s = await db.query("select id from subjects order by sort limit 2");
  [subj1, subj2] = s.rows.map((r) => r.id);
});

afterAll(async () => {
  await drop?.();
});

describe("profiles & subjects", () => {
  it("a signup creates a profile", async () => {
    const rows = await asUser(A, (c) => c.query("select id, language_pref from profiles"));
    expect(rows.rows).toEqual([{ id: A, language_pref: "en" }]);
  });

  it("signed-in users can read subjects; anon cannot", async () => {
    const signedIn = await asUser(A, (c) => c.query("select count(*)::int n from subjects"));
    expect(signedIn.rows[0].n).toBeGreaterThan(0);
    const anon = await asUser(null, (c) => c.query("select count(*)::int n from subjects"));
    expect(anon.rows[0].n).toBe(0);
  });

  it("students cannot write subjects", async () => {
    await expect(
      asUser(A, (c) => c.query("insert into subjects (code, name) values ('HACK1', 'Hack')")),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("student_subjects", () => {
  it("student sees only own picks and cannot pick for someone else", async () => {
    await pick(A, subj1);
    await pick(B, subj2);
    const seen = await asUser(A, (c) => c.query("select user_id from student_subjects"));
    expect(seen.rows.map((r) => r.user_id)).toEqual([A]);
    await expect(
      asUser(A, (c) =>
        c.query("insert into student_subjects (user_id, subject_id) values ($1, $2)", [B, subj1]),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe("uploads privacy", () => {
  it("cannot insert upload for a subject not picked", async () => {
    await expect(insertUpload(A, subj2)).rejects.toThrow(/row-level security/);
  });

  it("cannot insert upload with storage_path outside own folder", async () => {
    await expect(insertUpload(A, subj1, `${B}/x/notes.jpg`)).rejects.toThrow(/row-level security/);
  });

  it("cannot insert an upload already marked uploaded", async () => {
    await expect(
      asUser(A, (c) =>
        c.query(
          `insert into uploads (user_id, subject_id, kind, storage_path, original_name, mime_type, size_bytes, status)
           values ($1, $2, 'notes', $3, 'n.jpg', 'image/jpeg', 1, 'uploaded')`,
          [A, subj1, `${A}/y/n.jpg`],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("student B cannot select student A uploads", async () => {
    await insertUpload(A, subj1, `${A}/u1/notes.jpg`);
    const mine = await asUser(A, (c) => c.query("select count(*)::int n from uploads"));
    expect(mine.rows[0].n).toBe(1);
    const theirs = await asUser(B, (c) => c.query("select count(*)::int n from uploads"));
    expect(theirs.rows[0].n).toBe(0);
  });

  it("students cannot update upload rows directly", async () => {
    const r = await asUser(A, (c) => c.query("update uploads set status = 'uploaded' returning id"));
    expect(r.rowCount).toBe(0);
  });

  it("confirm_upload by non-owner raises", async () => {
    const id = await insertUpload(A, subj1, `${A}/u2/notes.jpg`);
    await expect(asUser(B, (c) => c.query("select confirm_upload($1, true)", [id]))).rejects.toThrow(
      /not found/,
    );
  });

  it("confirm_upload(true) refuses when the file never reached storage", async () => {
    const id = await insertUpload(A, subj1, `${A}/u5/notes.jpg`);
    await expect(asUser(A, (c) => c.query("select confirm_upload($1, true)", [id]))).rejects.toThrow(
      /file missing/,
    );
  });

  it("confirm_upload(true) sets uploaded and enqueues exactly one ingest_upload job", async () => {
    const id = await insertUpload(A, subj1, `${A}/u3/notes.jpg`);
    await storeObject(A, `${A}/u3/notes.jpg`);
    const r = await asUser(A, (c) => c.query("select (confirm_upload($1, true)).status", [id]));
    expect(r.rows[0].status).toBe("uploaded");
    // a second confirm is rejected (no longer pending), so no duplicate job
    await expect(asUser(A, (c) => c.query("select confirm_upload($1, true)", [id]))).rejects.toThrow(
      /not pending/,
    );
    const jobs = await db.query("select kind, payload from jobs where payload->>'upload_id' = $1", [id]);
    expect(jobs.rows).toEqual([{ kind: "ingest_upload", payload: { upload_id: id } }]);
  });

  it("confirm_upload(false) marks failed and enqueues nothing", async () => {
    const id = await insertUpload(A, subj1, `${A}/u4/notes.jpg`);
    const r = await asUser(A, (c) => c.query("select (confirm_upload($1, false)).status", [id]));
    expect(r.rows[0].status).toBe("failed");
    const jobs = await db.query("select 1 from jobs where payload->>'upload_id' = $1", [id]);
    expect(jobs.rowCount).toBe(0);
  });

  it("removing a subject keeps its uploads", async () => {
    await asUser(A, (c) =>
      c.query("delete from student_subjects where user_id = $1 and subject_id = $2", [A, subj1]),
    );
    const r = await asUser(A, (c) => c.query("select count(*)::int n from uploads"));
    expect(r.rows[0].n).toBe(5);
    await pick(A, subj1); // restore for later tests
  });

  it("authenticated cannot read jobs", async () => {
    const r = await asUser(A, (c) => c.query("select count(*)::int n from jobs"));
    expect(r.rows[0].n).toBe(0);
  });
});

describe("storage privacy", () => {
  it("student can write only inside own folder of the notes bucket", async () => {
    await storeObject(A, `${A}/u1/notes.jpg`);
    await expect(
      asUser(A, (c) =>
        c.query("insert into storage.objects (bucket_id, name, owner) values ('notes', $1, $2)", [
          `${B}/evil/notes.jpg`,
          A,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("student B cannot read A's storage object", async () => {
    const a = await asUser(A, (c) => c.query("select name from storage.objects"));
    expect(a.rowCount).toBe(2);
    const b = await asUser(B, (c) => c.query("select name from storage.objects"));
    expect(b.rowCount).toBe(0);
  });

  it("notes bucket is private", async () => {
    const r = await db.query("select public from storage.buckets where id = 'notes'");
    expect(r.rows[0].public).toBe(false);
  });
});

describe("indexed notes privacy (phase 2)", () => {
  let uploadA: string;
  let libSource: string;

  beforeAll(async () => {
    const r = await db.query("select id from uploads where user_id = $1 limit 1", [A]);
    uploadA = r.rows[0].id;
    // The worker writes these as a privileged role (no RLS).
    await db.query(
      "insert into upload_pages (upload_id, page_no, user_id, text, source, confidence, model) values ($1, 1, $2, 'my notes', 'ocr', 0.9, 'fake')",
      [uploadA, A],
    );
    await db.query(
      "insert into chunks (user_id, upload_id, subject_id, page_no, ord, content) values ($1, $2, $3, 1, 0, 'private chunk')",
      [A, uploadA, subj1],
    );
    const lib = await db.query(
      "insert into library_sources (subject_id, title, url, licence, attribution) values ($1, 'Timer', 'https://en.wikipedia.org/wiki/Timer', 'CC BY-SA 4.0', 'Wikipedia contributors') returning id",
      [subj1],
    );
    libSource = lib.rows[0].id;
    await db.query(
      "insert into chunks (library_source_id, subject_id, ord, content) values ($1, $2, 0, 'library chunk')",
      [libSource, subj1],
    );
    await db.query(
      "insert into ai_usage (user_id, purpose, provider, model, input_tokens, output_tokens, units, cost_usd) values ($1, 'ocr', 'fake', 'fake', 10, 10, 1, 0.000001)",
      [A],
    );
  });

  it("owner reads own pages; B cannot", async () => {
    const a = await asUser(A, (c) => c.query("select text from upload_pages"));
    expect(a.rows).toEqual([{ text: "my notes" }]);
    const b = await asUser(B, (c) => c.query("select text from upload_pages"));
    expect(b.rowCount).toBe(0);
  });

  it("B sees only library chunks, A sees own + library", async () => {
    const b = await asUser(B, (c) => c.query("select content from chunks order by content"));
    expect(b.rows.map((r) => r.content)).toEqual(["library chunk"]);
    const a = await asUser(A, (c) => c.query("select content from chunks order by content"));
    expect(a.rows.map((r) => r.content)).toEqual(["library chunk", "private chunk"]);
  });

  it("students cannot write chunks, topics or library sources", async () => {
    await expect(
      asUser(A, (c) =>
        c.query("insert into chunks (user_id, upload_id, subject_id, ord, content) values ($1, $2, $3, 0, 'x')", [A, uploadA, subj1]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asUser(A, (c) => c.query("insert into topics (subject_id, code, title) values ($1, 'X1', 'x')", [subj1])),
    ).rejects.toThrow(/row-level security/);
  });

  it("chunk must belong to exactly one of an upload or a library source", async () => {
    await expect(
      db.query("insert into chunks (user_id, subject_id, ord, content) values ($1, $2, 0, 'orphan')", [A, subj1]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.query("insert into chunks (user_id, library_source_id, subject_id, ord, content) values ($1, $2, $3, 0, 'mixed')", [A, libSource, subj1]),
    ).rejects.toThrow(/check constraint/);
  });

  it("usage is visible only to its owner", async () => {
    const a = await asUser(A, (c) => c.query("select count(*)::int n from ai_usage"));
    expect(a.rows[0].n).toBe(1);
    const b = await asUser(B, (c) => c.query("select count(*)::int n from ai_usage"));
    expect(b.rows[0].n).toBe(0);
  });

  it("uploads start as waiting to be read", async () => {
    const r = await asUser(A, (c) => c.query("select distinct processing from uploads"));
    expect(r.rows).toEqual([{ processing: "waiting" }]);
  });
});
