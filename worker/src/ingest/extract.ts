import { PermanentError, type Ocr, type Usage } from "../ai/types";
import { pdfPages, renderPdfPage } from "./pdf";

export type ExtractedPage = {
  pageNo: number;
  text: string;
  source: "pdf_text" | "ocr";
  confidence: number;
  model: string | null;
};

export type ExtractResult = { pages: ExtractedPage[]; usages: Usage[]; deferredFrom?: number };

// A page with less real text than this is treated as scanned and sent to OCR.
const MIN_TEXT_LAYER = 80;

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/**
 * Turns an uploaded file into page texts. Uses a PDF's text layer when present and
 * OCR only where needed, never more than `maxOcrPages` calls. If the budget runs out,
 * returns the pages read so far and `deferredFrom`, the page to resume from later.
 */
export async function extractPages(
  file: { data: Buffer; mimeType: string },
  ocr: Ocr,
  { maxOcrPages, fromPage = 1 }: { maxOcrPages: number; fromPage?: number },
): Promise<ExtractResult> {
  const pages: ExtractedPage[] = [];
  const usages: Usage[] = [];
  let budget = maxOcrPages;

  const ocrOne = async (pageNo: number, img: { data: Buffer; mimeType: string }) => {
    const r = await ocr.ocrPage(img);
    budget--;
    usages.push(r.usage);
    pages.push({ pageNo, text: r.text, source: "ocr", confidence: r.confidence, model: ocr.model });
  };

  if (IMAGE_TYPES.has(file.mimeType)) {
    if (fromPage > 1) return { pages, usages };
    if (budget < 1) return { pages, usages, deferredFrom: 1 };
    await ocrOne(1, file);
    return { pages, usages };
  }

  if (file.mimeType !== "application/pdf") {
    throw new PermanentError("Only photos and PDFs can be read.");
  }

  for (const { pageNo, text } of await pdfPages(file.data)) {
    if (pageNo < fromPage) continue;
    if (text.replace(/\s+/g, "").length >= MIN_TEXT_LAYER) {
      pages.push({ pageNo, text, source: "pdf_text", confidence: 1, model: null });
      continue;
    }
    if (budget < 1) return { pages, usages, deferredFrom: pageNo };
    await ocrOne(pageNo, { data: await renderPdfPage(file.data, pageNo), mimeType: "image/png" });
  }
  return { pages, usages };
}
