import type { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asUser, createTestDb, newUser } from "./harness";

let db: Client;
let url: string;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, url, drop } = await createTestDb("jobs"));
});
afterAll(async () => drop?.());
beforeEach(async () => {
  await db.query("truncate jobs restart identity");
});

async function enqueue(n: number, runAfter = "now()") {
  await db.query(
    `insert into jobs (kind, payload, run_after) select 'ingest_upload', '{}'::jsonb, ${runAfter} from generate_series(1, $1)`,
    [n],
  );
}

describe("claim_jobs", () => {
  it("two workers claiming concurrently get disjoint jobs", async () => {
    await enqueue(10);
    const { Client: PgClient } = await import("pg");
    const w1 = new PgClient({ connectionString: url });
    const w2 = new PgClient({ connectionString: url });
    await Promise.all([w1.connect(), w2.connect()]);
    const [a, b] = await Promise.all([
      w1.query("select id from claim_jobs('w1', 6)"),
      w2.query("select id from claim_jobs('w2', 6)"),
    ]);
    await Promise.all([w1.end(), w2.end()]);
    const ids1 = a.rows.map((r) => r.id);
    const ids2 = b.rows.map((r) => r.id);
    expect(ids1.filter((id) => ids2.includes(id))).toEqual([]);
    expect(ids1.length + ids2.length).toBe(10);
    const running = await db.query("select count(*)::int n from jobs where status = 'running' and attempts = 1");
    expect(running.rows[0].n).toBe(10);
  });

  it("does not claim jobs scheduled for later", async () => {
    await enqueue(2, "now() + interval '1 hour'");
    const r = await db.query("select * from claim_jobs('w', 5)");
    expect(r.rowCount).toBe(0);
  });

  it("reclaims a running job whose worker died (locked > 15 min ago)", async () => {
    await enqueue(1);
    await db.query("select claim_jobs('dead', 1)");
    await db.query("update jobs set locked_at = now() - interval '16 minutes'");
    const r = await db.query("select id, attempts, locked_by from claim_jobs('alive', 1)");
    expect(r.rows).toEqual([{ id: expect.anything(), attempts: 2, locked_by: "alive" }]);
  });

  it("does not steal a job that is still being worked on", async () => {
    await enqueue(1);
    await db.query("select claim_jobs('busy', 1)");
    const r = await db.query("select * from claim_jobs('other', 1)");
    expect(r.rowCount).toBe(0);
  });

  it("students cannot claim jobs", async () => {
    const uid = await newUser(db, `jobs-${Date.now()}@example.com`);
    await expect(asUser(db, uid, (c) => c.query("select * from claim_jobs('x', 1)"))).rejects.toThrow(
      /permission denied/,
    );
  });
});
