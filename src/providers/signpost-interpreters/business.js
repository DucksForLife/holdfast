import { makeBusiness } from "../make-business.js";

export const business = makeBusiness({
  id: "signpost-interpreters",
  name: "Signpost Interpreters",
  prefix: "SI",
  role: "Interpreting",
  seed: "signpost-interpreters-185",
  summary: "Pairs of sign language interpreters for talks, tours and workshops.",
  understands: ["signing"],
  terms: { holdMinutes: 15, undoHours: 24 },
  closedDays: [0, 6],
  busyPercent: 28,
  offers: [
    { id: "pair", name: "Two interpreters", detail: "They take turns for a half day", max: 120, meets: ["signing"], priceCents: 26000 },
  ],
});
