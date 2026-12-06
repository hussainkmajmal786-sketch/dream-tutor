import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakeOcr } from "../../worker/src/ai/fake";
import { PermanentError } from "../../worker/src/ai/types";
import { extractPages } from "../../worker/src/ingest/extract";
import { renderPdfPage } from "../../worker/src/ingest/pdf";

const fx = (f: string) => readFileSync(join(__dirname, "..", "fixtures", f));
const PDF = "application/pdf";

describe("extractPages", () => {
  it("uses the PDF text layer without any OCR", async () => {
    const ocr = new FakeOcr();
    const r = await extractPages({ data: fx("text.pdf"), mimeType: PDF }, ocr, { maxOcrPages: 10 });
    expect(ocr.calls).toBe(0);
    expect(r.pages.map((p) => [p.pageNo, p.source, p.confidence])).toEqual([
      [1, "pdf_text", 1],
      [2, "pdf_text", 1],
    ]);
    expect(r.pages[0].text).toContain("Module 2: Timers and counters");
    expect(r.deferredFrom).toBeUndefined();
  });

  it("renders and OCRs each scanned page", async () => {
    const seen: string[] = [];
    const ocr = new FakeOcr((img) => {
      seen.push(img.mimeType);
      return { text: "scanned timer notes, read by OCR", confidence: 0.8 };
    });
    const r = await extractPages({ data: fx("scanned.pdf"), mimeType: PDF }, ocr, { maxOcrPages: 10 });
    expect(ocr.calls).toBe(2);
    expect(seen).toEqual(["image/png", "image/png"]);
    expect(r.pages.map((p) => [p.pageNo, p.source, p.model])).toEqual([
      [1, "ocr", "fake"],
      [2, "ocr", "fake"],
    ]);
    expect(r.usages).toHaveLength(2);
  });

  it("stops at the OCR budget and says where to resume", async () => {
    const ocr = new FakeOcr();
    const none = await extractPages({ data: fx("scanned.pdf"), mimeType: PDF }, ocr, { maxOcrPages: 0 });
    expect(none).toMatchObject({ pages: [], deferredFrom: 1 });
    const one = await extractPages({ data: fx("scanned.pdf"), mimeType: PDF }, ocr, { maxOcrPages: 1 });
    expect(one.pages.map((p) => p.pageNo)).toEqual([1]);
    expect(one.deferredFrom).toBe(2);
  });

  it("resumes from a later page", async () => {
    const ocr = new FakeOcr();
    const r = await extractPages({ data: fx("scanned.pdf"), mimeType: PDF }, ocr, { maxOcrPages: 5, fromPage: 2 });
    expect(r.pages.map((p) => p.pageNo)).toEqual([2]);
    expect(ocr.calls).toBe(1);
  });

  it("sends a photo to OCR exactly once, as-is", async () => {
    const ocr = new FakeOcr();
    const r = await extractPages({ data: fx("note.png"), mimeType: "image/png" }, ocr, { maxOcrPages: 5 });
    expect(ocr.calls).toBe(1);
    expect(r.pages).toHaveLength(1);
    expect(r.pages[0]).toMatchObject({ pageNo: 1, source: "ocr", confidence: 0.9 });
  });

  it("a corrupt PDF fails permanently with a readable reason", async () => {
    await expect(
      extractPages({ data: Buffer.from("%PDF-1.4 garbage"), mimeType: PDF }, new FakeOcr(), { maxOcrPages: 5 }),
    ).rejects.toThrow(PermanentError);
  });

  it("rejects unsupported file types", async () => {
    await expect(
      extractPages({ data: Buffer.from("x"), mimeType: "video/mp4" }, new FakeOcr(), { maxOcrPages: 5 }),
    ).rejects.toThrow(PermanentError);
  });
});

describe("renderPdfPage", () => {
  it("renders one page to PNG", async () => {
    const png = await renderPdfPage(fx("scanned.pdf"), 2);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
  });
});
