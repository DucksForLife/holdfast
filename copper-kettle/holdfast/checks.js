// The desk check: does a desk keep the promises that Holdfast relies on?
//
// It works on anything with call(verb, args), so the same checks run in the browser
// against a live desk page, and in Node against a HoldDesk. It makes real holds and one
// real booking, then undoes them, so point it at a desk that expects tests.

import { addDays, isoDate } from "./slots.js";

const key = () => globalThis.crypto.randomUUID();
const expect = (truth, message) => { if (!truth) throw new Error(message); };

export const CHECKS = [
  { id: "D1", title: "Describes itself", why: "A hub must know the terms before it asks for anything." },
  { id: "D2", title: "Answers a query for every slot", why: "A missing slot looks the same as a full one." },
  { id: "D3", title: "Gives a reason when a slot is not free", why: "People and agents need to know what to change." },
  { id: "D4", title: "Holds a free slot with an end time", why: "A hold that never ends is a booking." },
  { id: "D5", title: "Same key, same answer", why: "A lost reply must not become a second hold." },
  { id: "D6", title: "Keeps the slot from others while held", why: "Otherwise a hold promises nothing." },
  { id: "D7", title: "Status is truthful and changes nothing", why: "It is how a hub settles a lost reply." },
  { id: "D8", title: "Refuses a confirm at another price", why: "The visitor agreed to one price." },
  { id: "D9", title: "Confirming twice books once", why: "The most expensive mistake a hub could make." },
  { id: "D10", title: "Undo follows the terms it published", why: "All-or-nothing depends on it." },
  { id: "D11", title: "Releasing frees the slot at once", why: "Unused holds must not block other people." },
  { id: "D12", title: "Refuses an unknown key", why: "Success for a booking that does not exist hides mistakes." },
];

export async function checkDesk(desk, { onResult = () => {}, from = addDays(isoDate(), 40), party = 12 } = {}) {
  const c = {};
  const call = (verb, args) => desk.call(verb, args);
  const steps = {
    async D1() {
      c.about = await call("describe");
      expect(c.about.ok && c.about.holdfast, "describe did not return a holdfast version.");
      expect(c.about.terms?.holdMinutes > 0, "terms.holdMinutes must be above 0.");
      expect(Number.isFinite(c.about.terms?.undoHours), "terms.undoHours must be a number. Use 0 when there is no undo.");
      return `${c.about.name}, holds ${c.about.terms.holdMinutes} min, undo ${c.about.terms.undoHours} h`;
    },
    async D2() {
      c.query = { from, to: addDays(from, 13), party, needs: {} };
      c.found = await call("query", c.query);
      expect(c.found.ok && c.found.slots?.length === 28, `14 days are 28 slots, but it returned ${c.found.slots?.length ?? 0}.`);
      c.free = c.found.slots.filter((s) => s.free);
      expect(c.free.length, "No slot is free in the test window, so holds cannot be tested.");
      return `${c.free.length} of 28 slots free`;
    },
    async D3() {
      const silent = c.found.slots.find((s) => !s.free && !s.reason);
      expect(!silent, `${silent?.slot} is not free and gives no reason.`);
      return "Every busy slot says why";
    },
    async D4() {
      const { slot, options } = c.free[0];
      c.hold = { key: key(), slot, offer: options[0].offer, party, needs: {} };
      c.held = await call("hold", c.hold);
      expect(c.held.ok && c.held.state === "held", c.held.reason ?? "It did not hold the slot.");
      expect(c.held.heldUntil > Date.now(), "heldUntil must be in the future.");
      expect(c.held.priceCents === options[0].priceCents, "The held price differs from the quoted price.");
      return `Held ${slot} until ${new Date(c.held.heldUntil).toLocaleTimeString("en-GB")}`;
    },
    async D5() {
      const again = await call("hold", c.hold);
      expect(again.ok && again.state === "held" && again.heldUntil === c.held.heldUntil, "The second identical hold gave another answer.");
      const other = await call("hold", { ...c.hold, party: party + 1 });
      expect(!other.ok, "It accepted the same key for a different request.");
      return "Same request repeated safely, reused key refused";
    },
    async D6() {
      const rival = await call("hold", { ...c.hold, key: key() });
      if (rival.ok) {
        await call("release", { key: rival.key });
        expect(c.about.shared || c.found.shared, "Two different keys hold the same offer in the same slot.");
        return "This desk serves several groups in one slot, and says so";
      }
      return `A second group is refused: ${rival.reason}`;
    },
    async D7() {
      const one = await call("status", { key: c.hold.key });
      const two = await call("status", { key: c.hold.key });
      expect(one.state === "held" && two.state === "held", "status does not report the hold.");
      const none = await call("status", { key: key() });
      expect(none.ok && none.state === "none", 'status of an unknown key must be ok with state "none".');
      return "Reports held, and none for an unknown key";
    },
    async D8() {
      const wrong = await call("confirm", { key: c.hold.key, priceCents: c.held.priceCents + 1 });
      expect(!wrong.ok, "It confirmed at a price nobody agreed to.");
      expect((await call("status", { key: c.hold.key })).state === "held", "The refused confirm changed the hold.");
      return "Refused, and the hold is intact";
    },
    async D9() {
      const args = { key: c.hold.key, priceCents: c.held.priceCents };
      const one = await call("confirm", args);
      const two = await call("confirm", args);
      expect(one.ok && one.state === "confirmed" && one.reference, one.reason ?? "It did not confirm with a reference.");
      expect(two.ok && two.reference === one.reference, "The second confirm made another booking.");
      return `One booking, reference ${one.reference}`;
    },
    async D10() {
      const undone = await call("undo", { key: c.hold.key });
      if (c.about.terms.undoHours > 0) {
        expect(undone.ok && undone.state === "undone", undone.reason ?? "It did not undo inside its own undo time.");
        return "Undone for free, as published";
      }
      expect(!undone.ok, "It publishes no undo, but it undid the booking.");
      return "Publishes no undo, and refuses one";
    },
    async D11() {
      const next = c.free[1] ?? c.free[0];
      const args = { key: key(), slot: next.slot, offer: next.options[0].offer, party, needs: {} };
      expect((await call("hold", args)).ok, "It did not hold a second free slot.");
      expect((await call("release", { key: args.key })).ok, "It did not release its own hold.");
      const again = await call("hold", { ...args, key: args.key.split("").reverse().join("") });
      expect(again.ok, "The slot was still blocked after the release.");
      await call("release", { key: again.key });
      return "Free again right away";
    },
    async D12() {
      const wrong = await call("confirm", { key: key(), priceCents: 100 });
      expect(!wrong.ok, "It confirmed a key it never held.");
      return "Refused";
    },
  };

  const results = [];
  const needed = { D3: "found", D4: "free", D5: "held", D6: "held", D7: "held", D8: "held", D9: "held", D10: "held", D11: "free" };
  for (const check of CHECKS) {
    let result;
    if (needed[check.id] && !c[needed[check.id]]) {
      result = { ...check, status: "skipped", detail: "An earlier check failed." };
    } else {
      try {
        result = { ...check, status: "pass", detail: await steps[check.id]() };
      } catch (error) {
        result = { ...check, status: "fail", detail: error.message };
      }
    }
    results.push(result);
    onResult(result);
  }
  return { ok: results.every((r) => r.status === "pass"), results };
}
