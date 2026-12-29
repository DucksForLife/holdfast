// Turns a short config into the "business" a HoldDesk needs. The calendars are made up,
// but fixed: the same date always gives the same answer.

import { addDays, hash, isoDate, parseSlot, weekday } from "../protocol/slots.js";

export const NEEDS = {
  stepFree: "Step-free access",
  vegan: "Vegan",
  nutFree: "Nut-free",
  halal: "Halal",
  signing: "Sign language",
};

const DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export function makeBusiness(config) {
  const { offers, understands, closedDays = [0], busyPercent = 40, minNoticeDays = 3 } = config;
  return {
    ...config,
    today: () => isoDate(),
    options({ slot, party, needs }) {
      const { date } = parseSlot(slot);
      if (date < addDays(this.today(), minNoticeDays)) {
        return { ok: false, code: "not_free", reason: `Needs ${minNoticeDays} days' notice` };
      }
      if (closedDays.includes(weekday(date))) {
        return { ok: false, code: "not_free", reason: `Closed on ${DAY_NAMES[weekday(date)]}` };
      }
      const asked = understands.filter((need) => needs[need]);
      const roomy = offers.filter((o) => party >= (o.min ?? 1) && party <= o.max);
      if (!roomy.length) {
        const least = Math.min(...offers.map((o) => o.min ?? 1));
        const most = Math.max(...offers.map((o) => o.max));
        return { ok: false, code: "not_suitable", reason: party < least ? `Starts at ${least} people` : `Fits up to ${most} people` };
      }
      const fitting = roomy.filter((o) => asked.every((need) => o.meets.includes(need)));
      if (!fitting.length) {
        return { ok: false, code: "not_suitable", reason: `Nothing for ${party} people with: ${asked.map((n) => NEEDS[n].toLowerCase()).join(", ")}` };
      }
      const free = fitting.filter((o) => hash(`${config.seed}:${o.id}:${slot}`) % 100 >= busyPercent);
      if (!free.length) return { ok: false, code: "not_free", reason: "Already taken" };
      return {
        ok: true,
        options: free.map((o) => ({
          offer: o.id, name: o.name, detail: o.detail,
          priceCents: o.perPersonCents ? o.perPersonCents * party : o.priceCents,
        })),
      };
    },
  };
}
