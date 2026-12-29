import assert from "node:assert/strict";
import { test } from "node:test";
import { assess, confirmOrder, findMatches, uncheckedNeeds } from "../src/protocol/coordinator.js";
import { TRIP, firstMatch, held, world } from "./helpers.mjs";

const states = (w) => Object.fromEntries([...w.desks].map(([id, d]) => [id, d.state().at(-1)]));
const all = (state) => ({ "foundry-hall": state, "longreach-coaches": state, "copper-kettle": state });

test("holds and confirms every part", async () => {
  const w = await held();
  assert.equal(w.hub.plan.phase, "held");
  assert.deepEqual(states(w), all("held"));
  await w.hub.confirm();
  assert.equal(w.hub.plan.phase, "confirmed");
  assert.deepEqual(states(w), all("confirmed"));
  assert.equal(w.hub.totalCents, 24000 + 46500 + 38 * 750);
});

test("the part with no undo is confirmed last", async () => {
  const w = await held();
  assert.deepEqual(confirmOrder(w.hub.plan.legs).map((l) => l.desk), ["foundry-hall", "copper-kettle", "longreach-coaches"]);
  assert.equal(assess(w.hub.plan.legs).safe, true);
  assert.equal(assess(w.hub.plan.legs.map((l) => ({ ...l, terms: { undoHours: 0 } }))).safe, false);
});

test("one refused hold releases the others", async () => {
  const w = world();
  w.desks.get("longreach-coaches").fail("hold", "refuse");
  await w.hub.hold(await firstMatch(w.desks), TRIP);
  assert.equal(w.hub.plan.phase, "released");
  assert.equal(w.desks.get("foundry-hall").state().at(-1), "released");
  assert.equal(w.desks.get("copper-kettle").state().at(-1), "released");
});

for (const id of ["foundry-hall", "copper-kettle", "longreach-coaches"]) {
  test(`a refused confirm at ${id} leaves nothing booked`, async () => {
    const w = await held();
    w.desks.get(id).fail("confirm", "refuse");
    await w.hub.confirm();
    assert.equal(w.hub.plan.phase, "undone");
    for (const desk of w.desks.values()) assert.ok(!desk.state().includes("confirmed"), desk.id);
  });

  test(`a lost reply from ${id} is settled by status, not by a second confirm`, async () => {
    const w = await held();
    w.desks.get(id).fail("confirm", "lost-reply");
    await w.hub.confirm();
    assert.equal(w.hub.plan.phase, "confirmed");
    assert.equal(w.desks.get(id).count("confirm"), 1);
    assert.equal(w.desks.get(id).count("status"), 1);
  });

  test(`a lost request to ${id} is sent again only after status says held`, async () => {
    const w = await held();
    w.desks.get(id).fail("confirm", "lost-request");
    await w.hub.confirm();
    assert.equal(w.hub.plan.phase, "confirmed");
    const { calls } = w.desks.get(id);
    assert.deepEqual(calls.slice(-3), ["confirm", "status", "confirm"]);
  });
}

test("silence is reported as unsettled, then settled forward", async () => {
  const w = await held();
  const coach = w.desks.get("longreach-coaches");
  coach.fail("confirm", "lost-reply");
  coach.fail("status", "lost-request", 3);
  await w.hub.confirm();
  assert.equal(w.hub.plan.phase, "unsettled");
  assert.equal(coach.count("confirm"), 1);
  await w.hub.resume();
  assert.equal(w.hub.plan.phase, "confirmed");
  assert.equal(coach.count("confirm"), 1);
});

test("settling goes back when a hold ran out during the silence", async () => {
  const w = await held();
  const coach = w.desks.get("longreach-coaches");
  coach.fail("confirm", "lost-request");
  coach.fail("status", "lost-request", 3);
  await w.hub.confirm();
  w.time.now += 16 * 60_000;
  await w.hub.resume();
  assert.equal(w.hub.plan.phase, "undone");
  for (const desk of w.desks.values()) assert.ok(!desk.state().includes("confirmed"), desk.id);
});

test("a tab closed at any write can be settled from the journal", async () => {
  const total = 6; // three holds, then three confirms
  for (let stop = 1; stop <= total; stop += 1) {
    const w = world();
    const match = await firstMatch(w.desks);
    let writes = 0;
    let dead = false;
    for (const desk of w.desks.values()) {
      const real = desk.call.bind(desk);
      desk.call = (verb, args) => {
        if (dead) return new Promise(() => {});
        if (["hold", "confirm"].includes(verb) && (writes += 1) === stop) {
          dead = true; // The write reaches the desk, and the tab closes before the reply.
          real(verb, args);
          return new Promise(() => {});
        }
        return real(verb, args);
      };
      desk.revive = () => { desk.call = real; };
    }
    void w.hub.hold(match, TRIP).then((plan) => plan.phase === "held" && w.hub.confirm());
    await new Promise((done) => setTimeout(done, 5));
    for (const desk of w.desks.values()) desk.revive();
    const reopened = w.make();
    assert.equal(reopened.restore().phase, "unsettled", `stop ${stop}`);
    await reopened.resume();
    const wanted = stop <= 3 ? "undone" : "confirmed";
    assert.equal(reopened.plan.phase, wanted, `stop ${stop}`);
    const booked = [...w.desks.values()].filter((d) => d.state().includes("confirmed")).length;
    assert.equal(booked, wanted === "confirmed" ? 3 : 0, `stop ${stop}`);
  }
});

test("confirming does not start when a hold is about to run out", async () => {
  const w = await held();
  w.time.now = Math.min(...w.hub.plan.legs.map((l) => l.heldUntil)) - 5000;
  await w.hub.confirm();
  assert.equal(w.hub.plan.phase, "released");
  for (const desk of w.desks.values()) assert.equal(desk.count("confirm"), 0);
});

test("cancelling keeps, and names, the part that has no undo", async () => {
  const w = await held();
  await w.hub.confirm();
  await w.hub.cancel();
  assert.equal(w.hub.plan.phase, "partial");
  assert.deepEqual(w.hub.plan.legs.filter((l) => l.state === "confirmed").map((l) => l.desk), ["longreach-coaches"]);
});

test("a match needs every desk, and unknown needs are named", async () => {
  const cell = (free) => ({ slot: "2027-01-12/am", free, options: [{ offer: "a", priceCents: 1 }] });
  const answer = (desk, free) => ({ desk, label: desk, result: { slots: [cell(free)], terms: {} } });
  assert.equal(findMatches([answer("a", true), answer("b", true)]).matches.length, 1);
  assert.equal(findMatches([answer("a", true), answer("b", false)]).matches.length, 0);
  assert.equal(findMatches([answer("a", true), { desk: "b", label: "b", result: { slots: [], terms: {} } }]).matches.length, 0);
  assert.deepEqual(uncheckedNeeds({ halal: true, vegan: true, signing: false }, [{ understands: ["vegan"] }]), ["halal"]);
});
