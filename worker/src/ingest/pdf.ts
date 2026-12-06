import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { extractText, getDocumentProxy } from "unpdf";
import { PermanentError } from "../ai/types";

const run = promisify(execFile);

/** Text layer of every page (empty string for scanned pages). */
export async function pdfPages(buf: Buffer): Promise<{ pageNo: number; text: string }[]> {
  let texts: string[];
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    ({ text: texts } = await extractText(pdf, { mergePages: false }));
  } catch (e) {
    const msg = (e as Error).message ?? "";
    throw new PermanentError(
      /password/i.test(msg)
        ? "This PDF is password-protected. Remove the password and upload it again."
        : "This PDF couldn't be opened. It may be damaged — try exporting it again.",
    );
  }
  return texts.map((text, i) => ({ pageNo: i + 1, text }));
}

/** Renders one PDF page to PNG with poppler's pdftoppm (installed in the worker image). */
export async function renderPdfPage(buf: Buffer, pageNo: number, dpi = 150): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "dt-pdf-"));
  try {
    const src = join(dir, "in.pdf");
    await writeFile(src, buf);
    const out = join(dir, "page");
    await run("pdftoppm", ["-f", String(pageNo), "-l", String(pageNo), "-r", String(dpi), "-png", "-singlefile", src, out], {
      timeout: 60_000,
    });
    return await readFile(`${out}.png`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
