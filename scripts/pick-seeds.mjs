// Development helper: finds demo calendar seeds so that every two-week window in the
// next year has at least two matching slots for the default trip, and one with the
// interpreters added. Prints the seeds; it changes no files.
import { business as hall } from "../src/providers/foundry-hall/business.js";
import { business as coach } from "../src/providers/longreach-coaches/business.js";
import { business as food } from "../src/providers/copper-kettle/business.js";
import { business as sign } from "../src/providers/signpost-interpreters/business.js";
import { makeBusiness } from "../src/providers/make-business.js";
import { addDays } from "../src/protocol/slots.js";

const START = "2026-12-29";
const DAYS = 380;
const needs = { stepFree: true, vegan: true, nutFree: true, signing: true };
const slots = Array.from({ length: DAYS }, (_, i) => addDays(START, i)).flatMap((d) => [`${d}/am`, `${d}/pm`]);
const free = (b, n) => { const x = makeBusiness({ ...b, seed: `${b.id}-${n}`, minNoticeDays: -999999 }); return slots.map((slot) => x.options({ slot, party: 38, needs }).ok); };
const least = (rows, days = 14) => {
  let min = Infinity;
  for (let i = 0; i + days * 2 <= slots.length; i += 2) {
    let n = 0;
    for (let j = i; j < i + days * 2; j += 1) if (rows.every((r) => r[j])) n += 1;
    min = Math.min(min, n);
  }
  return min;
};
let best = { score: -1 };
for (let n = 0; n < Number(process.argv[2] ?? 300); n += 1) {
  const three = [free(hall, n), free(coach, n), free(food, n)];
  const a = least(three);
  if (a < 2) continue;
  const b = least([...three, free(sign, n)]);
  const score = a * 10 + b * 10;
  if (score > best.score) { best = { n, a, b, score }; console.log(best); }
}
