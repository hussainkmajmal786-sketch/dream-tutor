# Dream Tutor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Dream Tutor v1 in the order of design §10. This document has the full roadmap (Phases 1–7), the vendor and budget decisions, and the detailed task list for **Phase 1: Skeleton**. Each later phase gets its own detailed plan when it starts, because its numbers depend on measurements from the phase before it.

**Architecture:** A Next.js 16 PWA (App Router, Cache Components) on Vercel talks to Supabase (Auth, Postgres with RLS, Storage, pgvector, a `jobs` queue table). From Phase 2 on, an always-on worker container (Node + ffmpeg, on Render) takes jobs and runs ingest → index → plan → write → voice → video → quiz. The browser never talks to an AI vendor directly.

**Tech Stack:** Next.js 16.5, React 19.3, TypeScript, Tailwind 4, `@supabase/ssr` + `@supabase/supabase-js`, Vitest, Playwright, Postgres 16 (local RLS tests).

**Spec:** `docs/specs/2026-12-06-dream-tutor-design.md`

## Global Constraints

- Commits are authored by "Ajmal Hussain" only. No co-author lines.
- Uploaded notes are private to the uploader by default, enforced by Postgres RLS **and** storage policies, not only by app code (§4, §5).
- Must work on low/mid-range Android phones on mobile data: shrink photos on the phone before upload, upload each file separately, and never re-upload a file that already finished (§5).
- AI spend is capped at **₹2,000/month** for the pilot, and per-student AI cost is recorded from the first AI call (§5, §8).
- Scope is KTU · ECE · S4 only (§3).
- No streaks, endless feeds or guilt-based notifications (§4).
- Every lesson cites its sources; low-confidence content is flagged (§4). This applies from Phase 4.
- Next.js 16: use `src/proxy.ts`, not `middleware.ts`. With `cacheComponents: true`, anything that reads `cookies()` must render inside `<Suspense>`.

## Review Focus

1. **Several large phone photos on a slow 3G connection.** Each file uploads, succeeds or fails, and can be retried on its own. One failure never loses the others → Task 6 (`upload-queue.test.ts`).
2. **A 12 MP camera photo (4–8 MB).** It is shrunk on the phone to ≤1600 px on the long edge as JPEG before upload. HEIC files that the browser can't decode are sent unchanged → Task 6 (`compress.test.ts`).
3. **A student trying to read or list another student's notes, rows or files.** Denied by RLS in both the database and storage → Task 2 (`rls.test.ts`).
4. **Filenames with Malayalam characters, spaces, `../` or `/`.** The storage key is a safe ASCII path under the student's own folder. The original name is kept for display only → Task 6 (`path.test.ts`).
5. **A sign-in link opened in a different browser from the installed PWA.** Avoided by signing in with a 6-digit email code typed into the app, not a magic link → Task 3 (`auth-validate.test.ts`).
6. **Removing a subject that already has uploads.** The uploads stay. Removing a subject never deletes notes → Task 2 (`rls.test.ts`) and Task 5.

---

## Roadmap (design §10)

