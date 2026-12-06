import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Runs the real migration + seed against a throwaway local Postgres database.
// Connection: TEST_DATABASE_URL (a superuser), default postgres:postgres@localhost.
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const DB = `dream_tutor_test_${process.pid}`;
const root = join(__dirname, "..", "..");

let db: Client;
let A: string; // student A
let B: string; // student B
let subj1: string;
let subj2: string;

async function asUser<T>(uid: string | null, fn: (c: Client) => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    await db.query(`set local role ${uid ? "authenticated" : "anon"}`);
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    const out = await fn(db);
    await db.query("commit");
    return out;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

async function newUser(email: string): Promise<string> {
  const r = await db.query("insert into auth.users (email) values ($1) returning id", [email]);
  return r.rows[0].id;
}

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
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${DB}`);
  await admin.query(`create database ${DB}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${DB}`;
  db = new Client({ connectionString: url.toString() });
  await db.connect();
  await db.query(readFileSync(join(__dirname, "auth-stub.sql"), "utf8"));
  const migDir = join(root, "supabase", "migrations");
  for (const f of readdirSync(migDir).sort()) await db.query(readFileSync(join(migDir, f), "utf8"));
  await db.query(readFileSync(join(root, "supabase", "seed.sql"), "utf8"));

  A = await newUser("a@example.com");
  B = await newUser("b@example.com");
  const s = await db.query("select id from subjects order by sort limit 2");
  [subj1, subj2] = s.rows.map((r) => r.id);
});

afterAll(async () => {
  await db?.end();
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${DB}`);
  await admin.end();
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
