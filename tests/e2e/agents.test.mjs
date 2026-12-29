// The agent path, end to end: the published networks run in Chrome, and a script stands in
// for the model. It shows that the agents can reach the tools, that each write asks the
// visitor, and that the visitor's key goes only to the model router.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright-core";
import { serveAll } from "../../scripts/serve.mjs";

const { local } = JSON.parse(await readFile(new URL("../../sites.config.json", import.meta.url), "utf8")).profiles;
const KEY = "test-key-that-is-not-real-0123456789";
let browser;
let stop;

const sse = (delta, finish) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "scripted", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;
const say = (content) => sse({ role: "assistant", content }, "stop");
const use = (name, args) => sse({ role: "assistant", tool_calls: [{ index: 0, id: `call_${name}_${Math.random().toString(36).slice(2)}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls");
const textOf = (m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));

/** Plays each agent from its instructions and the last tool result. */
function model(body, script) {
  const system = body.messages.filter((m) => m.role === "system").map(textOf).join("\n");
  const agent = system.includes("You close plans") ? "closer" : system.includes("You are the planner") ? "planner" : "partner";
  const lastUser = body.messages.findLastIndex((m) => m.role === "user");
  const results = body.messages.slice(lastUser + 1).filter((m) => m.role === "tool").map(textOf);
  return script[agent](results, body);
}

async function chat(script) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.keyWentTo = new Set();
  page.offered = {};
  page.on("request", (r) => {
    // On localhost only, the runtime also keeps the key in a cookie of the page's own host
    // (spec section 4, "Reference storage"). Look everywhere else, and at every other host.
    const headers = { ...r.headers() };
    if (r.url().startsWith(local.hub)) delete headers.cookie;
    const where = `${r.url()} ${JSON.stringify(headers)} ${r.postData() ?? ""}`;
    if (where.includes(KEY)) page.keyWentTo.add(new URL(r.url()).origin);
  });
  await page.route("https://api.otari.ai/**", async (route) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (route.request().method() !== "POST") return route.fulfill({ status: 200, headers: cors, json: { data: [] } });
    return route.fulfill({ status: 200, headers: { ...cors, "Content-Type": "text/event-stream" }, body: model(route.request().postDataJSON(), script) });
  });
  await page.goto(local.hub);
  await page.locator("#assistant-status", { hasText: "key" }).waitFor();
  const settings = page.locator("[data-ns-slot=settings]");
  if (!(await settings.locator("input[type=password]").first().isVisible())) await settings.locator("summary").first().click();
  await settings.locator("input[type=password]").first().fill(KEY);
  await settings.getByRole("button", { name: /Save and start/i }).click();
  await page.locator("#assistant-status", { hasText: "Connected" }).waitFor();
  return page;
}
async function send(page, text) {
  await page.fill("#ns-input", text);
  await page.press("#ns-input", "Enter");
}
const agree = async (page, title) => {
  await page.locator("dialog h2", { hasText: title }).waitFor({ timeout: 20_000 });
  await page.locator("dialog .hf-yes").click();
};
const dates = async (page) => page.evaluate(async () => {
  const { App } = await import("./app.js");
  return { from: App.page.brief.from, to: App.page.brief.to };
});

describe("Holdfast's agents", { concurrency: 3 }, () => {
  before(async () => {
    if (!process.env.HOLDFAST_SERVED) stop = await serveAll();
    browser = await chromium.launch({ channel: "chrome" });
  });
  after(async () => {
    await browser?.close();
    await stop?.();
  });

  test("two agents search, hold and book, and each step asks first", async () => {
    let brief;
    const page = await chat({
      planner(results) {
        if (results.length === 0) return use("website_search_dates", { ...brief, party: 38, needs: ["stepFree", "vegan"] });
        if (results.length === 1) return use("website_hold_plan", { slot: results[0].match(/\d{4}-\d\d-\d\d\/[ap]m/)[0] });
        if (results.length === 2) return use("holdfast_closer", { request: "Book the held plan." });
        return say(results[2].includes("Every part is booked") || results[2].includes("BOOKED") ? "All three are booked." : `Not booked: ${results[2]}`);
      },
      closer(results) {
        if (results.length === 0) return use("website_get_workbench", {});
        if (results.length === 1) return use("website_confirm_plan", { totalCents: Number(results[0].match(/total_cents\\?":\s*(\d+)/)[1]) });
        return say(/Every part is booked/.test(results[1]) ? "BOOKED" : results[1]);
      },
    });
    brief = await dates(page);
    await send(page, "Book us a day out for 38, step-free, vegan lunch.");
    await agree(page, "Ask these 3 businesses?");
    await agree(page, /^Hold /);
    await agree(page, /^Book all 3/);
    await page.locator("#ns-msgs", { hasText: "All three are booked." }).waitFor({ timeout: 20_000 });
    assert.deepEqual(await page.locator(".leg .state").allTextContents(), ["Booked", "Booked", "Booked"]);
    assert.deepEqual([...page.keyWentTo], ["https://api.otari.ai"]);
  });

  test("when the visitor says no to contact, no business hears anything", async () => {
    let brief;
    const page = await chat({
      planner: (results) => (results.length ? say(results[0].includes("Nothing was sent") ? "Nothing was sent." : results[0]) : use("website_search_dates", { ...brief, party: 38 })),
    });
    brief = await dates(page);
    const asked = [];
    page.on("request", (r) => /127\.0\.0\.1:410/.test(r.url()) && asked.push(r.url()));
    await send(page, "When could we go?");
    await page.locator("dialog h2").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("#ns-msgs", { hasText: "Nothing was sent." }).waitFor();
    assert.deepEqual(asked, []);
  });

  test("the hall's own agent answers from its own site, after a consent card", async () => {
    let sentToPartner = "";
    const page = await chat({
      planner: (results) => (results.length ? say(`The hall says: ${results[0].includes("LOOP-YES") ? "yes, on the Casting Floor." : results[0]}`) : use("foundry_hall", { request: "Is there a hearing loop?" })),
      partner(results, body) {
        sentToPartner = JSON.stringify(body.messages);
        if (!results.length) return use("website_get_offers", {});
        return say(/Hearing loop/.test(results[0]) ? "LOOP-YES" : results[0]);
      },
    });
    await send(page, "SECRET-CHAT-WORD Does the hall have a hearing loop?");
    const card = page.locator("#ns-msgs .ns-consent");
    await card.waitFor();
    assert.match(await card.textContent(), /Foundry Hall/);
    await card.getByRole("button", { name: /^Allow/ }).first().click();
    await page.locator("#ns-msgs", { hasText: "yes, on the Casting Floor." }).waitFor({ timeout: 20_000 });
    assert.doesNotMatch(sentToPartner, /SECRET-CHAT-WORD/);
    assert.deepEqual([...page.keyWentTo], ["https://api.otari.ai"]);
  });
});
