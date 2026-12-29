// The business's public facts and free times, for the page, its assistant and, through
// the bridge, any other site's agents. It reads and never changes anything.

import { business } from "./business.js";
import { FACTS } from "./facts-data.js";
import { BrowserStore, HoldDesk } from "./holdfast/desk.js";
import { addDays, dateLabel, isoDate, money, slotLabel } from "./holdfast/slots.js";
import { NEEDS } from "./make-business.js";

export const store = new BrowserStore(business.id);
const desk = new HoldDesk(business, { store });

export function priceText(offer) {
  return offer.perPersonCents ? `${money(offer.perPersonCents)} each` : `${money(offer.priceCents)} per half day`;
}

export function getOffers() {
  const today = isoDate();
  return {
    name: business.name, summary: business.summary,
    today: { date: today, label: dateLabel(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) },
    offers: business.offers.map((o) => ({
      id: o.id, name: o.name, detail: o.detail, price: priceText(o),
      group: o.min ? `${o.min} to ${o.max} people` : `up to ${o.max} people`, suits: o.meets.map((n) => NEEDS[n]),
    })),
    booking: {
      hold: `${business.terms.holdMinutes} minutes, free`,
      undo: business.terms.undoHours ? `Free for ${business.terms.undoHours} hours after booking` : "None once booked",
    },
    facts: FACTS, page: new URL("./", import.meta.url).href,
  };
}

export function checkDates({ from, to, party, needs = [] }) {
  const last = addDays(from, 13);
  const result = desk.handle("query", { from, to: to < last ? to : last, party, needs: Object.fromEntries(needs.map((n) => [n, true])) });
  if (!result.ok) return { ok: false, reason: result.reason };
  return {
    ok: true, searched: { from, to: to < last ? to : last },
    free: result.slots.filter((s) => s.free).map((s) => ({ when: slotLabel(s.slot), slot: s.slot, options: s.options.map((o) => `${o.name}, ${money(o.priceCents)}`) })),
    not_free: result.slots.filter((s) => !s.free).map((s) => `${s.slot}: ${s.reason}`),
  };
}

export const READS = [
  {
    name: "get_offers",
    description: `Read what ${business.name} offers: prices, group sizes, access, booking terms, opening facts, today's date and the page link. Changes nothing. Call it before answering about any of these.`,
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: getOffers,
  },
  {
    name: "check_dates",
    description: `Read which half days are free at ${business.name} for one group, with prices, for up to 14 days. Changes nothing and holds nothing.`,
    effect: "read",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["from", "to", "party"],
      properties: {
        from: { type: "string", format: "date", description: "First date, YYYY-MM-DD." },
        to: { type: "string", format: "date", description: "Last date, YYYY-MM-DD." },
        party: { type: "integer", minimum: 1, maximum: 200, description: "People in the group." },
        needs: { type: "array", maxItems: 5, items: { type: "string", enum: business.understands }, description: "Only needs that were asked for." },
      },
    },
    execute: checkDates,
  },
];
