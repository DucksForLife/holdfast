// The hub side of Holdfast: book several independent businesses together, or not at all.
//
//   hold every part  →  the visitor agrees  →  confirm, easiest to undo first
//                                               └─ any refusal: undo and release the rest
//
// Three rules carry the design:
//  1. The part that cannot be undone is confirmed last. Until that moment every earlier
//     part can still be undone for free, so a refusal costs nothing.
//  2. A lost reply is "unknown", never "failed". The hub asks the desk's read-only status
//     verb what happened. It never sends a write again while the outcome is unknown.
//  3. Every step is written to a journal before it is sent, so a closed tab can be
//     settled later instead of leaving a half-booked day.

import { money, slotLabel } from "./slots.js";

/** Confirming starts only when every hold still has this long to run. */
export const MARGIN_MS = 20_000;
const STATUS_TRIES = 3;

export class MemoryJournal {
  save(plan) { this.plan = structuredClone(plan); }
  load() { return structuredClone(this.plan ?? null); }
  clear() { this.plan = null; }
}

export class BrowserJournal {
  constructor(name = "holdfast.plan", storage = globalThis.localStorage) {
    this.name = name;
    this.storage = storage;
  }
  save(plan) { this.storage.setItem(this.name, JSON.stringify(plan)); }
  load() {
    try { return JSON.parse(this.storage.getItem(this.name)); } catch { return null; }
  }
  clear() { this.storage.removeItem(this.name); }
}

const undoHours = (leg) => leg.terms?.undoHours ?? 0;

/** Easiest to undo first, so the part with no way back is confirmed last. */
export function confirmOrder(legs) {
  return [...legs].sort((a, b) => undoHours(b) - undoHours(a) || a.desk.localeCompare(b.desk));
}

/** What the visitor should know about a set of parts before they agree. */
export function assess(legs) {
  const oneWay = legs.filter((leg) => undoHours(leg) <= 0);
  return {
    safe: oneWay.length <= 1,
    oneWay: oneWay.map((leg) => leg.desk),
    text: oneWay.length <= 1
      ? "All or nothing: if any part refuses, the others are undone for free."
      : `${oneWay.map((l) => l.label).join(" and ")} cannot be undone. If the last one refuses, you keep the earlier one.`,
  };
}

/**
 * Join the desks' answers: a slot works only when every desk has something free.
 *
 * @param answers [{desk, label, result}] from each desk's query verb.
 */
export function findMatches(answers) {
  const bySlot = new Map();
  for (const { desk, label, result } of answers) {
    for (const entry of result.slots) {
      if (!bySlot.has(entry.slot)) bySlot.set(entry.slot, []);
      const cheapest = entry.free
        ? entry.options.reduce((best, o) => (o.priceCents < best.priceCents ? o : best))
        : null;
      bySlot.get(entry.slot).push({ desk, label, free: entry.free, reason: entry.reason, code: entry.code, option: cheapest, terms: result.terms });
    }
  }
  const board = [...bySlot].map(([slot, cells]) => {
    const match = cells.length === answers.length && cells.every((c) => c.free);
    return { slot, cells, match, totalCents: match ? cells.reduce((sum, c) => sum + c.option.priceCents, 0) : null };
  }).sort((a, b) => a.slot.localeCompare(b.slot));
  return { board, matches: board.filter((s) => s.match) };
}

/** Needs that the visitor asked for and no connected desk can judge. */
export function uncheckedNeeds(needs, descriptions) {
  const understood = new Set(descriptions.flatMap((d) => d.understands ?? []));
  return Object.keys(needs).filter((need) => needs[need] && !understood.has(need));
}

export class Coordinator {
  /**
   * @param desks Map of desk id to something with label, origin and call(verb, args).
   *   call() throws when no reply came.
   */
  constructor(desks, { journal = new MemoryJournal(), now = Date.now, sleep, onChange = () => {}, newKey } = {}) {
    this.desks = desks;
    this.journal = journal;
    this.now = now;
    this.sleep = sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.onChange = onChange;
    this.newKey = newKey ?? (() => globalThis.crypto.randomUUID());
    this.plan = null;
  }

  // ── Holding ────────────────────────────────────────────────────────────────

  /** Hold every part of one matched slot. Ends in phase "held", or in "released" with a reason. */
  async hold(match, { party, needs = {} }) {
    this.plan = {
      id: this.newKey(), slot: match.slot, party, needs, phase: "holding", createdAt: this.now(), log: [],
      legs: match.cells.map((cell) => ({
        desk: cell.desk, label: cell.label, origin: this.desks.get(cell.desk).origin, site: this.desks.get(cell.desk).site, key: this.newKey(),
        offer: cell.option.offer, name: cell.option.name, detail: cell.option.detail,
        priceCents: cell.option.priceCents, terms: cell.terms, state: "asking",
      })),
    };
    this.note(null, `Asking ${this.plan.legs.length} businesses to hold ${slotLabel(match.slot)}`);
    await Promise.all(this.plan.legs.map((leg) => this.holdLeg(leg)));
    const failed = this.plan.legs.find((leg) => leg.state !== "held");
    if (!failed) {
      this.phase("held");
      return this.plan;
    }
    this.plan.reason = failed.state === "unknown"
      ? `${failed.label} did not answer, so nothing was booked.`
      : `${failed.label}: ${failed.reason}`;
    await this.releaseHeld();
    this.phase("released");
    return this.plan;
  }

