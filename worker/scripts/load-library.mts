/**
 * Load open-licence reference articles listed in library/manifest.json.
 *   npm run library:load [-- --only PBECT404] [-- --manifest path.json]
 * Re-loading an article replaces its chunks. Run after importing the subject's syllabus,
 * so the chunks map to topics.
 */
import { readFile } from "node:fs/promises";
import { loadConfig } from "../src/config";
import { loadLibrary, parseManifest } from "../src/library";
import { makeProviders } from "../src/providers";
import { flag, withPool } from "./cli";

const args = process.argv.slice(2);
const manifestPath = flag(args, "manifest") ?? "library/manifest.json";
const only = flag(args, "only");

const manifest = parseManifest(JSON.parse(await readFile(manifestPath, "utf8")));
const { embedder } = makeProviders();
const { topicMinScore } = loadConfig();

const results = await withPool((db) => loadLibrary(db, embedder, manifest, { minScore: topicMinScore, only }));
for (const r of results) {
  console.log(r.ok ? `ok   ${r.subject_code}  ${r.article}: ${r.chunks} chunks, ${r.matched} matched to topics` : `FAIL ${r.subject_code}  ${r.article}: ${r.error}`);
}
process.exit(results.some((r) => !r.ok) ? 1 : 0);
