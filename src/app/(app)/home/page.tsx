import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { KIND_LABEL, type UploadRow } from "@/lib/db-types";
import { formatBytes } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { isInProgress, uploadStatus, type StatusView } from "@/lib/upload-status";
import { AutoRefresh } from "./auto-refresh";

export const metadata: Metadata = { title: "Home" };

const TONE: Record<StatusView["tone"], string> = {
  ok: "text-ok",
  bad: "text-bad",
  busy: "text-ink",
  muted: "text-ink-soft", // ink-faint is under 4.5:1 on paper: too faint for status text
};

async function HomeContent() {
  await requireUser();
  const supabase = await createClient();
  const [{ data: picks }, { data: uploads }] = await Promise.all([
    supabase.from("student_subjects").select("subjects(id, name, sort)"),
    supabase
      .from("uploads")
      .select(
        "id, subject_id, kind, original_name, size_bytes, status, processing, processing_error, page_count, low_confidence, created_at, subjects(name)",
      )
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  type Pick = { subjects: { id: string; name: string; sort: number } | null };
  const subjects = ((picks ?? []) as unknown as Pick[])
    .map((p) => p.subjects)
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => a.sort - b.sort);
  type Recent = UploadRow & { subjects: { name: string } | null };
  const recent = (uploads ?? []) as unknown as Recent[];
  const anyRead = recent.some((u) => u.status === "uploaded" && u.processing === "ready");
  const anyQueued = recent.some(isInProgress);

  return (
    <>
      <section className="mt-8" aria-labelledby="made-for-you">
        <h1 id="made-for-you" className="text-2xl font-bold">
          Made for you
        </h1>
        <div className="sheet mt-3 px-4 py-5">
          {anyRead ? (
            <p>
              Your notes have been read. Audio classes and quizzes will appear here once
              lesson-making is switched on for the pilot.
            </p>
          ) : anyQueued ? (
            <p>
              Your notes are in the queue to be read. Audio classes and quizzes will appear here once lesson-making is
              switched on for the pilot.
            </p>
          ) : (
            <>
              <p className="font-bold">Nothing here yet.</p>
              <p className="mt-1 text-ink-soft">
                Upload a few pages of today&rsquo;s notes and your first lessons will be made from them.
              </p>
              <Link href="/upload" className="btn-primary mt-4">
                Upload notes
              </Link>
            </>
          )}
        </div>
      </section>

      <section className="mt-10" aria-labelledby="my-subjects">
        <div className="flex items-baseline justify-between">
          <h2 id="my-subjects" className="text-lg font-bold">
            My subjects
          </h2>
          <Link href="/subjects" className="text-sm underline underline-offset-4">
            Change
          </Link>
        </div>
        {subjects.length ? (
          <ul className="sheet mt-3">
            {subjects.map((s) => (
              <li key={s.id} className="border-b border-grid px-4 py-3 last:border-0">
                {s.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-ink-soft">
            You haven&rsquo;t picked any subjects. <Link href="/subjects" className="underline">Pick your S4 subjects</Link>{" "}
            so lessons follow your syllabus.
          </p>
        )}
      </section>

      {anyQueued && <AutoRefresh />}
      {recent.length > 0 && (
        <section className="mt-10" aria-labelledby="recent">
          <h2 id="recent" className="text-lg font-bold">
            Recent uploads
          </h2>
          <ul className="sheet mt-3">
            {recent.map((u) => {
              const st = uploadStatus(u);
              return (
                <li key={u.id} className="border-b border-grid px-4 py-3 last:border-0">
                  <p className="truncate font-bold">{u.original_name}</p>
                  <p className="text-sm text-ink-soft">
                    {u.subjects?.name ?? "—"} · {KIND_LABEL[u.kind]} · {formatBytes(u.size_bytes)}
                  </p>
                  <p className={`text-sm ${TONE[st.tone]}`} data-testid="upload-status">
                    {st.label}
                  </p>
                  {st.detail && <p className="text-sm text-ink-soft">{st.detail}</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<p className="mt-8 text-ink-soft">Loading…</p>}>
      <HomeContent />
    </Suspense>
  );
}
