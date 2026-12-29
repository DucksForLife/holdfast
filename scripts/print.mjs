// Renders the pages in docs/source to the files that people download.
//   node scripts/print.mjs            (everything that exists)
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => path.join(root, ...parts);
const browser = await chromium.launch({ channel: "chrome" });
const open = async (name, viewport) => {
  const page = await browser.newPage({ viewport });
  await page.goto(pathToFileURL(at("docs", "source", name)).href);
  await page.evaluate(() => document.fonts.ready);
  return page;
};
await Promise.all([
  open("social.html", { width: 1200, height: 630 }).then((page) => page.screenshot({ path: at("src", "hub", "social.png") })),
  ...["holdfast-summary", "holdfast-slides"].filter((name) => existsSync(at("docs", "source", `${name}.html`))).map(async (name) => {
    const page = await open(`${name}.html`, { width: 1920, height: 1080 });
    await page.pdf({ path: at("docs", `${name}.pdf`), printBackground: true, preferCSSPageSize: true, tagged: true });
  }),
]);
await browser.close();
