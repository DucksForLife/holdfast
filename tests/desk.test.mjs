import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { checkDesk } from "../src/protocol/checks.js";
import { HoldDesk } from "../src/protocol/desk.js";

const folder = new URL("../src/providers/", import.meta.url);
const ids = readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const load = async (id) => (await import(new URL(`${id}/business.js`, folder))).business;

for (const id of ids) {
  test(`${id} passes every desk check`, async () => {
    const desk = new HoldDesk(await load(id));
    const report = await checkDesk({ call: async (verb, args) => desk.handle(verb, args) });
    assert.deepEqual(report.results.filter((r) => r.status !== "pass"), []);
  });
}

async function heldDesk(id = "foundry-hall") {
  const time = { now: Date.parse("2027-01-04T10:00:00") };
  const desk = new HoldDesk({ ...(await load(id)), today: () => "2027-01-04" }, { now: () => time.now });
  const { slots } = desk.handle("query", { from: "2027-01-11", to: "2027-01-24", party: 38 });
  const free = slots.find((s) => s.free);
  const args = { key: "k".repeat(20), slot: free.slot, offer: free.options[0].offer, party: 38 };
  return { time, desk, args, held: desk.handle("hold", args, "https://a.example") };
}

test("a hold expires by itself and frees the slot", async () => {
  const { time, desk, args, held } = await heldDesk();
  time.now = held.heldUntil - 1;
  assert.equal(desk.handle("status", args, "https://a.example").state, "held");
  time.now = held.heldUntil;
  assert.equal(desk.handle("confirm", { ...args, priceCents: held.priceCents }, "https://a.example").code, "expired");
  assert.equal(desk.handle("hold", { ...args, key: "z".repeat(20) }, "https://b.example").ok, true);
});

test("one caller cannot see or change another caller's hold", async () => {
  const { desk, args, held } = await heldDesk();
  assert.equal(desk.handle("status", args, "https://evil.example").state, "none");
  assert.equal(desk.handle("release", args, "https://evil.example").ok, false);
  assert.equal(desk.handle("confirm", { ...args, priceCents: held.priceCents }, "https://evil.example").ok, false);
  assert.equal(desk.handle("hold", args, "https://evil.example").ok, false);
  assert.equal(desk.handle("status", args, "https://a.example").state, "held");
});

test("undo stops exactly at its published time", async () => {
  const { time, desk, args, held } = await heldDesk();
  const booked = desk.handle("confirm", { ...args, priceCents: held.priceCents }, "https://a.example");
  assert.equal(booked.undoUntil - time.now, 48 * 3_600_000);
  time.now = booked.undoUntil;
  assert.equal(desk.handle("undo", args, "https://a.example").code, "too_late");
  time.now -= 1;
  assert.equal(desk.handle("undo", args, "https://a.example").state, "undone");
});

test("bad input is refused, not thrown", async () => {
  const { desk } = await heldDesk();
  for (const [verb, args] of [["buy", {}], ["hold", null], ["hold", {}], ["query", { from: "2027-02-30", to: "2027-03-01", party: 3 }],
    ["query", { from: "2027-01-10", to: "2027-01-11", party: 0 }], ["constructor", {}], ["store", {}]]) {
    assert.equal(desk.handle(verb, args).ok, false, verb);
  }
});
