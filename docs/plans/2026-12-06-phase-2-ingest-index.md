# Phase 2: Ingest + Index Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every uploaded file is read (PDF text layer, or a Gemini vision model for photos and scanned pages), split into searchable chunks, embedded, and mapped to syllabus topics. Each AI call's cost is recorded per student, and a daily cap keeps total cost bounded.

**Architecture:** A Node worker (`worker/`) takes `ingest_upload` jobs from the Phase 1 `jobs` table. It claims them with `FOR UPDATE SKIP LOCKED` so several workers never take the same job. It downloads the file from the private bucket, writes `upload_pages` and `chunks` (pgvector), and updates the upload's `processing` state, which Home shows. AI vendors sit behind two small interfaces (`Ocr`, `Embedder`), with a Gemini implementation and a deterministic fake for tests and local development.

**Tech Stack:** Node 22 + `tsx`, `pg`, `@supabase/supabase-js` (storage), `unpdf` (PDF text), `pdftoppm` (render scanned pages), Gemini REST (`generateContent` for OCR, `batchEmbedContents` for embeddings), pgvector (HNSW, cosine).

**Spec:** `docs/specs/2026-12-06-dream-tutor-design.md` (§2, §4, §5, §7). Builds on `docs/plans/2026-12-06-dream-tutor-plan.md`.

## Global Constraints

- Notes stay private. `upload_pages` and student `chunks` can be read only by their owner (RLS). Library chunks have `user_id IS NULL` and any signed-in user can read them. The worker connects as a privileged role, so every query it runs filters by the upload's `user_id`.
- Never present guesses as fact (§4). The OCR output marks unreadable parts as `[illegible]` and returns a 0–1 confidence. Pages below `0.6` set `uploads.low_confidence`, and Home tells the student.
- Runaway cost is a failure (§4). `OCR_PAGES_PER_DAY` (default 60) caps vision calls per student per IST day. Jobs over the cap are deferred to the next IST midnight, never dropped. Every vendor call writes an `ai_usage` row with tokens and a cost in USD.
- Ingest is idempotent: re-running a job replaces that upload's pages and chunks; it never duplicates them.
- Transient failures (network, HTTP 429/5xx) retry with backoff of 1, 4, 16 and 64 minutes. After 5 attempts the upload shows "Couldn't read this file". Permanent failures (corrupt file, HTTP 400) fail at once.
- Vendor change from the Phase 1 plan: embeddings use Gemini `gemini-embedding-001` at 768 dimensions (~$0.15 per 1M tokens), not local e5. Hugging Face was unreachable from the build environment, and this also keeps a ~100 MB model off a 512 MB worker.
- The model IDs (`GEMINI_OCR_MODEL`, default `gemini-3.1-flash-lite`) and prices are environment settings. Check both against Google's live model list and pricing page before deploy.
- The syllabus importer only loads reviewed JSON with `verified=false`. Nothing invents syllabus content.

## Review Focus

1. **A 40-page scanned PDF.** Only pages without a text layer are sent to OCR. Pages beyond the daily cap are deferred, never silently skipped → Task 5 (`ingest.test.ts`: scanned PDF over quota is deferred).
2. **A photo of an almost blank or unreadable page.** It is stored with low confidence and flagged; nothing is made up → Task 3 (`gemini.test.ts`) and Task 5.
3. **A worker killed mid-job.** A `running` job older than 15 minutes is claimed again, and the re-run doesn't duplicate rows → Task 1 (`jobs.test.ts`) and Task 5.
4. **Two workers polling at once.** Each job is processed exactly once → Task 1 (`jobs.test.ts`).
5. **Student B querying `chunks`.** B sees only their own chunks plus library chunks → Task 1 (`rls.test.ts`).

---

### Task 1: Schema for pages, chunks, topics, library, usage; job claiming

**Files:** Create `supabase/migrations/20261206000002_ingest_index.sql`. Modify `tests/db/auth-stub.sql` (add the `extensions` schema). Create `tests/db/jobs.test.ts`. Modify `tests/db/rls.test.ts`.

- `uploads` gains:
  - `processing text default 'waiting'` (one of `waiting`, `reading`, `ready`, `failed`, `deferred`)
  - `processing_error text`
  - `page_count int`
  - `low_confidence bool default false`
- `topics(id, subject_id, module int, code text, title, description, embedding vector(768), verified bool default false, sort, unique(subject_id, code))`. Signed-in users can read it.
- `upload_pages(upload_id, page_no, user_id, text, source ∈ {pdf_text, ocr}, confidence real, model, pk(upload_id, page_no))`. Owner can read.
- `library_sources(id, subject_id, title, url unique, licence, attribution, fetched_at)`. Signed-in users can read it.
- `chunks(id bigserial, user_id null, upload_id null, library_source_id null, subject_id, page_no, ord, content, embedding vector(768), topic_id null, topic_score real)`.
  - Check constraint: exactly one of `upload_id` / `library_source_id` is set, and `user_id IS NULL` exactly when it's a library chunk.
  - HNSW cosine index on `embedding`.
  - Read when `user_id = auth.uid()` or `user_id IS NULL`.