  async holdLeg(leg) {
    const args = { key: leg.key, slot: this.plan.slot, offer: leg.offer, party: this.plan.party, needs: this.plan.needs };
    const result = await this.write(leg, "hold", args);
    if (!result) return;
    if (result.ok && result.state === "held") {
      // The desk's own answer decides the price. A dearer hold is not the plan the visitor chose.
      if (result.priceCents !== leg.priceCents) {
        leg.reason = `the price changed from ${money(leg.priceCents)} to ${money(result.priceCents)}`;
        leg.state = "held";
        await this.endLeg(leg, "release");
        leg.state = "refused";
        return;
      }
      Object.assign(leg, { state: "held", heldUntil: result.heldUntil, terms: result.terms });
      this.note(leg, `Held for free until ${clock(result.heldUntil)}`, "held");
    } else {
      Object.assign(leg, { state: "refused", reason: result.reason ?? "it could not hold the slot" });
      this.note(leg, `Refused: ${leg.reason}`, "bad");
    }
  }

  // ── Confirming ─────────────────────────────────────────────────────────────

  /**
   * Confirm every part in order. Call it only after the visitor agreed.
   * Ends in "confirmed", "undone", "unsettled" (a desk went silent) or "partial".
   *
   * @param rehearse Optional {desk, mode}, a pretend failure for demo desks.
   */
  async confirm({ rehearse } = {}) {
    if (this.plan?.phase !== "held") throw new Error("There is no held plan to confirm.");
    const soonest = Math.min(...this.plan.legs.map((leg) => leg.heldUntil));
    if (soonest - this.now() < MARGIN_MS) {
      this.plan.reason = "A hold was about to run out, so nothing was booked.";
      await this.releaseHeld();
      this.phase("released");
      return this.plan;
    }
    this.phase("confirming");
    return this.goForward(rehearse);
  }

  async goForward(rehearse) {
    for (const leg of confirmOrder(this.plan.legs)) {
      if (leg.state === "confirmed") continue;
      const extra = rehearse?.desk === leg.desk ? { rehearse: rehearse.mode } : {};
      await this.confirmLeg(leg, extra);
      if (leg.state === "confirmed") continue;
      if (leg.state === "unknown") {
        // Do not guess. The earlier parts stay as they are until this one is settled.
        this.plan.reason = `${leg.label} went silent, so we do not know yet whether it booked.`;
        this.phase("unsettled");
        return this.plan;
      }
      this.plan.reason = `${leg.label}: ${leg.reason}`;
      return this.unwind();
    }
    this.plan.reason = undefined;
    this.phase("confirmed");
    return this.plan;
  }

  async confirmLeg(leg, extra) {
    leg.state = "confirming";
    this.note(leg, "Confirming");
    let result = await this.write(leg, "confirm", { key: leg.key, priceCents: leg.priceCents, ...extra });
    if (result?.ok && result.state === "held") {
      // status answered "held": the first confirm never arrived. That settles it, so one
      // more confirm is a first booking and not a repeat.
      this.note(leg, "The request never arrived. Sending it once more");
      result = await this.write(leg, "confirm", { key: leg.key, priceCents: leg.priceCents });
    }
    if (!result) return;
    if (result.ok && result.state === "confirmed") {
      Object.assign(leg, { state: "confirmed", reference: result.reference, undoUntil: result.undoUntil });
      this.note(leg, `Confirmed, reference ${result.reference}`, "good");
    } else if (result.ok && result.state === "held") {
      // Lost twice, and known not to be booked. Stop here and let the hold go.
      Object.assign(leg, { state: "held", reason: "its connection keeps dropping" });
      this.note(leg, "Lost again, and not booked. Going back", "bad");
    } else {
      Object.assign(leg, { state: "refused", reason: result.reason ?? `the hold is ${result.state}` });
      this.note(leg, `Refused: ${leg.reason}`, "bad");
    }
  }

  /**
   * Send a write once. When no reply comes, ask status what happened.
   *
   * @return The desk's answer or its status, or null when the outcome is still unknown.
   */
  async write(leg, verb, args) {
    this.journal.save(this.plan);
    try {
      return await this.desks.get(leg.desk).call(verb, args);
    } catch {
      this.note(leg, `No reply to "${verb}". Asking what happened instead of sending it again`, "warn");
    }
    const status = await this.settle(leg);
    if (!status) {
      leg.state = "unknown";
      this.note(leg, "Still silent. The outcome is unknown", "warn");
    }
    return status;
  }

