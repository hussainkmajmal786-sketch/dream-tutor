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

Phases 2–7 (OCR/indexing, quizzes + FSRS, audio, video, the 24×7 worker, the pilot) are next. See the plan.

> **Before the pilot:** the S4 subject list in `supabase/seed.sql` is **provisional**. The official KTU PDF couldn't be fetched from the build environment. Check it against the official KTU 2024-scheme ECE S4 syllabus, add the missing courses, and set `verified = true`.

## Stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router, Cache Components) on Vercel, Tailwind 4 |
| Backend | Supabase: Auth (email code), Postgres with row-level security, Storage (private `notes` bucket), `jobs` queue table |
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

## Tests

```bash
npm test
```

Unit tests.

```bash
npm run test:db
```

Database security tests. They need a local Postgres superuser. The default connection is `postgres://postgres:postgres@localhost:5432/postgres`; override it with `TEST_DATABASE_URL`.

```bash
npm run test:e2e
```

Browser smoke tests. They need no Supabase.

For the full journey against local Supabase (real code email, upload, and a check that another student is blocked):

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
5. Share the link in the class group. On Android Chrome, use "Add to Home screen" or "Install app".