- `ai_usage(id, user_id null, job_id null, purpose ∈ {ocr, embed, syllabus}, provider, model, input_tokens, output_tokens, units int, cost_usd numeric(12,6), created_at)`. Owner can read their own rows.
- `jobs` gains `locked_by text`, `locked_at`, `finished_at`.
- `claim_jobs(p_worker text, p_limit int) returns setof jobs`: claims queued jobs that are due, plus `running` jobs whose `locked_at` is older than 15 minutes. It uses `FOR UPDATE SKIP LOCKED`, increments `attempts`, and is executable by `service_role` / owner only.
- [ ] Tests (`jobs.test.ts`):
  - two concurrent `claim_jobs` calls return disjoint sets
  - future `run_after` is not claimed
  - a stale `running` job is reclaimed
  - `authenticated` cannot execute `claim_jobs`
- [ ] Tests (`rls.test.ts`):
  - B cannot read A's `upload_pages` or `chunks`
  - both can read library chunks
  - B cannot read A's `ai_usage`
  - students cannot write `chunks` or `topics`
- [ ] Fail, migrate, pass. Commit.

### Task 2: Pure indexing pieces

**Files:** `worker/src/ingest/chunk.ts`, `worker/src/index/topics.ts`, `worker/src/index/quota.ts`, `worker/src/ai/cost.ts`, `worker/src/ai/fake.ts`. Tests in `tests/worker/*.test.ts`.

- `chunkPages(pages: {pageNo:number; text:string}[], opts?) → {pageNo, ord, content}[]`:
  - target 1200 characters, hard maximum 1600, 200 characters of overlap
  - splits at blank lines, then sentence ends, then spaces; never mid-word
  - chunks never span pages (so citations can say "your notes, p. 3")
  - drops chunks with fewer than 20 non-space characters, so short formulas survive
- `cosine(a, b)`. `mapTopic(vec, topics: {id; embedding}[], minScore = 0.55) → { topicId: string | null; score: number }`.
- `istDayWindow(now) → { start: Date; end: Date }` (the IST midnight boundaries). `nextIstMidnight(now)`.
- `costUsd(model, inputTokens, outputTokens)` from a price table that environment settings can override.
- `FakeEmbedder` (deterministic token hashing to 768 dimensions, L2-normalised, so related words score high) and `FakeOcr` (returns the text and confidence it is constructed with).
- [ ] Tests:
  - chunk boundaries, overlap, page isolation, tiny-chunk drop, a Malayalam-text pass-through
  - `mapTopic` picks the best topic, returns null under the threshold, returns null for an empty topic list
  - the IST window around 23:59 / 00:01 IST
  - `costUsd(flash-lite, 1e6, 1e6) = 1.75`
  - the fake embedder gives "timer interrupt" a higher similarity to "Timers and counters" than to "Laplace transform"

### Task 3: Gemini adapters

**Files:** `worker/src/ai/types.ts`, `worker/src/ai/gemini.ts`, `tests/worker/gemini.test.ts`.

- `interface Ocr { ocrPage(img: { data: Buffer; mimeType: string }): Promise<OcrResult> }`, where `OcrResult = { text; confidence; usage: Usage }`.
- `interface Embedder { model; dims; embed(texts: string[], kind: 'document'|'query'): Promise<{ vectors: number[][]; usage: Usage }> }`.
- `GeminiOcr`: `POST v1beta/models/{model}:generateContent` with header `x-goog-api-key`, `temperature 0`, `responseMimeType: application/json`, and a `responseSchema` of `{text, confidence, language}`. The prompt asks it to transcribe faithfully (Markdown, LaTeX for maths, `[diagram: …]`, `[illegible]`) and never add content. Usage comes from `usageMetadata` (prompt, candidates + thoughts).
- `GeminiEmbedder`: `batchEmbedContents` with up to 100 texts per call, `outputDimensionality 768`, task type `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY`. Vectors are L2-normalised.
- Errors: `TransientError` for network failures, 429 and 5xx; `PermanentError` for other 4xx and malformed JSON.
- [ ] Tests (mocked `fetch`):
  - request URL, header and body shape
  - parses text and confidence, and clamps confidence to the 0–1 range
  - adds thinking tokens to output usage
  - 429 → `TransientError`, 400 → `PermanentError`
  - batching 150 texts makes 2 calls
  - vectors are unit length

### Task 4: File → pages

**Files:** `worker/src/ingest/pdf.ts`, `worker/src/ingest/extract.ts`, `tests/fixtures/{text.pdf,scanned.pdf,note.png}`, `scripts/make-fixtures.mjs`, `tests/worker/extract.test.ts`.