  async settle(leg) {
    for (let attempt = 0; attempt < STATUS_TRIES; attempt += 1) {
      if (attempt) await this.sleep(400 * 2 ** attempt);
      try {
        const status = await this.desks.get(leg.desk).call("status", { key: leg.key });
        if (status?.ok) {
          this.note(leg, `Status says: ${status.state === "none" ? "nothing was recorded" : status.state}`);
          return status.state === "none" ? { ok: false, code: "not_found", reason: "the request never arrived" } : status;
        }
      } catch { /* Silence is not an answer. Try again. */ }
    }
    return null;
  }

  // ── Going back ─────────────────────────────────────────────────────────────

  /** Undo confirmed parts and release held ones. */
  async unwind() {
    this.phase("unwinding");
    for (const leg of confirmOrder(this.plan.legs).reverse()) {
      if (leg.state === "confirmed") await this.endLeg(leg, "undo");
    }
    await this.releaseHeld();
    const kept = this.plan.legs.filter((leg) => leg.state === "confirmed");
    const unknown = this.plan.legs.some((leg) => leg.state === "unknown");
    this.phase(unknown ? "unsettled" : kept.length ? "partial" : "undone");
    return this.plan;
  }

  async releaseHeld() {
    await Promise.all(this.plan.legs
      .filter((leg) => leg.state === "held" || leg.state === "unknown")
      .map((leg) => this.endLeg(leg, "release")));
  }

  async endLeg(leg, verb) {
    const before = leg.state;
    const result = await this.write(leg, verb, { key: leg.key });
    if (!result) return;
    if (["released", "undone", "expired"].includes(result.state) || result.code === "not_found" || result.code === "expired") {
      leg.state = result.state ?? "released";
      this.note(leg, leg.state === "undone" ? "Undone, nothing to pay" : "Hold released", "back");
    } else if (result.ok && result.state) {
      // status answered: the undo or release never arrived.
      leg.state = result.state;
    } else {
      leg.state = before === "unknown" ? "released" : before;
      leg.reason = result.reason;
      this.note(leg, `Could not go back: ${result.reason}`, "bad");
    }
  }

  /** The visitor lets a held plan go. */
  async release() {
    if (this.plan?.phase !== "held") throw new Error("There is no held plan to release.");
    await this.releaseHeld();
    this.plan.reason = "You let the holds go.";
    this.phase("released");
    return this.plan;
  }

  /** The visitor cancels a confirmed plan. Parts past their undo time stay booked. */
  async cancel() {
    if (!["confirmed", "partial"].includes(this.plan?.phase)) throw new Error("There is no confirmed plan to undo.");
    this.plan.reason = "You asked to undo the plan.";
    return this.unwind();
  }

  // ── After a silence or a closed tab ────────────────────────────────────────

  /** Load a plan that was left unfinished. It does not contact anyone. */
  restore() {
    const plan = this.journal.load();
    if (!plan || !plan.legs?.every((leg) => this.desks.has(leg.desk))) return null;
    this.plan = plan;
    if (["holding", "confirming", "unwinding"].includes(plan.phase)) this.phase("unsettled");
    return this.plan;
  }

  /**
   * Ask every desk what is true, then finish: forward when each part is confirmed or
   * still held, and back otherwise.
   */
  async resume() {
    if (this.plan?.phase !== "unsettled") throw new Error("There is nothing to settle.");
    this.note(null, "Asking every business what is true now");
    for (const leg of this.plan.legs) {
      const status = await this.settle(leg);
      if (!status) {
        leg.state = "unknown";
        this.plan.reason = `${leg.label} is still silent.`;
        this.phase("unsettled");
        return this.plan;
      }
      Object.assign(leg, status.state
        ? { state: status.state, reference: status.reference, undoUntil: status.undoUntil, heldUntil: status.heldUntil }
        : { state: "refused", reason: status.reason });
    }
    const alive = (leg) => leg.state === "confirmed"
      || (leg.state === "held" && leg.heldUntil - this.now() >= MARGIN_MS);
    // Only a plan the visitor already agreed to may move forward.
    const agreed = this.plan.log.some((entry) => entry.phase === "confirming");
    if (agreed && this.plan.legs.every(alive)) {
      this.phase("confirming");
      return this.goForward();
    }
    this.plan.reason ??= "Some parts were no longer available.";
    return this.unwind();
  }

  // ── Bookkeeping ────────────────────────────────────────────────────────────

  get totalCents() {
    return this.plan ? this.plan.legs.reduce((sum, leg) => sum + leg.priceCents, 0) : 0;
  }

  phase(phase) {
    this.plan.phase = phase;
    this.plan.log.push({ at: this.now(), phase });
    this.changed();
  }

  note(leg, text, kind = "info") {
    this.plan.log.push({ at: this.now(), desk: leg?.desk, label: leg?.label, text, kind });
    this.changed();
  }

  changed() {
    this.journal.save(this.plan);
    this.onChange(this.plan);
  }
}

function clock(time) {
  return new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
