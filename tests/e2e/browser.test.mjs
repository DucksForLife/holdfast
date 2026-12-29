// The real pages in real Chrome, on five separate origins. Needs a local build:
//   node scripts/build.mjs --profile local && node --test tests/e2e/browser.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright-core";
import { serveAll } from "../../scripts/serve.mjs";

const { local } = JSON.parse(await readFile(new URL("../../sites.config.json", import.meta.url), "utf8")).profiles;
let browser;
let stop;

/** A fresh visitor on the hub. Page errors fail the test that caused them. */
async function visit(url = local.hub) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.problems = [];
  page.seen = [];
  page.on("pageerror", (e) => page.problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && page.problems.push(m.text()));
  page.on("request", (r) => page.seen.push(r.url()));
  await page.goto(url);
  return page;
}
const phase = (page, text) => page.locator("#plan .outcome strong", { hasText: text }).waitFor({ timeout: 60_000 });

async function holdFirst(page) {
  await page.click("#search");
  await page.locator(".pick").first().click();
  await page.getByRole("button", { name: /^Hold all/ }).click();
  await phase(page, "held for free");
}
async function book(page, failure) {
  if (failure) await page.locator(".rehearse select").selectOption({ label: failure });
  await page.getByRole("button", { name: /^Book all/ }).click();
  await page.locator("dialog .hf-yes").click();
}
const states = (page) => page.locator(".leg .state").allTextContents();

describe("Holdfast in Chrome", { concurrency: 4 }, () => {
  before(async () => {
    // Reuse servers that already run, such as "npm run dev".
    if (!process.env.HOLDFAST_SERVED) stop = await serveAll();
    browser = await chromium.launch({ channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
    await stop?.();
  });

  test("contacts no business before the visitor asks", async () => {
    const page = await visit();
    await page.waitForTimeout(1500);
    assert.deepEqual(page.seen.filter((u) => !u.startsWith(local.hub) && /^http/.test(u)), []);
    assert.deepEqual(page.problems, []);
  });

  test("holds and books three businesses on three other origins", async () => {
    const page = await visit();
    await holdFirst(page);
    assert.deepEqual(await states(page), ["Held", "Held", "Held"]);
    await book(page);
    await phase(page, "Every part is booked");
    assert.deepEqual(await states(page), ["Booked", "Booked", "Booked"]);
    assert.match(await page.locator(".leg").last().textContent(), /Longreach Coaches.*Reference LC-/);
    assert.deepEqual(page.problems, []);
  });

  test("saying no books nothing, and letting go releases", async () => {
    const page = await visit();
    await holdFirst(page);
    await page.getByRole("button", { name: /^Book all/ }).click();
    await page.keyboard.press("Escape");
    assert.deepEqual(await states(page), ["Held", "Held", "Held"]);
    await page.getByRole("button", { name: "Let go" }).click();
    await phase(page, "Nothing is booked");
    assert.deepEqual(await states(page), ["Let go", "Let go", "Let go"]);
  });

  test("the last business refuses, so the first two are undone", async () => {
    const page = await visit();
    await holdFirst(page);
    await book(page, "Longreach Coaches refuses at the last moment");
    await phase(page, "Nothing is booked, nothing to pay");
    assert.deepEqual(await states(page), ["Undone", "Undone", "Refused"]);
  });

  test("a lost reply is settled by asking, and the hall is booked once", async () => {
    const page = await visit();
    await holdFirst(page);
    await book(page, "Foundry Hall books, but its reply is lost");
    await phase(page, "Every part is booked");
    const log = await page.locator(".log ol").textContent();
    assert.match(log, /No reply to "confirm"/);
    assert.match(log, /Status says: confirmed/);
  });

  test("a silent business survives a closed tab, then settles", async () => {
    const page = await visit();
    await holdFirst(page);
    await book(page, "Copper Kettle Kitchen goes silent for 25 seconds");
    await phase(page, "went silent");
    assert.deepEqual(await states(page), ["Booked", "No answer", "Held"]);
    await page.reload(); // The visitor closes the tab and comes back.
    await phase(page, "went silent");
    await page.getByRole("button", { name: "Ask what happened" }).click();
    await page.locator("dialog .hf-yes").click();
    await phase(page, "Every part is booked");
  });

  test("a fourth business joins by its address, and its need can be checked", async () => {
    const page = await visit();
    await page.locator(".chip", { hasText: "Sign language" }).click();
    await page.click("#search");
    await page.locator("#board-note", { hasText: "Nobody on this list can check: sign language" }).waitFor();
    await page.locator(".add summary").click();
    await page.fill("#provider-url", local["signpost-interpreters"]);
    await page.click("#add-provider");
    await page.locator("dialog .hf-yes").click();
    await page.locator("#add-message", { hasText: "joined" }).waitFor();
    await page.click("#search");
    await page.locator(".grid .name", { hasText: "Signpost" }).waitFor();
    assert.doesNotMatch(await page.locator("#board-note").textContent(), /Nobody/);
    await page.locator(".pick").first().click();
    await page.getByRole("button", { name: "Hold all 4 for free" }).click();
    await phase(page, "held for free");
  });

  test("an address without a desk is refused with a reason", async () => {
    const page = await visit();
    await page.locator(".add summary").click();
    await page.fill("#provider-url", local.hub);
    await page.click("#add-provider");
    await page.locator("dialog .hf-yes").click();
    await page.locator("#add-message", { hasText: "no hold desk" }).waitFor();
  });

  test("every live desk passes the desk check", async () => {
    const page = await visit(`${local.hub}lab.html`);
    for (const name of ["Foundry Hall", "Longreach Coaches", "Copper Kettle Kitchen", "Signpost Interpreters"]) {
      await page.locator("#samples").getByRole("button", { name }).click();
      await page.locator("#verdict", { hasText: `${name} keeps all 12 promises` }).waitFor({ timeout: 20_000 });
    }
    assert.deepEqual(page.problems, []);
  });

  test("a site that a desk does not list can ask, but not hold", async () => {
    const page = await visit(local["longreach-coaches"]);
    const answers = await page.evaluate(async (hall) => {
      const { DeskClient } = await import("./holdfast/desk-client.js");
      const desk = new DeskClient({ id: "x", label: "Hall", origin: new URL(hall).origin, desk: `${hall}desk.html` });
      return [await desk.call("describe"), await desk.call("hold", { key: "a".repeat(20) })];
    }, local["foundry-hall"]);
    assert.equal(answers[0].ok, true);
    assert.equal(answers[1].code, "not_allowed");
  });

  test("the business pages work on their own", async () => {
    for (const id of ["foundry-hall", "longreach-coaches", "copper-kettle", "signpost-interpreters"]) {
      const page = await visit(local[id]);
      await page.locator("#offers li").first().waitFor();
      assert.ok(await page.locator("#dates .free").count() > 0, id);
      await page.locator("#assistant-status", { hasText: "key" }).waitFor();
      assert.deepEqual(page.problems, [], id);
    }
  });
});