| Phase | Delivers | Exit check |
|---|---|---|
| **1 Skeleton** (this plan) | PWA shell, email-code sign-in, subject picker, upload to private storage, `jobs` row queued for each upload | Unit + RLS + e2e tests pass; installable (manifest + service worker) |
| 2 Ingest + index | Worker on Render: takes `ingest_upload` jobs → OCR (Gemini vision) / PDF text → chunks → embeddings (pgvector) → syllabus-topic mapping. Syllabus import from the official KTU PDF. Open-licence library loader | 20 real handwritten pages from Ajmal's class OCR'd; topic mapping spot-checked |
| 3 Quiz + memory | Quiz generation from chunks, quiz UI, FSRS per (student, topic) via `ts-fsrs`, readiness % per subject | FSRS state updates after each answer; readiness changes as expected |
| 4 Audio lessons | Grounded script (RAG over the student's notes plus the library) with citations and a low-confidence flag → TTS → Opus audio in storage; player with offline download | ≤ 2.5 MB per 10 min of audio; every claim cites a source |
| 5 Video lessons | Script + slide specs → HTML slides (KaTeX) → PNG (Playwright) → ffmpeg MP4 | ≤ 10 MB per 8 min at 720p |
| 6 24×7 + quotas | Event triggers + a sweeper every few minutes, morning pack / night recap, daily quotas, cost ledger, web push | Spend dashboard; quota blocks any generation past the limit |
| 7 Pilot | Onboard 20+ classmates, feedback button ("accurate and useful?"), measure cost and accuracy, fix | §1 success metrics tracked |

### Vendor and budget decisions (₹2,000 ≈ US$22/month)

Prices were checked on 2026-12-06 from search snippets of the vendors' pricing pages. **Re-check them on the live pages before Phase 2 and Phase 4.**

| Use | Choice | Price used | Why |
|---|---|---|---|
| OCR, scripts, quizzes | Gemini 3.1 Flash-Lite, **paid tier** | $0.25 / 1M input tokens, $1.50 / 1M output tokens | Cheapest model that reads handwriting well. On the free tier Google may use the data to improve its products, which breaks "private notes", so paid tier only. Escalate to a bigger Flash model only for pages flagged low-confidence |
| Embeddings | Gemini `gemini-embedding-001`, 768 dimensions (changed in Phase 2) | ~$0.15 / 1M tokens (≈ ₹15/month for the pilot) | Hugging Face was unreachable from the build environment, so the local e5 model couldn't be tested. This also keeps a ~100 MB model off the 512 MB worker. Same vendor and key as OCR |
| TTS | Google Cloud TTS, en-IN WaveNet/Standard voices (ml-IN for the Manglish option, availability to confirm) | First 4M characters/month free, then $4 / 1M | Indian voices, a large free tier. Chirp 3 HD ($30 / 1M) is too expensive for v1 |

Pilot estimate for 20 students × 30 days:

- Audio at 10 min of new audio per student per day ≈ 6,000 min ≈ 5.1M characters → ≈ $4.4 after the free tier.
- About 1,200 lesson scripts plus quizzes at ~8k input / ~2k output tokens each ≈ $6.
- OCR of about 2,000 pages ≈ $3.

**Total ≈ $14 ≈ ₹1,250**, leaving about 35% headroom.

So the starting free quota is **10 min of new personal audio per day**, plus unlimited replays and shared syllabus lessons. That is lower than the design's "~30 min" example because the budget sets it. Revisit it in Phase 6 with measured costs.

Hosting is not AI spend, but it needs a decision:

- Vercel Hobby and Supabase Free are ₹0.
- A Render background worker costs ~$7/month.
- Supabase Free gives 1 GB of storage, so audio uses 24 kbps mono Opus (~1.8 MB per 10 min), and lessons older than 14 days that have been played can be regenerated on demand.

---

## Phase 1 — Skeleton: detailed tasks

### File structure

```
src/
  proxy.ts                         session refresh + protects app routes
  app/
    layout.tsx                     root metadata/viewport, service worker registration
    manifest.ts                    PWA manifest
    page.tsx                       landing (static)
    login/page.tsx, login-form.tsx email → 6-digit code
    auth/actions.ts                sendCode, verifyCode, signOut (server actions)
    (app)/layout.tsx               signed-in shell with bottom nav
    (app)/home/page.tsx            "Made for you" (empty state for now), my subjects, recent uploads
    (app)/subjects/page.tsx, subject-picker.tsx, actions.ts
    (app)/upload/page.tsx, upload-form.tsx, actions.ts
    offline/page.tsx               service-worker fallback
  components/register-sw.tsx
  lib/
    env.ts                         reads/validates public env
    supabase/server.ts, browser.ts, proxy.ts
    auth.ts                        requireUser() data-access layer
    auth-validate.ts               normalizeEmail, isValidOtp
    subjects.ts                    diffSelection
    uploads/rules.ts               limits + validateUploadFile
    uploads/path.ts                buildStoragePath
    uploads/compress.ts            planResize (pure) + compressImage (browser)
    uploads/upload-queue.ts        runUploadQueue
public/sw.js, public/icons/*
supabase/migrations/20261206000001_init.sql
supabase/seed.sql
tests/unit/*.test.ts, tests/db/rls.test.ts, tests/db/auth-stub.sql, e2e/smoke.spec.ts
```

### Task 1: Tooling and test harness

**Files:** Modify `package.json`. Create `vitest.config.ts`, `playwright.config.ts`, `.env.example`, `src/lib/env.ts`, `tests/unit/env.test.ts`.

**Interfaces:**
- Produces: `publicEnv(): { supabaseUrl: string; supabaseAnonKey: string }`. It throws an `Error` naming the missing variable.
- Produces: scripts `test` (vitest unit), `test:db` (vitest db), `test:e2e` (playwright), `typecheck`.

- [ ] Test: `publicEnv` throws `/NEXT_PUBLIC_SUPABASE_URL/` when it is unset, and returns both values when they are set.
- [ ] Run `npm test` and confirm it fails. Implement. Run again and confirm it passes. Commit `chore: test tooling and env validation`.

### Task 2: Database schema, RLS, storage policies, seed

**Files:** Create `supabase/migrations/20261206000001_init.sql`, `supabase/seed.sql`, `tests/db/auth-stub.sql`, `tests/db/rls.test.ts`.

**Schema** (all tables have RLS enabled):
- `profiles(id uuid pk → auth.users on delete cascade, display_name text, language_pref text check in ('en','ml-en') default 'en', created_at)`. A trigger on `auth.users` insert creates the row. The owner can select and update their own row.
- `subjects(id uuid pk, code text unique, name text, university text default 'KTU', branch text default 'ECE', semester int default 4, verified bool default false, sort int)`. Any signed-in user can read it. No client writes.
- `student_subjects(user_id → profiles, subject_id → subjects, created_at, pk(user_id, subject_id))`. The owner can select, insert and delete their own rows.
- `uploads(id uuid pk, user_id → profiles, subject_id → subjects on delete restrict, kind text check in ('notes','question_paper','reference'), storage_path text unique, original_name text, mime_type text, size_bytes bigint, status text check in ('pending','uploaded','failed') default 'pending', created_at, uploaded_at)`.
  - Owner can select their own rows.
  - Owner can insert only when `user_id = auth.uid()`, the subject is in their `student_subjects`, `status = 'pending'`, and `storage_path` starts with `auth.uid() || '/'`.
  - Owner can update only `status` from `pending` to `uploaded` or `failed`, through the `confirm_upload` security-definer function.
  - No delete in v1.
- `jobs(id bigserial, kind text, payload jsonb, status text default 'queued', run_after timestamptz default now(), attempts int default 0, last_error text, created_at)`. RLS is on with no policies, so only the worker's service role can touch it.
- Trigger: when an `uploads` row changes to `uploaded`, insert `jobs(kind='ingest_upload', payload={upload_id})`.
- Function `confirm_upload(p_upload_id uuid, p_ok bool) returns uploads`, security definer. It checks ownership and pending status.
- Storage: private bucket `notes`. The owner can insert, select and delete objects only when `(storage.foldername(name))[1] = auth.uid()::text`.
- Seed: S4 ECE subjects with `verified=false` until checked against the official KTU 2024-scheme PDF.

**Test harness:** `auth-stub.sql` stubs `auth.users`, `auth.uid()` (reads `request.jwt.claim.sub`), `storage.buckets`, `storage.objects`, `storage.foldername()` and the roles `anon`, `authenticated` and `service_role`, so the real migration runs on plain Postgres 16. The test creates a throwaway database and runs as `authenticated` with a claim set.

- [ ] Tests in `rls.test.ts`:
  - `a signup creates a profile`
  - `student sees only own student_subjects`
  - `cannot insert upload for a subject not picked` (expects an RLS error)
  - `cannot insert upload with storage_path outside own folder`
  - `student B cannot select student A uploads` (expects 0 rows)
  - `student B cannot read A's storage object`
  - `confirm_upload by non-owner raises`
  - `confirm_upload(true) sets uploaded and enqueues exactly one ingest_upload job`
  - `removing a subject keeps its uploads`
  - `authenticated cannot read jobs`
  - `anon cannot read subjects`
- [ ] Run and confirm they fail (no migration yet). Write the migration and seed. Run and confirm they pass. Commit `feat(db): schema, RLS and storage policies`.

### Task 3: Supabase clients, proxy, email-code sign-in

**Files:** Create `src/lib/supabase/{server,browser,proxy}.ts`, `src/proxy.ts`, `src/lib/auth.ts`, `src/lib/auth-validate.ts`, `src/app/login/{page,login-form}.tsx`, `src/app/auth/actions.ts`, `tests/unit/auth-validate.test.ts`.

**Interfaces:**
- `normalizeEmail(raw: string): string | null`: trims, lowercases, and returns `null` if the value is not an email.
- `isValidOtp(code: string): boolean`: exactly 6 digits after stripping spaces.
- `sendCode(prev, formData) → { step: 'code', email } | { error }`: calls `signInWithOtp({ email, options: { shouldCreateUser: true } })`.
- `verifyCode(prev, formData) → { error }`: calls `verifyOtp({ email, token, type: 'email' })`, then redirects to `/subjects` on first sign-in (no subjects yet) or `/home` otherwise.
- `requireUser(): Promise<{ id: string; email: string }>`: redirects to `/login` when there is no user. Always use `auth.getUser()`, never `getSession()`, on the server.
- The proxy refreshes the session cookie and redirects signed-out users who request `/home`, `/subjects` or `/upload` to `/login?next=…`.

- [ ] Tests:
  - `normalizeEmail(' A@B.co ') === 'a@b.co'`
  - `normalizeEmail('x') === null`
  - `isValidOtp('123 456') === true`
  - `isValidOtp('12345') === false`
  - `isValidOtp('12a456') === false`
- [ ] Fail, implement, pass. Commit `feat(auth): email code sign-in`.
- [ ] README note: the Supabase "Magic Link" email template must include `{{ .Token }}`.

### Task 4: PWA shell

**Files:** Create `src/app/manifest.ts`, `public/sw.js`, `public/icons/icon-{192,512,maskable-512}.png`, `src/components/register-sw.tsx`, `src/app/offline/page.tsx`. Modify `src/app/layout.tsx` and `src/app/page.tsx`. Create `src/app/(app)/layout.tsx` and `src/app/(app)/home/page.tsx`.

- Manifest: name "Dream Tutor", `short_name` "Dream Tutor", `start_url` "/home", display `standalone`, `theme_color` `#1e1b4b`, `background_color` `#0b1020`, icons 192, 512 and maskable 512.
- Service worker: precaches `/offline` and the icons. Static assets are cache-first. Navigations are network-first with fallback to `/offline`. It never caches `/auth/*` or Supabase API calls.
- Home: a "Made for you" empty state ("Upload notes and your first lessons will appear here"), my subjects, and the latest 5 uploads with status.
- [ ] e2e (`e2e/smoke.spec.ts`):
  - `GET /manifest.webmanifest` returns `display: standalone`
  - the landing page has a "Get started" link to `/login`
  - an unauthenticated `/home` redirects to `/login`
  - `/offline` renders
- [ ] Commit `feat(pwa): installable shell`.

### Task 5: Subject picker

**Files:** Create `src/lib/subjects.ts`, `src/app/(app)/subjects/{page,subject-picker,actions}.tsx|ts`, `tests/unit/subjects.test.ts`.

**Interfaces:**
- `diffSelection(current: string[], next: string[], allowed: string[]): { add: string[]; remove: string[] }`: drops ids that are not in `allowed` and removes duplicates.
- `saveSubjects(formData)`: applies the diff through the user's RLS client, then redirects to `/home`.
- [ ] Tests:
  - adds and removes are computed correctly
  - unknown ids are ignored
  - duplicates are collapsed
  - an empty `next` removes all (uploads are kept, covered by the RLS test)
- [ ] Fail, implement, pass. Commit `feat: subject picker`.

### Task 6: Note upload

**Files:** Create `src/lib/uploads/{rules,path,compress,upload-queue}.ts`, `src/app/(app)/upload/{page,upload-form,actions}.tsx|ts`, and tests `tests/unit/{rules,path,compress,upload-queue}.test.ts`.

**Interfaces and values:**
- `rules.ts`:
  - `MAX_FILES = 30`
  - `MAX_IMAGE_BYTES = 10 MiB` (after compression)
  - `MAX_PDF_BYTES = 25 MiB`
  - `ACCEPTED = image/jpeg, image/png, image/webp, image/heic, image/heif, application/pdf`
  - `validateUploadFile({ name, type, size }): { ok: true } | { ok: false; reason: string }`
- `path.ts`: `buildStoragePath(userId, uploadId, originalName): string` → `${userId}/${uploadId}/${slug}.${ext}`. The slug is ASCII `[a-z0-9-]`, at most 60 characters, and falls back to `file`. The extension comes from the lowercased name, defaulting to `bin`.
- `compress.ts`:
  - `planResize(w, h, max = 1600): { w, h, scale }` never upscales.
  - `compressImage(file): Promise<File>` uses canvas to make a JPEG at quality 0.8. It returns the original file when the browser can't decode it (HEIC) or when the result is bigger.
- `upload-queue.ts`: `runUploadQueue(items, worker, { concurrency = 2, retries = 2 }): Promise<Array<{ id; ok; error? }>>`. Each item is independent, and retries use backoff.
- Server actions:
  - `createUpload({ subjectId, kind, name, type, size }) → { uploadId, path } | { error }` validates the file, then inserts a `pending` row.
  - `confirmUpload(uploadId, ok)` calls the `confirm_upload` RPC.
- Client flow: pick subject and kind → choose or take photos (`accept="image/*,application/pdf"`, `capture` not forced) → each file is compressed → `createUpload` → `supabase.storage.from('notes').upload(path)` → `confirmUpload`. Each file shows its own status and a retry button.
- [ ] Tests:
  - `validateUploadFile` rejects a 26 MiB PDF, `.exe` and `video/mp4`, and accepts HEIC
  - `buildStoragePath('u','id','../../കുറിപ്പ് 1.JPG')` matches `/^u\/id\/[a-z0-9-]+\.jpg$/`, and a name with no extension gives `.bin`
  - `planResize(4000,3000)` → `{w:1600,h:1200}`
  - `planResize(800,600)` gives scale 1
  - `runUploadQueue` with one item that always fails returns the other items as `ok`, and the failing one is attempted `retries + 1` times
  - the queue never exceeds `concurrency`
- [ ] Fail, implement, pass. Commit `feat: note upload to private storage`.

### Task 7: Verify and document

- [ ] Run `npm run typecheck && npm run lint && npm test && npm run test:db && npm run build && npm run test:e2e`. Expected: all green.
- [ ] Take mobile screenshots (Pixel 7 emulation) of landing, login, subjects and upload for review.
- [ ] README: local setup, creating the Supabase project, applying the migration (`supabase db push` or the SQL editor), the email template change, the env vars, and deploying to Vercel.
- [ ] Commit `docs: setup and deploy guide`.
