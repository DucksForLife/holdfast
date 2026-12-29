import { makeBusiness } from "../make-business.js";

export const business = makeBusiness({
  id: "copper-kettle",
  name: "Copper Kettle Kitchen",
  prefix: "CK",
  role: "Food",
  seed: "copper-kettle-185",
  summary: "Lunches for groups, packed in crates or served hot.",
  understands: ["vegan", "nutFree", "halal"],
  terms: { holdMinutes: 30, undoHours: 24 },
  closedDays: [0, 1],
  busyPercent: 30,
  // The kitchen cooks for several groups at once, so one order does not close a slot.
  unlimited: true,
  offers: [
    { id: "packed", name: "Packed lunch", detail: "Filled roll, fruit and a drink", min: 10, max: 90, meets: ["vegan", "nutFree"], perPersonCents: 750 },
    { id: "hot", name: "Soup and bake", detail: "Served hot at your venue", min: 10, max: 60, meets: ["vegan", "nutFree", "halal"], perPersonCents: 1100 },
  ],
});
