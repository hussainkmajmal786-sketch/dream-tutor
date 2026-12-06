"use server";

import { redirect } from "next/navigation";
import { cleanOtp, isValidOtp, normalizeEmail, safeNextPath } from "@/lib/auth-validate";
import { createClient } from "@/lib/supabase/server";

export type LoginState =
  | { step: "email"; error?: string }
  | { step: "code"; email: string; next: string | null; error?: string };

export async function sendCode(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const next = safeNextPath(String(formData.get("next") ?? ""));
  if (!email) return { step: "email", error: "Enter a valid email address." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) {
    const msg = error.status === 429 ? "Too many tries. Wait a minute and try again." : "Couldn't send the code. Try again.";
    return { step: "email", error: msg };
  }
  return { step: "code", email, next };
}

export async function verifyCode(prev: LoginState, formData: FormData): Promise<LoginState> {
  if (prev.step !== "code") return { step: "email" };
  const token = cleanOtp(String(formData.get("code") ?? ""));
  if (!isValidOtp(token)) return { ...prev, error: "The code is 6 digits." };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ email: prev.email, token, type: "email" });
  if (error || !data.user) return { ...prev, error: "That code is wrong or expired. Request a new one." };

  // First sign-in (no subjects yet) → pick subjects; otherwise go where they were headed.
  const { count } = await supabase
    .from("student_subjects")
    .select("subject_id", { count: "exact", head: true });
  redirect(count ? (prev.next ?? "/home") : "/subjects?welcome=1");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
