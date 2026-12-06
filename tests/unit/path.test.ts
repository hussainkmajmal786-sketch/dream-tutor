import { describe, expect, it } from "vitest";
import { buildStoragePath } from "@/lib/uploads/path";

describe("buildStoragePath", () => {
  it("puts the file inside the student's own folder with a safe ASCII name", () => {
    const p = buildStoragePath("u", "id", "../../കുറിപ്പ് 1.JPG");
    expect(p).toMatch(/^u\/id\/[a-z0-9-]+\.jpg$/);
    expect(p).not.toContain("..");
  });
  it("keeps readable ASCII parts", () => {
    expect(buildStoragePath("u", "id", "Module 2 - Timers.pdf")).toBe("u/id/module-2-timers.pdf");
  });
  it("falls back to file / bin", () => {
    expect(buildStoragePath("u", "id", "കുറിപ്പ്")).toBe("u/id/file.bin");
    expect(buildStoragePath("u", "id", ".hidden")).toBe("u/id/hidden.bin");
  });
  it("caps the slug length", () => {
    const p = buildStoragePath("u", "id", `${"a".repeat(200)}.png`);
    expect(p).toBe(`u/id/${"a".repeat(60)}.png`);
  });
  it("rejects ids that could escape the folder", () => {
    expect(() => buildStoragePath("u/..", "id", "a.jpg")).toThrow();
    expect(() => buildStoragePath("u", "../x", "a.jpg")).toThrow();
  });
});
