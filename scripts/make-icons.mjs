// Renders the app icons from one SVG. Run: node scripts/make-icons.mjs
import { chromium } from "playwright";

// Crescent moon (highlighter yellow) over a ruled page line, on navy ink.
const svg = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="#1b2a4a"/>
  <g transform="translate(256 256) scale(${1 - pad}) translate(-256 -256)">
    <path d="M300 112a150 150 0 1 0 104 258A126 126 0 0 1 300 112z" fill="#f2dc4b"/>
    <rect x="132" y="404" width="248" height="14" rx="7" fill="#eef2f7" opacity=".9"/>
  </g>
</svg>`;

const out = [
  ["public/icons/icon-512.png", 512, 0],
  ["public/icons/icon-192.png", 192, 0],
  ["public/icons/icon-maskable-512.png", 512, 0.2], // keep art inside the maskable safe zone
  ["public/icons/apple-touch-icon.png", 180, 0.08],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [file, size, pad] of out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<style>html,body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${svg(pad)}`,
  );
  await page.screenshot({ path: file, omitBackground: false });
}
await browser.close();
console.log("icons written");
