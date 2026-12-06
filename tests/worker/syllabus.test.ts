import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeEmbedder } from "../../worker/src/ai/fake";
import { toVector } from "../../worker/src/index/persist";
import { importSyllabus, parseSyllabus, SyllabusError } from "../../worker/src/syllabus";
import { draftSyllabus } from "../../worker/src/syllabus-draft";
import { createTestDb, newUser, type TestDb } from "../db/harness";

const valid = () => ({
  subject_code: "pbect404",
  scheme: "2024",
  source_url: "https://example.org/syllabus.pdf",
  modules: [
    {
      module: 2,
      title: "Timers and serial",
      topics: [
        { code: "M2.1", title: "Timers and counters", description: "timer modes, overflow flag TF0, timer interrupt" },
        { code: "M2.2", title: "Serial communication", description: "UART baud rate" },
      ],
    },
  ],
});

describe("parseSyllabus", () => {
  it("accepts a valid file and normalises the subject code", () => {
    const s = parseSyllabus(valid());
    expect(s.subject_code).toBe("PBECT404");
    expect(s.modules[0].topics).toHaveLength(2);
  });

  it("rejects duplicate topic codes", () => {
    const v = valid();
    v.modules[0].topics[1].code = "M2.1";
    expect(() => parseSyllabus(v)).toThrow(/M2.1 is used twice/);
  });

  it("rejects an empty module list", () => {
    expect(() => parseSyllabus({ ...valid(), modules: [] })).toThrow(/modules is empty/);
  });

  it("reports every problem at once", () => {
    try {
      parseSyllabus({ subject_code: "x", modules: [{ module: 0, title: "", topics: [] }] });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(SyllabusError);
      expect((e as SyllabusError).issues.length).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("importSyllabus", () => {
  let t: TestDb;
  let pool: Pool;
  const embedder = new FakeEmbedder();

  beforeAll(async () => {
    t = await createTestDb("syllabus");
    pool = new Pool({ connectionString: t.url, max: 3 });
  });
  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  const topics = async () =>
    (await pool.query("select t.code, t.module, t.title, t.verified from topics t join subjects s on s.id = t.subject_id where s.code = 'PBECT404' order by t.sort")).rows;

  it("is idempotent, stores topics unverified and with embeddings", async () => {
    const syl = parseSyllabus(valid());
    const a = await importSyllabus(pool, embedder, syl, { minScore: 0.3 });
    const b = await importSyllabus(pool, embedder, syl, { minScore: 0.3 });
    expect(a.topics).toBe(2);
    expect(b.removed).toEqual([]);
    expect(await topics()).toEqual([
      { code: "M2.1", module: 2, title: "Timers and counters", verified: false },
      { code: "M2.2", module: 2, title: "Serial communication", verified: false },
    ]);
    const dims = await pool.query("select extensions.vector_dims(embedding) d from topics");
    expect(dims.rows.every((r) => r.d === 768)).toBe(true);
    const usage = await pool.query("select purpose, user_id from ai_usage");
    expect(usage.rows).toEqual([
      { purpose: "syllabus", user_id: null },
      { purpose: "syllabus", user_id: null },
    ]);
  });

  it("removes dropped topics and re-maps existing note chunks", async () => {
    // A note chunk that was indexed before this subject's syllabus changed.
    const user = await newUser(t.db, "syl@example.com");
    const subj = (await pool.query("select id from subjects where code = 'PBECT404'")).rows[0].id;
    const up = (
      await pool.query(
        `insert into uploads (user_id, subject_id, kind, storage_path, original_name, mime_type, size_bytes)
         values ($1, $2, 'notes', $3, 'n.png', 'image/png', 1) returning id`,
        [user, subj, `${user}/u/n.png`],
      )
    ).rows[0].id;
    const text = "Serial communication with the UART: setting the baud rate";
    const { vectors } = await embedder.embed([text], "document");
    await pool.query(
      `insert into chunks (user_id, upload_id, subject_id, page_no, ord, content, embedding)
       values ($1, $2, $3, 1, 0, $4, $5::extensions.vector)`,
      [user, up, subj, text, toVector(vectors[0])],
    );

    const v = valid();
    v.modules[0].topics = [v.modules[0].topics[1]]; // drop M2.1
    const r = await importSyllabus(pool, embedder, parseSyllabus(v), { minScore: 0.3 });
    expect(r.removed).toEqual(["M2.1"]);
    expect(r.remapped).toBe(1);
    const mapped = await pool.query("select t.code from chunks c join topics t on t.id = c.topic_id");
    expect(mapped.rows).toEqual([{ code: "M2.2" }]);
  });

  it("refuses a subject that doesn't exist", async () => {
    await expect(
      importSyllabus(pool, embedder, parseSyllabus({ ...valid(), subject_code: "XXECT999" }), { minScore: 0.3 }),
    ).rejects.toThrow(/not in the subjects table/);
  });
});

describe("draftSyllabus", () => {
  it("asks Gemini for module-wise topics and validates the reply", async () => {
    let body: { contents: { parts: { text: string }[] }[]; generationConfig: Record<string, unknown> } | undefined;
    const f = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      const reply = { modules: valid().modules };
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 4000, candidatesTokenCount: 600 },
        }),
      );
    }) as unknown as typeof fetch;

    const { syllabus, usage } = await draftSyllabus(
      { text: "MODULE 2 Timers and counters ... ".repeat(20), subjectCode: "PBECT404", scheme: "2024" },
      { apiKey: "k", fetch: f },
    );
    expect(syllabus.modules[0].topics.map((t) => t.code)).toEqual(["M2.1", "M2.2"]);
    expect(usage).toMatchObject({ inputTokens: 4000, outputTokens: 600 });
    expect(body!.generationConfig).toMatchObject({ temperature: 0, responseMimeType: "application/json" });
    expect(body!.contents[0].parts[0].text).toMatch(/Do not add/);
  });

  it("refuses a scanned PDF with no text layer", async () => {
    await expect(draftSyllabus({ text: "  ", subjectCode: "PBECT404", scheme: "2024" }, { apiKey: "k" })).rejects.toThrow(
      /no text layer/,
    );
  });
});
