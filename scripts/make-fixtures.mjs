// Builds small test fixtures for the ingest pipeline. Run: node scripts/make-fixtures.mjs
import { chromium } from "playwright";

const notes = (n) => `
  <h1>Module ${n}: Timers and counters</h1>
  <p>The 8051 has two 16-bit timers, Timer 0 and Timer 1. In mode 1 the timer counts from the
  loaded value up to FFFFh; on overflow TF0 is set and, if enabled, an interrupt is raised.</p>
  <p>Delay = (65536 - initial count) x 1.085 microseconds for an 11.0592 MHz crystal.</p>`;

const browser = await chromium.launch();
const page = await browser.newPage();

// 1) PDF with a real text layer, 2 pages
await page.setContent(`<style>body{font:16px serif;margin:40px}.p{page-break-after:always}</style>
  <div class="p">${notes(2)}</div><div>${notes(3)}</div>`);
await page.pdf({ path: "tests/fixtures/text.pdf", format: "A5", printBackground: true });

// 2) A "photo" of a notes page (PNG), also used to build the scanned PDF
await page.setViewportSize({ width: 600, height: 420 });
await page.setContent(`<body style="margin:0;background:#fffef6;font:22px 'Comic Sans MS',cursive;padding:24px">${notes(4)}</body>`);
await page.screenshot({ path: "tests/fixtures/note.png" });
const png = (await import("node:fs")).readFileSync("tests/fixtures/note.png").toString("base64");

// 3) "Scanned" PDF: 2 pages that are only images (no text layer)
await page.setContent(`<style>body{margin:0}img{width:100%;page-break-after:always;display:block}</style>
  <img src="data:image/png;base64,${png}"><img src="data:image/png;base64,${png}">`);
await page.pdf({ path: "tests/fixtures/scanned.pdf", format: "A5" });

await browser.close();
console.log("fixtures written");
