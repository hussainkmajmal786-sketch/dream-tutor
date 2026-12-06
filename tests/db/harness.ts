import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

// Throwaway database with the Supabase stub + every real migration + seed.
// Connection: TEST_DATABASE_URL (a superuser), default postgres:postgres@localhost.
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
const root = join(__dirname, "..", "..");

export type TestDb = { db: Client; url: string; drop: () => Promise<void> };

export async function createTestDb(label: string): Promise<TestDb> {
  const name = `dt_${label}_${process.pid}_${Date.now() % 100000}`;
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  const url = u.toString();
  const db = new Client({ connectionString: url });
  await db.connect();
  await db.query(readFileSync(join(__dirname, "auth-stub.sql"), "utf8"));
  const migDir = join(root, "supabase", "migrations");
  for (const f of readdirSync(migDir).sort()) await db.query(readFileSync(join(migDir, f), "utf8"));
  await db.query(readFileSync(join(root, "supabase", "seed.sql"), "utf8"));

  return {
    db,
    url,
    drop: async () => {
      await db.end();
      const a = new Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

/** Runs fn as a signed-in student (or anon when uid is null) inside a transaction. */
export async function asUser<T>(db: Client, uid: string | null, fn: (c: Client) => Promise<T>): Promise<T> {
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

export async function newUser(db: Client, email: string): Promise<string> {
  const r = await db.query("insert into auth.users (email) values ($1) returning id", [email]);
  return r.rows[0].id;
}
