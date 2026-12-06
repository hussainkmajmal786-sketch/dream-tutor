"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { diffSelection } from "@/lib/subjects";
import { createClient } from "@/lib/supabase/server";

export type SaveSubjectsState = { error?: string };

export async function saveSubjects(_prev: SaveSubjectsState, formData: FormData): Promise<SaveSubjectsState> {
  const user = await requireUser();
  const supabase = await createClient();
  const chosen = formData.getAll("subject").map(String);
  const language = formData.get("language") === "ml-en" ? "ml-en" : "en";
  if (chosen.length === 0) return { error: "Pick at least one subject so lessons can follow your syllabus." };

  const [{ data: all, error: e1 }, { data: picks, error: e2 }] = await Promise.all([
    supabase.from("subjects").select("id"),
    supabase.from("student_subjects").select("subject_id"),
  ]);
  if (e1 || e2) return { error: "Couldn't load your subjects. Check your connection and try again." };

  const { add, remove } = diffSelection(
    (picks ?? []).map((p) => p.subject_id),
    chosen,
    (all ?? []).map((s) => s.id),
  );

  const ops = [];
  if (add.length) ops.push(supabase.from("student_subjects").insert(add.map((subject_id) => ({ user_id: user.id, subject_id }))));
  if (remove.length) ops.push(supabase.from("student_subjects").delete().in("subject_id", remove));
  ops.push(supabase.from("profiles").update({ language_pref: language }).eq("id", user.id));
  const results = await Promise.all(ops);
  if (results.some((r) => r.error)) return { error: "Couldn't save. Check your connection and try again." };

  redirect(formData.get("welcome") ? "/upload" : "/home");
}
