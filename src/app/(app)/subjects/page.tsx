import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import type { Subject } from "@/lib/db-types";
import { createClient } from "@/lib/supabase/server";
import { SubjectPicker } from "./subject-picker";

export const metadata: Metadata = { title: "Subjects" };

async function Picker({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const user = await requireUser();
  const supabase = await createClient();
  const [{ welcome }, { data: subjects }, { data: picks }, { data: profile }] = await Promise.all([
    searchParams,
    supabase.from("subjects").select("id, code, name, verified, sort").order("sort"),
    supabase.from("student_subjects").select("subject_id"),
    supabase.from("profiles").select("language_pref").eq("id", user.id).maybeSingle(),
  ]);

  return (
    <>
      {welcome && (
        <p className="mt-6 text-lg">
          Welcome. Tick the subjects you&rsquo;re taking this semester — you can change them any time.
        </p>
      )}
      <SubjectPicker
        subjects={(subjects ?? []) as Subject[]}
        picked={(picks ?? []).map((p) => p.subject_id)}
        language={profile?.language_pref === "ml-en" ? "ml-en" : "en"}
        welcome={Boolean(welcome)}
      />
    </>
  );
}

export default function SubjectsPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  return (
    <>
      <h1 className="mt-8 text-2xl font-bold">Subjects</h1>
      <Suspense fallback={<p className="mt-6 text-ink-soft">Loading subjects…</p>}>
        <Picker searchParams={searchParams} />
      </Suspense>
    </>
  );
}
