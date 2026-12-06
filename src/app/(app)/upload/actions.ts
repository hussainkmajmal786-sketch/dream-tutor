"use server";

import { requireUser } from "@/lib/auth";
import type { UploadKind } from "@/lib/db-types";
import { buildStoragePath } from "@/lib/uploads/path";
import { resolveMimeType, validateUploadFile } from "@/lib/uploads/rules";
import { createClient } from "@/lib/supabase/server";

const KINDS: UploadKind[] = ["notes", "question_paper", "reference"];

export type CreateUploadInput = { subjectId: string; kind: UploadKind; name: string; type: string; size: number };
export type CreateUploadResult = { uploadId: string; path: string; contentType: string } | { error: string; fatal: boolean };

/** Registers a pending upload row and returns where in storage the file must go. */
export async function createUpload(input: CreateUploadInput): Promise<CreateUploadResult> {
  const user = await requireUser();
  if (!KINDS.includes(input.kind)) return { error: "Pick what kind of material this is.", fatal: true };
  const check = validateUploadFile(input);
  if (!check.ok) return { error: check.reason, fatal: true };

  const uploadId = crypto.randomUUID();
  const path = buildStoragePath(user.id, uploadId, input.name);
  const contentType = resolveMimeType(input.name, input.type);
  const supabase = await createClient();
  const { error } = await supabase.from("uploads").insert({
    id: uploadId,
    user_id: user.id,
    subject_id: input.subjectId,
    kind: input.kind,
    storage_path: path,
    original_name: input.name.slice(0, 200),
    mime_type: contentType,
    size_bytes: input.size,
  });
  if (error) {
    // RLS rejects subjects the student hasn't picked (42501).
    if (error.code === "42501") return { error: "Add this subject on the Subjects page first.", fatal: true };
    return { error: "Couldn't start the upload. Check your connection.", fatal: false };
  }
  return { uploadId, path, contentType };
}

/** Marks the upload finished (queues it for reading) or failed. */
export async function confirmUpload(uploadId: string, ok: boolean): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_upload", { p_upload_id: uploadId, p_ok: ok });
  return error ? { error: error.message } : {};
}
