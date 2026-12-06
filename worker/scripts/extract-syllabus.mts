/**
 * Draft a syllabus JSON from the official course PDF, for a person to check before import.
 *   npm run syllabus:draft -- path/to/syllabus.pdf PBECT404 --scheme 2024 [--url https://...] > syllabus/PBECT404.json
 */
import { readFile } from "node:fs/promises";
import { pdfPages } from "../src/ingest/pdf";
import { draftSyllabus } from "../src/syllabus-draft";
import { flag, need } from "./cli";

const args = process.argv.slice(2);
const scheme = flag(args, "scheme") ?? "2024";
const sourceUrl = flag(args, "url");
const [pdf, subjectCode] = args;
if (!pdf || !subjectCode) {
  console.error("usage: extract-syllabus <syllabus.pdf> <SUBJECT_CODE> [--scheme 2024] [--url <source>]");
  process.exit(2);
}

const pages = await pdfPages(await readFile(pdf));
const { syllabus, usage } = await draftSyllabus(
  { text: pages.map((p) => p.text).join("\n\n"), subjectCode, scheme, sourceUrl },
  { apiKey: need("GEMINI_API_KEY"), model: process.env.GEMINI_OCR_MODEL },
);
process.stdout.write(JSON.stringify(syllabus, null, 2) + "\n");
const n = syllabus.modules.reduce((s, m) => s + m.topics.length, 0);
console.error(
  `Drafted ${syllabus.modules.length} modules / ${n} topics (${usage.inputTokens}+${usage.outputTokens} tokens).\n` +
    "CHECK EVERY TOPIC AGAINST THE PDF before importing.",
);
