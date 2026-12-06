/**
 * Import reviewed syllabus files into `topics`.
 *   npm run syllabus:import -- syllabus/PBECT404.json [more.json ...]
 * Topics are stored unverified; re-running is safe (upsert, removes dropped topics, remaps chunks).
 */
import { readFile } from "node:fs/promises";
import { loadConfig } from "../src/config";
import { makeProviders } from "../src/providers";
import { importSyllabus, parseSyllabus, SyllabusError } from "../src/syllabus";
import { withPool } from "./cli";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("usage: import-syllabus <file.json> [...]");
  process.exit(2);
}

const { embedder } = makeProviders();
const { topicMinScore } = loadConfig();

let failed = 0;
await withPool(async (db) => {
  for (const file of files) {
    try {
      const syl = parseSyllabus(JSON.parse(await readFile(file, "utf8")));
      const r = await importSyllabus(db, embedder, syl, { minScore: topicMinScore });
      console.log(
        `${syl.subject_code}: ${r.topics} topics imported (unverified)` +
          (r.removed.length ? `, removed ${r.removed.join(", ")}` : "") +
          `, ${r.remapped} chunks remapped`,
      );
    } catch (e) {
      failed++;
      console.error(`${file}: ${e instanceof SyllabusError ? e.message : (e as Error).message}`);
    }
  }
});
process.exit(failed ? 1 : 0);
