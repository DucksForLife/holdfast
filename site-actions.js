// The planner's operations, as tools for the agents. Each one calls the method that the
// page's own button calls. Rules live in app.js, not here.

import { ask } from "./assistant/dialog.js";
import { App, NEEDS } from "./app.js";
import { slotLabel } from "./holdfast/slots.js";

const page = () => App.page;
const none = { type: "object", properties: {}, additionalProperties: false };
const declined = { ok: false, reason: "The visitor said no. Nothing was sent." };
/** Dialogs wait for a person, so give them the longest the runtime allows. */
const PATIENT_MS = 300_000;

const ACTIONS = [
  {
    name: "get_workbench",
    description: "Read today's date, the brief, the connected businesses with their undo terms, the matching half days and the current plan with its phase. Call it before answering about any of these, and again in each turn that needs them: the visitor also uses the page.",
    effect: "read",
    inputSchema: none,
    execute: () => page().getState(),
  },
  {
    name: "search_dates",
    description: "Ask every connected business for free half days for one group, and show on the page where they line up. Call it when the visitor gives or changes dates, group size or needs. Returns the matches with slot ids, or why nothing matches, and any need that nobody can check. It holds and books nothing.",
    effect: "write",
    timeoutMs: PATIENT_MS,
    inputSchema: {
      type: "object", additionalProperties: false, required: ["from", "to", "party"],
      properties: {
        from: { type: "string", format: "date", description: "First date, YYYY-MM-DD." },
        to: { type: "string", format: "date", description: "Last date, YYYY-MM-DD, at most 28 days in all." },
        party: { type: "integer", minimum: 1, maximum: 200, description: "People in the group." },
        needs: { type: "array", maxItems: 5, items: { type: "string", enum: Object.keys(NEEDS) }, description: "Only needs the visitor named." },
      },
    },
    execute: ({ needs = [], ...brief }) => page().search({ ...brief, needs: Object.fromEntries(needs.map((n) => [n, true])) }),
  },
  {
    name: "hold_plan",
    description: "Hold every business for one matching slot, for free and for a few minutes. Call it only when the visitor picked a slot. The browser asks them first. All parts are held, or none. It books nothing.",
    effect: "write",
    timeoutMs: PATIENT_MS,
    inputSchema: {
      type: "object", additionalProperties: false, required: ["slot"],
      properties: { slot: { type: "string", maxLength: 13, description: "A slot id from website_search_dates or website_get_workbench, such as 2027-01-14/am." } },
    },
    async execute({ slot }) {
      const chosen = page().choose(slot);
      if (!chosen.ok) return chosen;
      const { cells } = page().chosen;
      const yes = await ask({
        title: `Hold ${slotLabel(slot)}?`,
        sentence: "Each business keeps its slot for a few minutes, for free. Nothing is booked.",
        rows: cells.map((c) => [c.label, `${c.option.name}. Sent to ${page().desks.get(c.desk).origin}`]),
        confirm: `Hold all ${cells.length}`, decline: "Not yet",
      });
      return yes ? page().hold() : declined;
    },
  },
  {
    name: "release_plan",
    description: "Let go of a held plan that is not booked. Call it only when the visitor asks. The browser asks them first.",
    effect: "write",
    timeoutMs: PATIENT_MS,
    inputSchema: none,
    async execute() {
      if (page().plan?.phase !== "held") return page().release();
      const yes = await ask({
        title: "Let the holds go?", sentence: "Other groups can take these slots right away.",
        rows: page().plan.legs.map((l) => [l.label, l.origin]), confirm: "Let go", decline: "Keep holding",
      });
      return yes ? page().release() : declined;
    },
  },
  {
    name: "confirm_plan",
    description: "Book every part of the held plan, easiest to undo first. If one business refuses, the others are undone. Call it only when the visitor asks to book, with total_cents read in this turn. The browser asks them to agree. Returns the plan with references, or why nothing was booked.",
    effect: "irreversible",
    timeoutMs: PATIENT_MS,
    inputSchema: {
      type: "object", additionalProperties: false, required: ["totalCents"],
      properties: { totalCents: { type: "integer", minimum: 0, description: "plan.total_cents from website_get_workbench." } },
    },
    execute: (args) => page().confirm(args),
  },
  {
    name: "undo_plan",
    description: "Undo a booked plan. Parts with no free undo stay booked and must be paid. Call it only when the visitor asks. The browser asks them to agree.",
    effect: "irreversible",
    timeoutMs: PATIENT_MS,
    inputSchema: none,
    execute: () => page().undo(),
  },
  {
    name: "settle_plan",
    description: "For a plan in phase unsettled, after a business went silent: ask every business what happened, then finish the booking or undo it. Call it only when the visitor asks. The browser asks them to agree.",
    effect: "irreversible",
    timeoutMs: PATIENT_MS,
    inputSchema: none,
    execute: () => page().settle(),
  },
];

export function registerActions(actions) {
  for (const action of ACTIONS) actions.register(action);
}
