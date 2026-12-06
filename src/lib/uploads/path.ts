const SAFE_ID = /^[A-Za-z0-9-]+$/;

/**
 * Storage key for an upload: `<userId>/<uploadId>/<slug>.<ext>`.
 * The first folder must be the user's id — storage RLS checks exactly that.
 * The original name (any script) is kept in the uploads row for display only.
 */
export function buildStoragePath(userId: string, uploadId: string, originalName: string): string {
  if (!SAFE_ID.test(userId) || !SAFE_ID.test(uploadId)) throw new Error("Invalid id in storage path");

  const base = originalName.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const hasExt = dot > 0 && dot < base.length - 1;
  const ext = hasExt ? base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
  const stem = hasExt ? base.slice(0, dot) : base;

  const slug =
    stem
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "file";

  return `${userId}/${uploadId}/${slug}.${ext || "bin"}`;
}
