import type { Pool } from "pg";
import type { Embedder } from "./ai/types";
import { chunkPages } from "./ingest/chunk";
import { loadTopicVectors, recordUsage, toVector } from "./index/persist";
import { mapTopic } from "./index/topics";

/**
 * The shared library: open-licence reference text (Wikipedia, CC BY-SA 4.0) that fills gaps
 * in a student's own notes. Stored as chunks with user_id NULL, readable by every student.
 */

export type LibraryEntry = { subject_code: string; article: string; lang?: string };
export type Manifest = { entries: LibraryEntry[] };

export function parseManifest(input: unknown): Manifest {
  const entries = (input as { entries?: unknown })?.entries;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error("manifest.entries must be a non-empty array");
  const seen = new Set<string>();
  return {
    entries: entries.map((e: Record<string, unknown>, i) => {
      const subject_code = String(e?.subject_code ?? "").trim().toUpperCase();
      const article = String(e?.article ?? "").trim();
      const lang = String(e?.lang ?? "en").trim();
      if (!subject_code || !article) throw new Error(`manifest.entries[${i}] needs subject_code and article`);
      if (!/^[a-z]{2,3}$/.test(lang)) throw new Error(`manifest.entries[${i}].lang "${lang}" is not a language code`);
      const key = `${subject_code}|${lang}|${article}`;
      if (seen.has(key)) throw new Error(`manifest lists ${article} twice for ${subject_code}`);
      seen.add(key);
      return { subject_code, article, lang };
    }),
  };
}

export type Article = { title: string; url: string; revision: number; text: string };

const DROP_SECTIONS = /^(see also|references|notes|footnotes|citations|sources|bibliography|further reading|external links)$/i;
const MAX_CHARS = 60_000; // bounds embedding cost for very long articles

/** Plain-text extract → Markdown-ish text without the reference/link sections. */
export function cleanExtract(raw: string): string {
  const out: string[] = [];
  let skipping = false;
  let skipLevel = 0;
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const h = /^(={2,6})\s*(.*?)\s*\1\s*$/.exec(line);
    if (h) {
      const level = h[1].length;
      if (skipping && level > skipLevel) continue; // subsection of a dropped section
      skipping = DROP_SECTIONS.test(h[2]);
      skipLevel = level;
      if (!skipping) out.push(`${"#".repeat(level)} ${h[2]}`);
      continue;
    }
    if (!skipping) out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_CHARS);
}

// Wikimedia asks automated clients to identify themselves; nothing personal goes here.
const USER_AGENT = "DreamTutorLibraryLoader/0.1 (educational, non-commercial; open-licence reference loader)";

export async function fetchWikipedia(article: string, lang = "en", f: typeof fetch = fetch): Promise<Article> {
  const u = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  u.search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    prop: "extracts|info|revisions",
    explaintext: "1",
    exsectionformat: "wiki",
    inprop: "url",
    rvprop: "ids",
    redirects: "1",
    titles: article,
  }).toString();
  const res = await f(u.toString(), { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status} for "${article}"`);
  const json = (await res.json()) as {
    query?: { pages?: { title: string; fullurl?: string; extract?: string; missing?: boolean; revisions?: { revid: number }[] }[] };
  };
  const page = json.query?.pages?.[0];
  if (!page || page.missing || !page.extract) throw new Error(`Wikipedia has no article "${article}"`);
  return {
    title: page.title,
    url: page.fullurl ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
    revision: page.revisions?.[0]?.revid ?? 0,
    text: cleanExtract(page.extract),
  };
}

export const LICENCE = "CC BY-SA 4.0";

export function attribution(a: Article): string {
  const permalink = a.revision ? `${a.url.split("/wiki/")[0]}/w/index.php?oldid=${a.revision}` : a.url;
  return `"${a.title}" by Wikipedia contributors, ${permalink}, licensed under ${LICENCE}`;
}

export type LoadResult = { article: string; subject_code: string; ok: true; sourceId: string; chunks: number; matched: number } | { article: string; subject_code: string; ok: false; error: string };

/** Loads one article; re-loading the same article replaces its chunks. */
export async function loadArticle(
  db: Pool,
  embedder: Embedder,
  entry: LibraryEntry,
  opts: { minScore: number; fetch?: typeof fetch },
): Promise<LoadResult> {
  const subj = await db.query<{ id: string }>("select id from subjects where code = $1", [entry.subject_code]);
  if (!subj.rowCount) throw new Error(`Subject ${entry.subject_code} is not in the subjects table`);
  const subjectId = subj.rows[0].id;

  const art = await fetchWikipedia(entry.article, entry.lang, opts.fetch);
  const chunks = chunkPages([{ pageNo: 1, text: art.text }]);
  if (!chunks.length) throw new Error(`"${art.title}" has no usable text`);
  const { vectors, usage } = await embedder.embed(chunks.map((c) => c.content), "document");
  const topics = await loadTopicVectors(db, subjectId);
  const mapped = vectors.map((v) => mapTopic(v, topics, opts.minScore));

  const c = await db.connect();
  try {
    await c.query("begin");
    const src = await c.query<{ id: string }>(
      `insert into library_sources (subject_id, title, url, licence, attribution, fetched_at)
       values ($1, $2, $3, $4, $5, now())
       on conflict (url) do update set subject_id = excluded.subject_id, title = excluded.title,
         licence = excluded.licence, attribution = excluded.attribution, fetched_at = now()
       returning id`,
      [subjectId, art.title, art.url, LICENCE, attribution(art)],
    );
    const sourceId = src.rows[0].id;
    await c.query("delete from chunks where library_source_id = $1", [sourceId]);
    for (const [i, ch] of chunks.entries()) {
      await c.query(
        `insert into chunks (user_id, upload_id, library_source_id, subject_id, page_no, ord, content, embedding, topic_id, topic_score)
         values (null, null, $1, $2, null, $3, $4, $5::extensions.vector, $6, $7)`,
        [sourceId, subjectId, ch.ord, ch.content, toVector(vectors[i]), mapped[i].topicId, mapped[i].score],
      );
    }
    await recordUsage(c, [{ usage, purpose: "embed", userId: null, jobId: null }]);
    await c.query("commit");
    return {
      article: entry.article,
      subject_code: entry.subject_code,
      ok: true,
      sourceId,
      chunks: chunks.length,
      matched: mapped.filter((m) => m.topicId).length,
    };
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

/** Loads every manifest entry; one bad article doesn't stop the rest. */
export async function loadLibrary(
  db: Pool,
  embedder: Embedder,
  manifest: Manifest,
  opts: { minScore: number; fetch?: typeof fetch; only?: string },
): Promise<LoadResult[]> {
  const out: LoadResult[] = [];
  for (const e of manifest.entries) {
    if (opts.only && e.subject_code !== opts.only.toUpperCase()) continue;
    try {
      out.push(await loadArticle(db, embedder, e, opts));
    } catch (err) {
      out.push({ article: e.article, subject_code: e.subject_code, ok: false, error: (err as Error).message });
    }
  }
  return out;
}
