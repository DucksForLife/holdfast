import { Coordinator, MemoryJournal, findMatches } from "../src/protocol/coordinator.js";
import { HoldDesk, MemoryStore } from "../src/protocol/desk.js";
import { addDays } from "../src/protocol/slots.js";
import { business as hall } from "../src/providers/foundry-hall/business.js";
import { business as coaches } from "../src/providers/longreach-coaches/business.js";
import { business as kitchen } from "../src/providers/copper-kettle/business.js";

export const HUB = "https://hub.example";
export const FROM = "2027-01-11";
export const TRIP = { party: 38, needs: { stepFree: true, vegan: true, nutFree: true } };

/** A desk behind a connection that can lose messages, as the real one can. */
export class FakeWire {
  constructor(desk, origin) {
    Object.assign(this, { desk, origin, id: desk.business.id, label: desk.business.name, calls: [], faults: [] });
  }
  /** mode: "lost-request", "lost-reply" or "refuse", for the next call of that verb. */
  fail(verb, mode, times = 1) { this.faults.push({ verb, mode, times }); }
  async call(verb, args) {
    this.calls.push(verb);
    const fault = this.faults.find((f) => f.verb === verb && f.times > 0);
    if (fault) fault.times -= 1;
    if (fault?.mode === "lost-request") throw new Error("no reply");
    if (fault?.mode === "refuse") return { ok: false, code: "not_free", reason: "double-booked" };
    const result = this.desk.handle(verb, structuredClone(args), HUB);
    if (fault?.mode === "lost-reply") throw new Error("no reply");
    return result;
  }
  count(verb) { return this.calls.filter((c) => c === verb).length; }
  state() { return this.desk.store.all().map((r) => r.state); }
}

export function world({ businesses = [hall, coaches, kitchen] } = {}) {
  const time = { now: Date.parse("2027-01-04T10:00:00") };
  const now = () => time.now;
  const desks = new Map(businesses.map((b) => {
    const business = { ...b, today: () => "2027-01-04" };
    return [b.id, new FakeWire(new HoldDesk(business, { store: new MemoryStore(), now }), `https://${b.id}.example`)];
  }));
  const journal = new MemoryJournal();
  const make = () => new Coordinator(desks, { journal, now, sleep: async () => {} });
  return { time, desks, journal, hub: make(), make };
}

export async function firstMatch(desks, trip = TRIP) {
  const answers = await Promise.all([...desks.values()].map(async (d) => ({
    desk: d.id, label: d.label, result: await d.call("query", { from: FROM, to: addDays(FROM, 13), ...trip }),
  })));
  return findMatches(answers).matches[0];
}

export async function held(w = world()) {
  await w.hub.hold(await firstMatch(w.desks), TRIP);
  return w;
}
