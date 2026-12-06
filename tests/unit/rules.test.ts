import { describe, expect, it } from "vitest";
import { MAX_FILES, MAX_IMAGE_BYTES, MAX_PDF_BYTES, validateUploadFile } from "@/lib/uploads/rules";

const MiB = 1024 * 1024;

describe("validateUploadFile", () => {
  it("accepts phone photos, HEIC and PDFs within limits", () => {
    expect(validateUploadFile({ name: "p.jpg", type: "image/jpeg", size: 2 * MiB })).toEqual({ ok: true });
    expect(validateUploadFile({ name: "IMG_1.HEIC", type: "image/heic", size: 3 * MiB })).toEqual({ ok: true });
    expect(validateUploadFile({ name: "qp.pdf", type: "application/pdf", size: 24 * MiB })).toEqual({ ok: true });
  });
  it("accepts HEIC with an empty MIME type (some Android browsers) by extension", () => {
    expect(validateUploadFile({ name: "IMG_1.heic", type: "", size: MiB })).toEqual({ ok: true });
  });
  it("rejects oversize files with a reason naming the limit", () => {
    const pdf = validateUploadFile({ name: "big.pdf", type: "application/pdf", size: 26 * MiB });
    expect(pdf).toEqual({ ok: false, reason: "PDF is larger than 25 MB. Split it or upload fewer pages." });
    const img = validateUploadFile({ name: "big.png", type: "image/png", size: MAX_IMAGE_BYTES + 1 });
    expect(img.ok).toBe(false);
  });
  it("rejects unsupported types and empty files", () => {
    expect(validateUploadFile({ name: "virus.exe", type: "application/x-msdownload", size: 10 }).ok).toBe(false);
    expect(validateUploadFile({ name: "lecture.mp4", type: "video/mp4", size: 10 }).ok).toBe(false);
    expect(validateUploadFile({ name: "e.jpg", type: "image/jpeg", size: 0 }).ok).toBe(false);
  });
  it("limits match the plan", () => {
    expect(MAX_FILES).toBe(30);
    expect(MAX_IMAGE_BYTES).toBe(10 * MiB);
    expect(MAX_PDF_BYTES).toBe(25 * MiB);
  });
});
