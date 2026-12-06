import { describe, expect, it } from "vitest";
import { isInProgress, uploadStatus } from "@/lib/upload-status";

const base = { status: "uploaded" as const, processing: "waiting" as const, page_count: null, low_confidence: false, processing_error: null };

describe("uploadStatus", () => {
  it("shows transfer problems before reading progress", () => {
    expect(uploadStatus({ ...base, status: "pending" }).label).toBe("Not finished");
    expect(uploadStatus({ ...base, status: "failed" })).toMatchObject({ label: "Upload failed", tone: "bad" });
  });

  it.each([
    [{ processing: "waiting" }, "Waiting to be read"],
    [{ processing: "reading" }, "Reading…"],
    [{ processing: "ready", page_count: 1 }, "Read · 1 page"],
    [{ processing: "ready", page_count: 12 }, "Read · 12 pages"],
    [{ processing: "ready", page_count: 3, low_confidence: true }, "Read · 3 pages · some handwriting was hard to read"],
    [{ processing: "deferred", page_count: 60 }, "Will be read after midnight (daily limit)"],
    [{ processing: "failed" }, "Couldn't read this file"],
  ] as const)("%o → %s", (over, label) => {
    expect(uploadStatus({ ...base, ...over }).label).toBe(label);
  });

  it("explains a failure and partial progress", () => {
    expect(uploadStatus({ ...base, processing: "failed", processing_error: "This PDF is password-protected." }).detail).toBe(
      "This PDF is password-protected.",
    );
    expect(uploadStatus({ ...base, processing: "deferred", page_count: 60 }).detail).toBe("60 pages read so far");
    expect(uploadStatus({ ...base, processing: "deferred", page_count: 0 }).detail).toBeUndefined();
  });

  it("only waiting/reading uploads keep the page refreshing", () => {
    expect(isInProgress({ status: "uploaded", processing: "reading" })).toBe(true);
    expect(isInProgress({ status: "uploaded", processing: "deferred" })).toBe(false);
    expect(isInProgress({ status: "pending", processing: "waiting" })).toBe(false);
  });
});
