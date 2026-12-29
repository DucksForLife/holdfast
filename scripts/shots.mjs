// Takes the screenshots used in the README, the deck and the submission.
//   node scripts/shots.mjs [folder] [base]    (default base: the local servers)
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const folder = process.argv[2] ?? "docs/images";
const { profiles } = JSON.parse(await readFile(new URL("../sites.config.json", import.meta.url), "utf8"));
const at = profiles[process.argv[3] ?? "local"];
await mkdir(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--lang=en-GB"] });
const open = async (url, size = { width: 1360, height: 850 }) => {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, reducedMotion: "reduce", locale: "en-GB" });
  const page = await context.newPage();
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  return page;
};
const save = (target, name, options = {}) => target.screenshot({ path: `${folder}/${name}.png`, ...options });
const hold = async (page) => {
  await page.click("#search");
  await page.locator(".pick").first().click();
  await page.getByRole("button", { name: /^Hold all/ }).click();
  await page.locator("#plan .outcome strong", { hasText: "held" }).waitFor();
};

await Promise.all([
  (async () => {
    const page = await open(at.hub);
    await save(page, "hub-start");
    await hold(page);
    await save(page.locator("#planner"), "planner-held");
    await save(page.locator(".board-wrap"), "calendars");
    await page.locator(".rehearse select").selectOption({ index: 1 });
    await page.getByRole("button", { name: /^Book all/ }).click();
    await save(page, "dialog");
    await page.locator("dialog .hf-yes").click();
    await page.locator("#plan .outcome strong", { hasText: "nothing to pay" }).waitFor();
    await save(page.locator("#plan"), "plan-undone");
  })(),
  (async () => {
    const page = await open(at.hub);
    await hold(page);
    await page.getByRole("button", { name: /^Book all/ }).click();
    await page.locator("dialog .hf-yes").click();
    await page.locator("#plan .outcome strong", { hasText: "Every part is booked" }).waitFor();
    await save(page.locator("#plan"), "plan-booked");
  })(),
  (async () => {
    const page = await open(at.hub, { width: 390, height: 844 });
    await hold(page);
    await save(page, "hub-mobile", { fullPage: true });
  })(),
  (async () => {
    const page = await open(`${at.hub}lab.html`);
    await page.locator("#samples button").first().click();
    await page.locator("#verdict", { hasText: "keeps all" }).waitFor();
    await save(page, "lab");
  })(),
  ...["foundry-hall", "longreach-coaches", "copper-kettle", "signpost-interpreters"].map(async (id) => {
    const page = await open(at[id]);
    await page.locator("#offers li").first().waitFor();
    await save(page, id);
  }),
]);
await browser.close();
