// What other sites' agents may read here. Both reads return only what the public page
// shows, so every site may use them. Bookings go through the hold desk instead.
import { READS } from "../facts.js";

export function registerActions(actions) {
  for (const action of READS) actions.register({ ...action, availability: "bridge", callerOrigins: ["*"] });
}
