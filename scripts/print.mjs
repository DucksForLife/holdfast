// Renders docs/source to the files that people download:
// the link preview image, the slides and the two-page summary.
//   node scripts/print.mjs [folder]     (a folder also gets each page as a PNG, to look at)
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => path.join(root, ...parts);
const source = pathToFileURL(at("docs", "source", "/")).href;
const look = process.argv[2];
if (look) await mkdir(look, { recursive: true });

const FACES = `
@font-face { font-family: "Bricolage Grotesque"; src: url("../../src/fonts/bricolage.woff2"); font-weight: 200 800; }
@font-face { font-family: "Atkinson Hyperlegible Next"; src: url("../../src/fonts/atkinson.woff2"); font-weight: 200 800; }
@page { size: 1920px 1080px; margin: 0; }
body { margin: 0; }
section { break-after: page; }
section:last-of-type { break-after: auto; }`;

const browser = await chromium.launch({ channel: "chrome" });

async function slides() {
  const order = JSON.parse(await readFile(at("docs", "source", "slides", "order.json"), "utf8"));
  const parts = await Promise.all(order.map((id) => readFile(at("docs", "source", "slides", `${id}.html`), "utf8")));
  const height = async (name) => {
    const png = await readFile(at("docs", "images", `${name}.png`));
    return Math.round((1664 * png.readUInt32BE(20)) / png.readUInt32BE(16));
  };
  let html = parts.join("\n");
  for (const [mark, name, h] of html.matchAll(/\{\{([\w-]+?)(\.h)?\}\}/g)) {
    html = html.replace(mark, h ? await height(name) : `../images/${name}.png`);
  }
  const css = await readFile(at("docs", "source", "deck.css"), "utf8");
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  // A real file address, so that the fonts and images load.
  await page.route(`${source}slides.html`, (route) => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Holdfast: book all of it, or none of it</title><style>${FACES}${css}</style>${html}</html>`,
  }));
  await page.goto(`${source}slides.html`);
  await page.evaluate(() => document.fonts.ready);
  // Nothing may leave its slide or run into the footer.
  const spills = await page.evaluate(() => [...document.querySelectorAll("section")].flatMap((slide) => {
    const box = slide.getBoundingClientRect();
    return [...slide.querySelectorAll("h1,h2,p,img")].filter((n) => !n.closest(".foot,.lanes")).filter((n) => {
      const r = n.getBoundingClientRect();
      return r.right > box.right - 100 || r.bottom > box.bottom - 100;
    }).map((n) => `${slide.id}: ${n.textContent.slice(0, 50) || n.alt}`);
  }));
  if (spills.length) console.log(`Too close to an edge:\n${spills.join("\n")}`);
  await page.pdf({ path: at("docs", "holdfast-slides.pdf"), printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
  if (look) for (const id of order) await page.locator(`section#${id}`).screenshot({ path: path.join(look, `slide-${id}.png`) });
}

async function summary() {
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
  await page.goto(`${source}summary.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: at("docs", "holdfast-summary.pdf"), printBackground: true, preferCSSPageSize: true, tagged: true });
  if (look) await page.screenshot({ path: path.join(look, "summary.png"), fullPage: true });
}

async function social() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(`${source}social.html`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: at("src", "hub", "social.png") });
}

const results = await Promise.allSettled([slides(), summary(), social()]);
await browser.close();
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
