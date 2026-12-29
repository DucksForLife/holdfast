import { makeBusiness } from "../make-business.js";

export const business = makeBusiness({
  id: "foundry-hall",
  name: "Foundry Hall",
  prefix: "FH",
  role: "Venue",
  seed: "foundry-hall-185",
  summary: "Two workshop rooms in an old iron foundry, for school groups and clubs.",
  understands: ["stepFree"],
  terms: { holdMinutes: 20, undoHours: 48 },
  closedDays: [0],
  busyPercent: 42,
  offers: [
    { id: "casting-floor", name: "Casting Floor", detail: "Ground floor, step-free, up to 90 people", max: 90, meets: ["stepFree"], priceCents: 24000 },
    { id: "pattern-loft", name: "Pattern Loft", detail: "Upstairs with no lift, up to 30 people", max: 30, meets: [], priceCents: 13000 },
  ],
});
