// How often does a three-part booking end up half booked?
//
// Three ways to book run against the same desks and the same faults:
//   in-turn   book each site one after another, and stop at the first refusal
//   cancel    the same, then cancel whatever can still be cancelled
//   holdfast  the real Coordinator from src/protocol
//
// The fault rates are assumptions, not measurements of real businesses. Change them:
//   node scripts/simulate.mjs --trips 10000 --sniped 0.05 --broken 0.01 --lost 0.02
// The same seed always gives the same table. --json prints it for the docs.

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { firstMatch, TRIP, world } from "../tests/helpers.mjs";

const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : Number(process.argv[i + 1]);
};
const TRIPS = option("trips", 10_000);
const RATES = {
  sniped: option("sniped", 0.05), // someone else takes the slot between the search and our first request
  broken: option("broken", 0.01), // a business breaks its promise and refuses a confirm
  lost: option("lost", 0.02), //     a reply to a write is lost on the way back
};

function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same faults for each way of booking, decided before any of them runs. */
function plant(w, dice, firstWrite) {
  for (const desk of w.desks.values()) {
    const [sniped, broken, lost] = [dice() < RATES.sniped, dice() < RATES.broken, dice() < RATES.lost];
    if (sniped) desk.fail(firstWrite, "refuse");
    else if (broken) desk.fail("confirm", "refuse");
    else if (lost) desk.fail("confirm", "lost-reply");
  }
}

/** An agent with ordinary booking sites: no holds and no status, just "book". */
async function inTurn(w, match, cancelAfter) {
  let stopped = false;
  for (const cell of match.cells) {
    const desk = w.desks.get(cell.desk);
    const key = crypto.randomUUID();
    // An ordinary site takes the slot and books it in one step.
    const hold = desk.desk.handle("hold", { key, slot: match.slot, offer: cell.option.offer, ...TRIP }, "https://hub.example");
    cell.key = key;
    try {
      const result = await desk.call("confirm", { key, priceCents: hold.priceCents });
      if (!result.ok) stopped = true;
    } catch {
      stopped = true; // No reply. A careful agent stops here, but the booking may stand.
      cell.lost = true;
    }
    if (stopped) break;
  }
  if (stopped && cancelAfter) {
    // It can cancel only what it has a reference for.
    for (const cell of match.cells) {
      if (cell.key && !cell.lost) await w.desks.get(cell.desk).call("undo", { key: cell.key });
    }
  }
}

const booked = (w) => [...w.desks.values()].filter((d) => d.state().includes("confirmed")).length;

async function run(way) {
  const tally = { complete: 0, nothing: 0, half: 0 };
  // The search result is the same every time, so do it once.
  const match = await firstMatch(world().desks);
  for (let trip = 0; trip < TRIPS; trip += 1) {
    const w = world();
    plant(w, random(trip + 1), way === "holdfast" ? "hold" : "confirm");
    const mine = { ...match, cells: match.cells.map((c) => ({ ...c })) };
    if (way === "holdfast") {
      await w.hub.hold(mine, TRIP);
      if (w.hub.plan.phase === "held") await w.hub.confirm();
      if (w.hub.plan.phase === "unsettled") await w.hub.resume();
    } else {
      await inTurn(w, mine, way === "cancel");
    }
    const n = booked(w);
    tally[n === 3 ? "complete" : n === 0 ? "nothing" : "half"] += 1;
  }
  return tally;
}

const started = performance.now();
const ways = ["in-turn", "cancel", "holdfast"];
const only = process.argv.indexOf("--only");
if (only > 0) {
  process.stdout.write(JSON.stringify(await run(process.argv[only + 1])));
  process.exit();
}
// One process per way: they share nothing, and each one plants its own faults by seed.
const self = fileURLToPath(import.meta.url);
const results = Object.fromEntries(await Promise.all(ways.map(async (way) => {
  const { stdout } = await promisify(execFile)(process.execPath, [self, ...process.argv.slice(2), "--only", way]);
  return [way, JSON.parse(stdout)];
})));
if (process.argv.includes("--json")) {
  console.log(JSON.stringify({ trips: TRIPS, rates: RATES, results }, null, 2));
} else {
  console.log(`${TRIPS} trips each. Assumed rates per business: ${JSON.stringify(RATES)}`);
  console.table(Object.fromEntries(Object.entries(results).map(([way, t]) => [way,
    Object.fromEntries(Object.entries(t).map(([k, v]) => [k, `${((v / TRIPS) * 100).toFixed(2)}%`]))])));
  console.log(`${((performance.now() - started) / 1000).toFixed(1)} s`);
}
