# Dream Tutor

An AI tutor for KTU ECE S4 students. Students upload their notes; while they sleep, Dream Tutor turns them into short audio classes, video classes and quizzes on the topics they're about to forget.

- Design: [`docs/specs/2026-12-06-dream-tutor-design.md`](docs/specs/2026-12-06-dream-tutor-design.md)
- Plan and roadmap (with the vendor and budget decisions): [`docs/plans/2026-12-06-dream-tutor-plan.md`](docs/plans/2026-12-06-dream-tutor-plan.md)
- Screens: [`docs/screenshots/`](docs/screenshots)

## Status

**Phase 1 (skeleton) is done:**

- Installable PWA
- Sign-in with an emailed 6-digit code
- Subject picker and lesson-language choice
- Private note upload: photos are shrunk on the phone first, and each file retries on its own
- Every finished upload queues an `ingest_upload` job for the Phase 2 worker

**Phase 2 (reading and indexing notes) is done:**

- A background worker (`worker/`) takes jobs from the Postgres `jobs` table, with retries and backoff. Several workers can run at once safely.
- PDFs use their text layer when they have one. Only scanned pages and photos are sent to Gemini to be read (OCR), so typed PDFs cost nothing to read.
- Handwriting the model can't read is marked `[illegible]` and never guessed. Home shows "some handwriting was hard to read".
- Text is chunked, embedded (768-d, pgvector) and matched to syllabus topics. Student chunks are private; library chunks are shared.
- Cost control: each student gets a daily cap on pages read (`OCR_PAGES_PER_DAY`, IST day). Long scans finish after midnight without re-reading. Every AI call is costed in `ai_usage`.
- Home shows reading progress (Waiting to be read → Reading… → Read · N pages) and refreshes itself while a file is being read.
- Tools for the syllabus (`syllabus/README.md`) and the open-licence library (`library/README.md`).

Phases 3–7 (quizzes + FSRS, audio, video, the always-on schedule, the pilot) are next. See `docs/plans/`.

> **Before the pilot:** no syllabus topics are loaded yet. Until they are, notes are read and searchable but not matched to modules. Follow `syllabus/README.md` for each subject.
>
> The S4 subject list in `supabase/seed.sql` is **provisional**. The official KTU PDF couldn't be fetched from the build environment. Check it against the official KTU 2024-scheme ECE S4 syllabus, add the missing courses, and set `verified = true`.

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router, Cache Components) on Vercel, Tailwind 4 |
| Backend | Supabase: Auth (email code), Postgres with row-level security, Storage (private `notes` bucket), `jobs` queue table |
| Worker | Node 22 + `tsx` in Docker on Render, Gemini 3.1 Flash-Lite (OCR) and `gemini-embedding-001` (embeddings), poppler for PDF pages |
| Tests | Vitest (unit + database security), Playwright (browser, including a full journey against real Supabase) |

Privacy is enforced in the database, not only in app code. A student can only see their own profile, picks, uploads and files. The rules live in `supabase/migrations/` and are tested in `tests/db/rls.test.ts`.

## Run it locally

You need Node 22+ and Docker.

```bash
npm install
```

```bash
npx supabase start
```

That starts Postgres, Auth, Storage and Mailpit, and applies the migration and seed.

Create `.env.local` from `.env.example`, using the `API_URL` and `ANON_KEY` values that `npx supabase status` prints:

```bash
npx supabase status
```

```bash
npm run dev
```

Sign in at http://localhost:3000. The sign-in code arrives in Mailpit at http://127.0.0.1:54324.

To have uploads read locally without an API key, run the worker with fake AI. It returns placeholder text and is refused when `NODE_ENV=production`:

```bash
AI_PROVIDER=fake DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/postgres SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run worker
```

Add `-- --once` to process waiting jobs and exit. You also need `poppler-utils` (`pdftoppm`) installed to read scanned PDFs.

## Tests

```bash
npm test
```

Unit tests.

```bash
npm run test:db
```

```bash
npm run test:worker
```

Worker tests (extraction, Gemini adapters against a mocked API, the ingest job, syllabus and library tools) against a throwaway Postgres database.

Database security tests (`npm run test:db`) and the worker tests need a local Postgres superuser. The default connection is `postgres://postgres:postgres@localhost:5432/postgres`; override it with `TEST_DATABASE_URL`.

```bash
npm run test:e2e
```

Browser smoke tests. They need no Supabase.

For the full journey against local Supabase (real code email, upload, one worker pass with fake AI, "Read · 1 page" on Home, and checks that another student can't see the file or its chunks):

```bash
E2E_SUPABASE=1 NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY> SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e
```

## Deploy (pilot)

1. **Supabase:** create a project (free tier, region Mumbai `ap-south-1`).
   - Push the schema:
     ```bash
     npx supabase link --project-ref <ref>
     ```
     ```bash
     npx supabase db push
     ```
   - Load the subject list by running `supabase/seed.sql` in the SQL editor.
2. **Email templates:** in Authentication → Email Templates, paste `supabase/templates/sign-in-code.html` into both **Magic Link** and **Confirm signup**. It must contain `{{ .Token }}`. Students type the code into the app; links don't work well inside an installed PWA.
3. **Email sending:** Supabase's built-in email sender is only meant for testing and is heavily rate-limited. Before inviting the class, set up custom SMTP (Authentication → SMTP). Resend or Brevo free tiers are enough for a 20-person pilot.
4. **Vercel:** import the repo and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Then set the Supabase Auth **Site URL** to the Vercel URL.
5. **Gemini:** create an API key in Google AI Studio on a project **with billing enabled**. The free tier may use requests to improve Google's models, which isn't acceptable for students' notes. Check that the model IDs (`gemini-3.1-flash-lite`, `gemini-embedding-001`) and the prices in `worker/src/ai/cost.ts` still match Google's pricing page. Override them with `GEMINI_OCR_MODEL`, `GEMINI_EMBED_MODEL` and `PRICES_JSON` if needed.
6. **Worker (Render):** New → Blueprint → this repo. `render.yaml` creates a Docker background worker. Fill in:
   - `DATABASE_URL`: the Supabase session pooler connection string, port 5432
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: the service role key is secret. Never put it in Vercel or any `NEXT_PUBLIC_*` variable.
   - `GEMINI_API_KEY`

   The Starter plan is about US$7 a month, separate from the ₹2,000 AI budget. To check what you're spending:
   ```sql
   select date_trunc('day', created_at) d, purpose, sum(cost_usd) from ai_usage group by 1, 2 order by 1 desc;
   ```
7. **Syllabus and library:** for each subject, follow `syllabus/README.md`, then run `npm run library:load`. Both need `DATABASE_URL` and `GEMINI_API_KEY` in your shell.
8. Share the link in the class group. On Android Chrome, use "Add to Home screen" or "Install app".
