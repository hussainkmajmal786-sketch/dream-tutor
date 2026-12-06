import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeEmbedder } from "../../worker/src/ai/fake";
import { cleanExtract, fetchWikipedia, LICENCE, loadLibrary, parseManifest } from "../../worker/src/library";
import { importSyllabus, parseSyllabus } from "../../worker/src/syllabus";
import { createTestDb, type TestDb } from "../db/harness";

const EXTRACT = `A timer is a specialized type of clock used for measuring specific time intervals.
In a microcontroller, a timer counts machine cycles; when it overflows it sets the overflow flag TF0 and can raise a timer interrupt.

== Timer modes ==
Mode 1 is a 16-bit timer. Mode 2 auto-reloads an 8-bit count, which suits baud rate generation.

== See also ==
Watchdog timer

== References ==
1. Some book

=== Inline citations ===
[1] Something`;

function wikiFetch(revid = 1234) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const title = new URL(url).searchParams.get("titles");
    if (title === "Nope") return new Response(JSON.stringify({ query: { pages: [{ title: "Nope", missing: true }] } }));
    return new Response(
      JSON.stringify({
        query: {
          pages: [
            { title: "Timer", fullurl: "https://en.wikipedia.org/wiki/Timer", extract: EXTRACT, revisions: [{ revid }] },
          ],
        },
      }),
    );
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("library helpers", () => {
  it("cleanExtract keeps the body, turns headings into Markdown, drops reference sections", () => {
    const out = cleanExtract(EXTRACT);
    expect(out).toContain("## Timer modes");
    expect(out).toContain("auto-reloads");
    expect(out).not.toMatch(/See also|Watchdog|References|Inline citations|Some book/);
  });

  it("parseManifest validates entries and rejects duplicates", () => {
    expect(parseManifest({ entries: [{ subject_code: "pbect404", article: "Timer" }] }).entries).toEqual([
      { subject_code: "PBECT404", article: "Timer", lang: "en" },
    ]);
    expect(() => parseManifest({ entries: [] })).toThrow(/non-empty/);
    expect(() =>
      parseManifest({ entries: [{ subject_code: "A", article: "T" }, { subject_code: "a", article: "T" }] }),
    ).toThrow(/twice/);
  });

  it("fetchWikipedia asks for a plain-text extract with a client User-Agent", async () => {
    const { f, calls } = wikiFetch();
    const a = await fetchWikipedia("Timer", "en", f);
    const u = new URL(calls[0].url);
    expect(u.host).toBe("en.wikipedia.org");
    expect(u.searchParams.get("explaintext")).toBe("1");
    expect(calls[0].headers["user-agent"]).toMatch(/DreamTutor/);
    expect(a).toMatchObject({ title: "Timer", url: "https://en.wikipedia.org/wiki/Timer", revision: 1234 });
    await expect(fetchWikipedia("Nope", "en", f)).rejects.toThrow(/no article/);
  });
});

describe("loadLibrary", () => {
  let t: TestDb;
  let pool: Pool;
  const embedder = new FakeEmbedder();

  beforeAll(async () => {
    t = await createTestDb("library");
    pool = new Pool({ connectionString: t.url, max: 3 });
    await importSyllabus(
      pool,
      embedder,
      parseSyllabus({
        subject_code: "PBECT404",
        scheme: "2024",
        modules: [
          {
            module: 2,
            title: "Timers",
            topics: [{ code: "M2.1", title: "Timers and counters", description: "timer modes, overflow flag TF0, timer interrupt" }],
          },
        ],
      }),
      { minScore: 0.3 },
    );
  });
  afterAll(async () => {
    await pool?.end();
    await t?.drop();
  });

  const manifest = parseManifest({
    entries: [
      { subject_code: "PBECT404", article: "Timer" },
      { subject_code: "PBECT404", article: "Nope" },
    ],
  });

  it("creates a source with licence and attribution; its chunks are shared (user_id NULL) and mapped", async () => {
    const { f } = wikiFetch();
    const res = await loadLibrary(pool, embedder, manifest, { minScore: 0.3, fetch: f });
    expect(res[0]).toMatchObject({ ok: true, article: "Timer" });
    expect(res[1]).toMatchObject({ ok: false, error: expect.stringMatching(/no article/) });

    const src = (await pool.query("select title, url, licence, attribution from library_sources")).rows;
    expect(src).toEqual([
      {
        title: "Timer",
        url: "https://en.wikipedia.org/wiki/Timer",
        licence: LICENCE,
        attribution: expect.stringMatching(/Wikipedia contributors, https:\/\/en\.wikipedia\.org\/w\/index\.php\?oldid=1234, licensed under CC BY-SA 4\.0/),
      },
    ]);
    const chunks = (await pool.query("select user_id, upload_id, page_no, topic_id is not null as mapped from chunks")).rows;
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.user_id === null && c.upload_id === null && c.page_no === null)).toBe(true);
    expect(chunks.some((c) => c.mapped)).toBe(true);
  });

  it("re-loading replaces the article's chunks and refreshes the revision", async () => {
    const before = Number((await pool.query("select count(*) n from chunks")).rows[0].n);
    const { f } = wikiFetch(5678);
    await loadLibrary(pool, embedder, manifest, { minScore: 0.3, fetch: f, only: "pbect404" });
    const after = Number((await pool.query("select count(*) n from chunks")).rows[0].n);
    expect(after).toBe(before);
    expect((await pool.query("select count(*)::int n from library_sources")).rows[0].n).toBe(1);
    expect((await pool.query("select attribution from library_sources")).rows[0].attribution).toContain("oldid=5678");
  });
});
