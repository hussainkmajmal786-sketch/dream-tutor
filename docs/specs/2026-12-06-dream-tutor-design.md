# Dream Tutor — Design (v1)

Author: Ajmal Hussain · Date: 2026-12-06 · Status: approved (2026-12-06)

## 1. Intent and why

Dream Tutor is an AI tutor that works 24×7 for each student. Students upload their notes; the AI also pulls in trusted outside material. It continuously studies everything, finds what each student is weak on or about to forget, and produces personal audio classes, video classes and quick quizzes. The student wakes up (or opens the app at any time) to lessons already made for them — so they can study more, in less time, anywhere (bus, walk, breakfast).

Why now: S3 ends 8 Dec 2026 and S4 starts right after. The first version should be usable by KTU ECE S4 students (starting with Ajmal's own class at CE Kidangoor) from the first weeks of S4, then grow into a paid product (see the AI Startup Ideas Playbook, idea C5).

Success for v1:

- 20+ classmates use it at least 4 days a week during the first month of S4.
- Users rate lessons as "accurate and useful" on most days.
- Measurable: users' internal (series) exam scores vs. their own S3 scores / non-users.

## 2. Goals (v1)

- Sign up and pick subjects (KTU, ECE, S4) on a web app that installs from a link (PWA).
- Upload material: photos of handwritten notes, PDFs, question papers. The AI reads them (including handwriting).
- Outside sources: the AI also retrieves explanations from open, citable material and the KTU syllabus.
- 24×7 AI worker: as soon as material arrives, and continuously afterwards, the AI:
  - maps content to syllabus topics,
  - tracks each student's strength per topic (spaced-repetition memory model),
  - decides what to teach next,
  - generates audio classes (5–10 min, English or Malayalam-English mix),
  - generates video classes (narrated slides with diagrams, equations, key points),
  - generates quizzes that feed back into the memory model.
- Home screen: "Made for you" queue, a morning pack and a short night recap, per-subject exam-readiness %.
- Every lesson shows its sources (student's notes + outside references).
- Daily generation limit per student so costs stay under control (free tier limit now; paid tier later).

## 3. Non-goals (v1)

- Talking-avatar / human-like teacher videos (later; too costly per video).
- Native Android/iOS app (PWA first; wrap later).
- Payments (designed for, built after usage is proven; Razorpay later).
- Teacher/college dashboards, live classes, chat groups.
- Subjects outside KTU ECE S4.
- Any claim of learning during sleep. "Dream" = the AI works while the student sleeps; the night recap supports memory consolidation.

## 4. Anti-goals (failure even if it "works")

- Confidently wrong lessons. Every lesson must be grounded in retrieved material and cite it; low-confidence content is flagged, not presented as fact.
- Copying copyrighted textbooks or redistributing uploaded notes to other students without permission. Uploaded notes stay private to the uploader by default.
- Runaway costs — unlimited generation per student.
- Addictive time-wasting design (endless feeds, streak pressure). The goal is less time for more learning.
- Heavy data use on cheap phones (audio must be small and downloadable).

## 5. Constraints

- Timeline: usable core by early S4 (mid-Dec 2026); keep improving through the semester.
- Budget: student budget; free tiers where possible; per-student AI cost must be measured from day 1.
- Devices: low/mid-range Android phones, mobile data; must work on slow networks.
- Language: English, with Malayalam-English (Manglish-style) explanations as an option.
- Privacy: notes, quiz history and scores are personal data; private by default.
- Credit/authorship: Ajmal Hussain (commits under his name only).

## 6. Approaches considered

| Approach | Trade-offs | Decision |
|---|---|---|
| A. PWA web app (installable from a link) | Ships fastest, no Play Store wait, one codebase, shareable in class groups; notifications weaker (esp. iPhone) | Chosen (Claude's call; user focused on outcomes) |
| B. Flutter Android app | Native feel, reliable notifications, user knows Flutter; slower, Play review would likely miss S4 start | Later: wrap the PWA or build Flutter client on the same backend |
| C. WhatsApp bot | No install; Meta API approval + per-message cost; poor for video, quizzes, progress | Rejected for v1 (possible later as a reminder channel) |

## 7. How it works (architecture)

```
 Student phone (PWA)                     Backend
 ┌──────────────────┐        ┌──────────────────────────────────────────┐
 │ Home / Made for  │◄──────►│ Supabase: Auth · Postgres · Storage ·     │
 │ you · Player ·   │  API   │ pgvector (embeddings) · job queue         │
 │ Quiz · Upload ·  │        └───────────────▲──────────────────────────┘
 │ Readiness        │                        │ jobs (24×7)
 └──────────────────┘        ┌───────────────┴──────────────────────────┐
                             │ AI Worker (always-on container)          │
                             │ 1 Ingest: OCR/vision for notes, PDF text  │
                             │ 2 Index: chunk + embed + map to syllabus  │
                             │ 3 Plan: memory model (FSRS) per topic →   │
                             │   pick next lessons within daily limit    │
                             │ 4 Write: LLM lesson script, grounded on   │
                             │   student notes + outside sources (RAG),  │
                             │   with citations                          │
                             │ 5 Voice: text-to-speech → audio file      │
                             │ 6 Video: render slides → images + audio → │
                             │   MP4 (ffmpeg)                            │
                             │ 7 Quiz: questions + answers → back to 3   │
                             └──────────────────────────────────────────┘
```

Events that wake the worker (that's what makes it 24×7): a new upload, a finished quiz, a topic's review coming due, the morning-pack and night-recap times. A scheduler also sweeps every few minutes for due work.

Memory model: each (student, topic) has strength and next-review date, updated after every quiz answer (FSRS algorithm, open source). Weak and soon-to-be-forgotten topics get lessons first.

Outside sources: a curated, open-licence library loaded per subject (KTU syllabus; open textbooks; Wikipedia; NPTEL material where licence allows), plus optional web search at generation time. Sources are stored with links and shown under each lesson.

Video classes: the LLM writes a script plus slide specs (title, bullets, equation in LaTeX, simple diagram). Slides render to images from HTML; TTS narrates; ffmpeg joins them into a small MP4 (target ≤ 10 MB for 8 min at 720p-ish).

Cost control: per-student daily quota (e.g. free: up to ~30 min of new audio/video per day); cache and reuse lessons on syllabus topics across students where the lesson is not built from private notes; audio-first, video only for topics that need visuals.

## 8. Decided so far

- Product: AI works 24×7 on each student's material; produces audio classes, video classes, quizzes; morning pack + night recap. (User)
- Material: student uploads and AI-referenced outside sources. (User)
- Platform: PWA web app first. (Claude's call)
- Video style: narrated slides, not avatars, for v1. (Claude's call)
- Daily per-student generation limit; paid tier later. (Claude's call)
- Lessons cite sources; uploaded notes private by default. (Claude's call)
- First users: KTU ECE S4, starting with CE Kidangoor class. (Claude's call, from user's S4 timing)
- Monthly AI budget for the pilot: ₹2,000. (User, 2026-12-06)

## 9. Left to the builder (decide in the plan)

- Exact stack versions: Next.js app on Vercel; Supabase project; worker on Render (background worker with ffmpeg) — or equivalents.
- LLM vendor/model for OCR, scripts and quizzes; TTS vendor with good Indian-English and Malayalam voices (compare quality and price per minute before choosing).
- Exact S4 ECE subject list and syllabus import (from the official KTU syllabus PDF).
- Daily quota numbers, after measuring real cost per lesson.
- Notification method (web push + optional WhatsApp/email reminders).
- UI look and branding.

## 10. Build order (high level; detailed plan follows approval)

1. Skeleton: PWA shell, sign-in, subjects, upload → storage.
2. Ingest + index pipeline (OCR, embeddings, syllabus mapping).
3. Quiz + memory model (FSRS) + readiness %.
4. Audio lesson generation with citations.
5. Video lesson generation (slides + narration → MP4).
6. 24×7 worker scheduling, morning pack, night recap, quotas.
7. Pilot with classmates; measure cost and accuracy; fix.
