import type { UploadProcessing, UploadRow } from "./db-types";

export type StatusView = { label: string; tone: "ok" | "bad" | "busy" | "muted"; detail?: string };

const pages = (n: number) => `${n} page${n === 1 ? "" : "s"}`;

/** What a student sees for one upload: transfer state first, then reading progress. */
export function uploadStatus(
  u: Pick<UploadRow, "status" | "processing" | "page_count" | "low_confidence" | "processing_error">,
): StatusView {
  if (u.status === "pending") return { label: "Not finished", tone: "muted" };
  if (u.status === "failed") return { label: "Upload failed", tone: "bad" };
  const n = u.page_count ?? 0;
  switch (u.processing) {
    case "waiting":
      return { label: "Waiting to be read", tone: "busy" };
    case "reading":
      return { label: "Reading…", tone: "busy" };
    case "ready":
      return {
        label: `Read · ${pages(n)}${u.low_confidence ? " · some handwriting was hard to read" : ""}`,
        tone: "ok",
      };
    case "deferred":
      return {
        label: "Will be read after midnight (daily limit)",
        tone: "muted",
        detail: n ? `${pages(n)} read so far` : undefined,
      };
    case "failed":
      return { label: "Couldn't read this file", tone: "bad", detail: u.processing_error ?? undefined };
  }
}

/** Uploads whose status can still change without the student doing anything. */
export const isInProgress = (u: { status: UploadRow["status"]; processing: UploadProcessing }) =>
  u.status === "uploaded" && (u.processing === "waiting" || u.processing === "reading");
