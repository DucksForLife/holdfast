// Puts a HoldDesk behind postMessage, on the business's own origin.
//
// A hub loads the business's desk page in a hidden frame and sends one "hello" with a
// MessagePort. The browser stamps that message with the hub's real origin, which the hub
// cannot forge. The desk checks it against its caller list once, then answers on that
// port only.

import { VERSION, WRITES } from "./desk.js";

/** How long a rehearsed outage lasts. */
const OUTAGE_MS = 25_000;

/**
 * @param desk A HoldDesk.
 * @param callers Origins that may hold and confirm. Anyone may describe and query.
 *   "self" means this page's own origin.
 * @param rehearsals Lets a hub ask for a pretend failure. Only for demo businesses.
 */
export function serveDesk(desk, { callers = [], rehearsals = false, target = window } = {}) {
  const allowed = new Set(callers.map((c) => (c === "self" ? target.location.origin : c)));
  const outages = new Map();

  target.addEventListener("message", (event) => {
    const port = event.ports?.[0];
    if (event.data?.type !== "holdfast:hello" || !port) return;
    const caller = event.origin;
    port.onmessage = ({ data }) => {
      const { id, verb, args } = data ?? {};
      if (id === undefined) return;
      const reply = (result) => port.postMessage({ id, result });
      if (WRITES.includes(verb) && !allowed.has(caller)) {
        reply({ ok: false, code: "not_allowed", reason: `This desk takes bookings only from sites it lists, and ${caller} is not one.` });
        return;
      }
      const rehearse = rehearsals && verb === "confirm" ? args?.rehearse : undefined;
      if (rehearse === "outage") outages.set(args.key, Date.now() + OUTAGE_MS);
      if (Date.now() < (outages.get(args?.key) ?? 0)) return;
      if (rehearse === "lost-request") return;
      if (rehearse === "refuse") {
        desk.handle("release", args, caller);
        reply({ ok: false, code: "not_free", reason: "We are sorry: this slot was double-booked on our side." });
        return;
      }
      const result = desk.handle(verb, args, caller);
      target.dispatchEvent(new CustomEvent("holdfast:change", { detail: { verb } }));
      if (rehearse !== "lost-reply") reply(result);
    };
    port.postMessage({ type: "holdfast:ready", holdfast: VERSION });
  });
}
