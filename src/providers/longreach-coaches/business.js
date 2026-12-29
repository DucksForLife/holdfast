import { makeBusiness } from "../make-business.js";

export const business = makeBusiness({
  id: "longreach-coaches",
  name: "Longreach Coaches",
  prefix: "LC",
  role: "Transport",
  seed: "longreach-coaches-185",
  summary: "Coaches with a driver for day trips, including one with a wheelchair lift.",
  understands: ["stepFree"],
  // A driver is rostered the moment a trip is confirmed, so there is no free undo.
  terms: { holdMinutes: 15, undoHours: 0 },
  closedDays: [],
  busyPercent: 42,
  offers: [
    { id: "lift-45", name: "45-seat coach with lift", detail: "Wheelchair lift and two wheelchair spaces", max: 45, meets: ["stepFree"], priceCents: 46500 },
    { id: "midi-29", name: "29-seat midi coach", detail: "Steps at the door", max: 29, meets: [], priceCents: 31000 },
    { id: "coach-53", name: "53-seat coach", detail: "Steps at the door", max: 53, meets: [], priceCents: 42000 },
  ],
});
