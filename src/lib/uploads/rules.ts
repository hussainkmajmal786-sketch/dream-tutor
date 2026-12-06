const MiB = 1024 * 1024;

export const MAX_FILES = 30;
/** After on-phone compression; also enforced by the storage bucket (25 MB cap). */
export const MAX_IMAGE_BYTES = 10 * MiB;
export const MAX_PDF_BYTES = 25 * MiB;

export const ACCEPTED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
] as const;

/** For the file input's `accept` attribute. */
export const ACCEPT_ATTR = "image/*,application/pdf,.heic,.heif";

const EXT_TYPE: Record<string, (typeof ACCEPTED_TYPES)[number]> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

/** Some Android browsers report HEIC (and occasionally others) with an empty MIME type. */
export function resolveMimeType(name: string, type: string): string {
  if (type) return type;
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_TYPE[ext] ?? "";
}

export type FileInfo = { name: string; type: string; size: number };

export function validateUploadFile(file: FileInfo): { ok: true } | { ok: false; reason: string } {
  const type = resolveMimeType(file.name, file.type);
  if (!(ACCEPTED_TYPES as readonly string[]).includes(type)) {
    return { ok: false, reason: "Only photos (JPG, PNG, WebP, HEIC) and PDFs can be uploaded." };
  }
  if (file.size <= 0) return { ok: false, reason: "This file is empty." };
  if (type === "application/pdf" && file.size > MAX_PDF_BYTES) {
    return { ok: false, reason: "PDF is larger than 25 MB. Split it or upload fewer pages." };
  }
  if (type !== "application/pdf" && file.size > MAX_IMAGE_BYTES) {
    return { ok: false, reason: "Photo is larger than 10 MB. Retake it at a lower resolution." };
  }
  return { ok: true };
}
