import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Upload notes" };

async function Form({ searchParams }: { searchParams: Promise<{ subject?: string }> }) {
  await requireUser();
  const supabase = await createClient();
  const [{ subject }, { data }] = await Promise.all([
    searchParams,
    supabase.from("student_subjects").select("subjects(id, name, sort)"),
  ]);
  type Pick = { subjects: { id: string; name: string; sort: number } | null };
  const subjects = ((data ?? []) as unknown as Pick[])
    .map((p) => p.subjects)
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => a.sort - b.sort);
  return <UploadForm subjects={subjects} defaultSubject={subject} />;
}

export default function UploadPage({ searchParams }: { searchParams: Promise<{ subject?: string }> }) {
  return (
    <>
      <h1 className="mt-8 text-2xl font-bold">Upload notes</h1>
      <p className="mt-1 text-ink-soft">Photos are shrunk on your phone first, so uploads stay light on mobile data.</p>
      <Suspense fallback={<p className="mt-6 text-ink-soft">Loading…</p>}>
        <Form searchParams={searchParams} />
      </Suspense>
    </>
  );
}
