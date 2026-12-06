"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { KIND_LABEL, type UploadKind } from "@/lib/db-types";
import { formatBytes } from "@/lib/format";
import { createClient } from "@/lib/supabase/browser";
import { compressImage } from "@/lib/uploads/compress";
import { ACCEPT_ATTR, MAX_FILES, validateUploadFile } from "@/lib/uploads/rules";
import { runUploadQueue } from "@/lib/uploads/upload-queue";
import { confirmUpload, createUpload } from "./actions";

type Stage = "ready" | "shrinking" | "uploading" | "done" | "failed" | "invalid";
type Item = {
  key: string;
  file: File;
  stage: Stage;
  message?: string;
  sentBytes?: number;
  // remembered across retries so a retry never creates a second row
  uploadId?: string;
  path?: string;
  contentType?: string;
  stored?: boolean;
};

const STAGE_LABEL: Record<Stage, string> = {
  ready: "Ready",
  shrinking: "Shrinking photo…",
  uploading: "Uploading…",
  done: "Uploaded",
  failed: "Failed",
  invalid: "Can't upload",
};

class FatalUploadError extends Error {}

export function UploadForm({
  subjects,
  defaultSubject,
}: {
  subjects: { id: string; name: string }[];
  defaultSubject?: string;
}) {
  const [subjectId, setSubjectId] = useState(
    subjects.some((s) => s.id === defaultSubject) ? defaultSubject! : (subjects[0]?.id ?? ""),
  );
  const [kind, setKind] = useState<UploadKind>("notes");
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const itemsRef = useRef<Item[]>([]);

  function update(key: string, patch: Partial<Item>) {
    itemsRef.current = itemsRef.current.map((it) => (it.key === key ? { ...it, ...patch } : it));
    setItems(itemsRef.current);
  }

  function onPick(list: FileList | null) {
    if (!list) return;
    const room = MAX_FILES - itemsRef.current.filter((i) => i.stage !== "done").length;
    const picked = Array.from(list).slice(0, Math.max(0, room));
    setNotice(list.length > picked.length ? `You can add up to ${MAX_FILES} files at a time.` : null);
    const added: Item[] = picked.map((file) => {
      const v = validateUploadFile(file);
      return {
        key: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
        file,
        stage: v.ok ? "ready" : "invalid",
        message: v.ok ? undefined : v.reason,
      };
    });
    itemsRef.current = [...itemsRef.current.filter((i) => i.stage !== "done"), ...added];
    setItems(itemsRef.current);
  }

  async function uploadOne(key: string) {
    const supabase = createClient();
    let it = itemsRef.current.find((i) => i.key === key)!;

    if (!it.uploadId) {
      update(key, { stage: "shrinking", message: undefined });
      const file = await compressImage(it.file);
      update(key, { file, sentBytes: file.size });
      it = itemsRef.current.find((i) => i.key === key)!;
      const res = await createUpload({ subjectId, kind, name: file.name, type: file.type, size: file.size });
      if ("error" in res) {
        if (res.fatal) throw new FatalUploadError(res.error);
        throw new Error(res.error);
      }
      update(key, { uploadId: res.uploadId, path: res.path, contentType: res.contentType });
      it = itemsRef.current.find((i) => i.key === key)!;
    }

    if (!it.stored) {
      update(key, { stage: "uploading" });
      const { error } = await supabase.storage
        .from("notes")
        .upload(it.path!, it.file, { contentType: it.contentType, upsert: false });
      // "already exists" means an earlier attempt landed before the connection dropped.
      if (error && !/exists|duplicate/i.test(error.message)) throw new Error("Upload interrupted. Check your connection.");
      update(key, { stored: true });
    }

    const confirmed = await confirmUpload(it.uploadId!, true);
    if (confirmed.error) throw new Error("Couldn't finish the upload.");
    update(key, { stage: "done", message: undefined });
  }

  async function start(keys: string[]) {
    if (!subjectId || keys.length === 0) return;
    setBusy(true);
    await runUploadQueue(
      keys,
      async (key) => {
        try {
          await uploadOne(key);
        } catch (e) {
          // Fatal problems (wrong type, subject not picked) are not worth retrying.
          if (e instanceof FatalUploadError) {
            update(key, { stage: "invalid", message: e.message });
            return;
          }
          throw e;
        }
      },
      {
        concurrency: 2,
        retries: 2,
        onSettled: (r) => {
          if (r.ok) return;
          update(r.id, { stage: "failed", message: r.error });
          const it = itemsRef.current.find((i) => i.key === r.id);
          if (it?.uploadId && !it.stored) {
            // Never stored: close the row so it isn't left pending. A retry starts a fresh one.
            void confirmUpload(it.uploadId, false);
            update(r.id, { uploadId: undefined, path: undefined });
          }
        },
      },
    );
    setBusy(false);
  }

  if (subjects.length === 0) {
    return (
      <p className="sheet mt-6 px-4 py-5">
        Pick your subjects first so your notes are filed in the right place.{" "}
        <Link href="/subjects?welcome=1" className="font-bold underline">
          Pick subjects
        </Link>
      </p>
    );
  }

  const ready = items.filter((i) => i.stage === "ready").map((i) => i.key);
  const failed = items.filter((i) => i.stage === "failed").map((i) => i.key);
  const doneCount = items.filter((i) => i.stage === "done").length;

  return (
    <div className="mt-6 space-y-6">
      <label className="block">
        <span className="font-bold">Subject</span>
        <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className="field mt-2" disabled={busy}>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset disabled={busy}>
        <legend className="font-bold">What is it?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {(Object.keys(KIND_LABEL) as UploadKind[]).map((k) => (
            <label
              key={k}
              className={`cursor-pointer rounded-pill border-2 px-4 py-2 text-sm font-bold has-[:focus-visible]:outline-3 ${
                kind === k ? "border-ink bg-ink text-paper" : "border-ink/25 bg-white"
              }`}
            >
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
              {KIND_LABEL[k]}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="sheet flex min-h-28 cursor-pointer flex-col items-center justify-center border-2 border-dashed border-ink/30 px-4 py-6 text-center has-[:focus-visible]:outline-3">
        <span className="font-bold">Take photos or choose files</span>
        <span className="mt-1 text-sm text-ink-soft">Photos of notes, PDFs or question papers · up to {MAX_FILES} at a time</span>
        <input
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="sr-only"
          disabled={busy}
          onChange={(e) => {
            onPick(e.target.files);
            e.target.value = "";
          }}
        />
      </label>
      {notice && <p className="text-sm text-ink-soft">{notice}</p>}

      {items.length > 0 && (
        <ul className="sheet" aria-live="polite">
          {items.map((it) => (
            <li key={it.key} className="flex items-start justify-between gap-3 border-b border-grid px-4 py-3 last:border-0">
              <div className="min-w-0">
                <p className="truncate font-bold">{it.file.name}</p>
                <p className="text-sm text-ink-soft">
                  {it.sentBytes && it.sentBytes < it.file.size
                    ? formatBytes(it.sentBytes)
                    : formatBytes(it.file.size)}
                  {it.message ? ` · ${it.message}` : ""}
                </p>
              </div>
              <div className="shrink-0 text-right text-sm">
                <span
                  className={
                    it.stage === "done" ? "text-ok" : it.stage === "failed" || it.stage === "invalid" ? "text-bad" : "text-ink-soft"
                  }
                >
                  {STAGE_LABEL[it.stage]}
                </span>
                {it.stage === "failed" && !busy && (
                  <button type="button" onClick={() => start([it.key])} className="ml-2 font-bold underline">
                    Retry
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {doneCount > 0 && !busy && ready.length === 0 && failed.length === 0 && (
        <p className="rounded-md bg-ok/10 px-3 py-2 text-ok" role="status">
          {doneCount} {doneCount === 1 ? "file" : "files"} uploaded. They&rsquo;re private to you and queued for reading.
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary" disabled={busy || ready.length === 0} onClick={() => start(ready)}>
          {busy ? "Uploading…" : ready.length ? `Upload ${ready.length} ${ready.length === 1 ? "file" : "files"}` : "Upload"}
        </button>
        {failed.length > 1 && !busy && (
          <button type="button" className="btn-ghost" onClick={() => start(failed)}>
            Retry all failed
          </button>
        )}
      </div>
    </div>
  );
}