- `pdfPages(buf) → { pageNo, text }[]` (unpdf).
- `renderPdfPage(buf, pageNo, dpi = 150) → Buffer` (PNG via `pdftoppm`).
- `extractPages(file, mimeType, ocr, { maxOcrPages }) → { pages: Page[]; ocrUsages: Usage[]; deferredFrom?: number }`:
  - images → 1 OCR page
  - PDFs → text-layer pages kept as `pdf_text` (confidence 1); pages with fewer than 80 non-space characters → render + OCR
  - stops OCR once `maxOcrPages` is reached and reports where it stopped
- [ ] Tests:
  - the text PDF makes 0 OCR calls and its pages contain the known text
  - the scanned PDF makes 1 OCR call per page
  - `maxOcrPages=0` on the scanned PDF returns `deferredFrom: 1`
  - the PNG makes exactly 1 OCR call

### Task 5: Job runner + ingest job

**Files:** `worker/src/{config,db,log,storage,runner,main}.ts`, `worker/src/jobs/ingest-upload.ts`, `tests/worker/ingest.test.ts`.

- `runOnce(deps) → number`: claims up to N jobs, dispatches each by kind, then marks it `done`, retries it later (backoff 4^(attempts−1) minutes), or marks it `failed`. An unknown kind fails permanently.
- `ingestUpload(deps, job)`:
  1. Load the upload (skip if missing or not `uploaded`).
  2. Set `reading`.
  3. Check the quota (OCR pages used today from `ai_usage`).
  4. Download the file and extract its pages.
  5. If the quota ran out before any OCR, defer: set `deferred` and run again after the next IST midnight.
  6. Otherwise, in one transaction, delete then insert the pages; chunk and embed them; map chunks to the subject's topics; insert the chunks; write `ai_usage`; set `ready` with `page_count` and `low_confidence`.
- `main.ts` polls every `POLL_MS` (5 s), runs at most `CONCURRENCY` (2) jobs, and shuts down cleanly on SIGTERM. A fake AI provider is allowed only when `AI_PROVIDER=fake` and `NODE_ENV !== 'production'`.
- [ ] Integration tests, run on a throwaway Postgres with the stub, pgvector, in-memory storage and fakes:
  - a photo upload produces a `ready` upload, 1 page, chunks with 768-dimension embeddings mapped to the right topic, and `ai_usage` rows
  - re-running the job leaves the same row counts
  - a text PDF makes 0 OCR usage rows
  - over quota → `deferred`, with `run_after` at the next IST midnight
  - a transient error → job queued again with `run_after` in the future
  - after 5 failed attempts → upload `failed` with a student-readable error

#### Resuming at the daily OCR limit (as built)

`extractPages(file, ocr, { maxOcrPages, fromPage })` reads text-layer pages for free and spends the student's remaining OCR budget (pages left in today's IST window, counted from `ai_usage`) on scanned pages. When the budget runs out it stops and returns `deferredFrom`, the first page it didn't read. In one transaction the job:
- replaces pages and chunks with `page_no >= fromPage`
- records usage
- queues `ingest_upload {upload_id, from_page: deferredFrom}` with `run_after` set to the next IST midnight
- marks the upload `deferred`, with `page_count` counting the pages read so far

The resumed job starts at `from_page`, so pages already read are never read (or paid for) twice.

### Task 6: Syllabus import and library loader

**Files:**
- `worker/scripts/import-syllabus.ts` and `worker/src/syllabus.ts` (`parseSyllabus(json)` validates)
- `worker/scripts/extract-syllabus.ts` (PDF → draft JSON for review, via Gemini)
- `worker/scripts/load-library.ts` and `worker/src/library.ts`
- `library/manifest.json`
- `tests/worker/syllabus.test.ts` and `tests/worker/library.test.ts`

- Syllabus JSON: `{ subject_code, scheme, source_url?, modules: [{ module, title, topics: [{ code, title, description? }] }] }`. Import upserts the topics (`verified=false`) and embeds `"{title}. {description}"`.
- The library loader reads Wikipedia's plain-text extract per manifest entry and stores the licence as CC BY-SA 4.0 with an attribution URL. It chunks, embeds and maps the text as `user_id NULL` chunks. Re-loading replaces that source's chunks.
- [ ] Tests:
  - `parseSyllabus` rejects duplicate topic codes and an empty module list
  - import is idempotent
  - the library loader (with a fixture fetch) creates a source with licence and URL, and its chunks have `user_id NULL`

### Task 7: Show reading progress; deploy files; verify

**Files:** Modify `src/app/(app)/home/page.tsx` and `src/lib/db-types.ts`. Create `worker/Dockerfile` and `render.yaml`. Modify `README.md` and `e2e/flow.spec.ts`.

- Home status: `Waiting to be read`, `Reading…`, `Read · N pages`, `Read · N pages · some handwriting was hard to read`, `Couldn't read this file`, `Will be read after midnight (daily limit)`.
- The e2e journey uploads a photo, runs one worker pass (`AI_PROVIDER=fake`) against local Supabase, reloads Home, and expects `Read · 1 page`.
- [ ] Run everything: typecheck, lint, unit, db, worker, build, e2e. Commit and push.
