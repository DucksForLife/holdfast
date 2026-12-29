// A hold desk: the business side of the Holdfast protocol.
//
// It keeps one record per key and moves it through a small state machine:
//
//   held ──confirm──▶ confirmed ──undo──▶ undone
//    ├──release──▶ released
//    └──time runs out──▶ expired
//
// Every verb can be sent twice with the same key and gives the same answer, so a caller
// that lost a reply can always ask again without booking twice. The desk has no transport
// and no page: serveDesk() in desk-port.js puts it behind postMessage, and tests call it
// directly.

import { isDate, datesBetween, parseSlot } from "./slots.js";

export const VERSION = "0.1";
export const VERBS = ["describe", "query", "hold", "confirm", "release", "undo", "status"];

/** Verbs that change something at the business. Only listed callers may send them. */
export const WRITES = ["hold", "confirm", "release", "undo"];

const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_DAYS = 31;

const refuse = (code, reason, extra = {}) => ({ ok: false, code, reason, ...extra });

export class MemoryStore {
  constructor() { this.records = new Map(); }
  get(key) { return structuredClone(this.records.get(key)); }
  set(key, record) { this.records.set(key, structuredClone(record)); }
  all() { return [...this.records.values()].map((r) => structuredClone(r)); }
}

/** Records in localStorage: enough for a demo with no server. */
export class BrowserStore {
  constructor(name, storage = globalThis.localStorage) {
    this.name = `holdfast.desk.${name}`;
    this.storage = storage;
  }
  read() {
    try { return JSON.parse(this.storage.getItem(this.name)) ?? {}; } catch { return {}; }
  }
  get(key) { return this.read()[key]; }
  set(key, record) {
    this.storage.setItem(this.name, JSON.stringify({ ...this.read(), [key]: record }));
  }
  all() { return Object.values(this.read()); }
  clear() { this.storage.removeItem(this.name); }
}

export class HoldDesk {
  /**
   * @param business What this desk sells. See src/providers/ for complete examples:
   *   id, name, role, understands (need names it can judge), terms {holdMinutes, undoHours},
   *   options({slot, party, needs}) → {ok, options: [{offer, name, priceCents, detail}]}
   *   or {ok: false, code, reason}.
   */
  constructor(business, { store = new MemoryStore(), now = Date.now } = {}) {
    this.business = business;
    this.store = store;
    this.now = now;
  }

  /** Run one verb. Unknown verbs and bad input are refusals, never exceptions. */
  handle(verb, args = {}, caller = "local") {
    if (!VERBS.includes(verb)) return refuse("bad_request", `This desk has no verb "${verb}".`);
    if (args === null || typeof args !== "object") return refuse("bad_request", "Arguments must be an object.");
    return this[verb](args, caller);
  }

  describe() {
    const { id, name, role, summary, understands, terms, unlimited } = this.business;
    return { ok: true, holdfast: VERSION, id, name, role, summary, understands, terms, shared: Boolean(unlimited) };
  }

  query({ from, to, party, needs = {} }) {
    if (!isDate(from) || !isDate(to) || from > to) return refuse("bad_request", "Give from and to as YYYY-MM-DD, in order.");
    if (!Number.isInteger(party) || party < 1) return refuse("bad_request", "Give party as a whole number of people.");
    const slots = [];
    for (const date of datesBetween(from, to, MAX_DAYS)) {
      for (const part of ["am", "pm"]) {
        const slot = `${date}/${part}`;
        const found = this.business.options({ slot, party, needs });
        const free = found.ok ? found.options.filter((o) => !this.taken(slot, o.offer)) : [];
        if (free.length) slots.push({ slot, free: true, options: free });
        else slots.push({ slot, free: false, reason: found.ok ? "Already taken" : found.reason, code: found.code ?? "not_free" });
      }
    }
    return { ok: true, slots, terms: this.business.terms };
  }

  hold({ key, slot, offer, party, needs = {} }, caller) {
    if (!KEY.test(key ?? "")) return refuse("bad_request", "Give a key of 16 to 64 letters, digits, - or _.");
    if (!parseSlot(slot)) return refuse("bad_request", "Give slot as YYYY-MM-DD/am or YYYY-MM-DD/pm.");
    if (!Number.isInteger(party) || party < 1) return refuse("bad_request", "Give party as a whole number of people.");
    const known = this.find(key, caller);
    if (known) {
      const same = known.slot === slot && known.offer === offer && known.party === party;
      return same ? this.view(known) : refuse("bad_request", "This key already belongs to a different hold.");
    }
    if (this.store.get(key)) return refuse("bad_request", "Choose another key.");
    const found = this.business.options({ slot, party, needs });
    if (!found.ok) return refuse(found.code ?? "not_free", found.reason);
    const option = found.options.find((o) => o.offer === offer);
    if (!option) return refuse("not_suitable", "That offer does not fit this group.");
    if (this.taken(slot, offer)) return refuse("not_free", "Someone else has just taken that slot.");
    const record = {
      key, caller, slot, offer, party, needs,
      name: option.name, priceCents: option.priceCents, terms: { ...this.business.terms },
      state: "held", heldAt: this.now(),
      heldUntil: this.now() + this.business.terms.holdMinutes * 60_000,
    };
    this.store.set(key, record);
    return this.view(record);
  }

  confirm({ key, priceCents }, caller) {
    const record = this.find(key, caller);
    if (!record) return refuse("not_found", "This desk has no hold with that key.");
    if (record.state === "confirmed") return this.view(record);
    if (record.state !== "held") return refuse(record.state, `This hold is already ${record.state}.`);
    if (priceCents !== record.priceCents) return refuse("price_changed", "The price does not match the held price.");
    record.state = "confirmed";
    record.confirmedAt = this.now();
    record.undoUntil = this.now() + record.terms.undoHours * 3_600_000;
    record.reference = `${this.business.prefix ?? "HF"}-${key.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase()}`;
    this.store.set(key, record);
    return this.view(record);
  }

  release({ key }, caller) {
    const record = this.find(key, caller);
    if (!record) return refuse("not_found", "This desk has no hold with that key.");
    if (record.state === "confirmed") return refuse("confirmed", "This is a confirmed booking. Undo it instead.");
    if (record.state === "held") this.store.set(key, { ...record, state: "released" });
    return this.view(this.find(key, caller));
  }

  undo({ key }, caller) {
    const record = this.find(key, caller);
    if (!record) return refuse("not_found", "This desk has no booking with that key.");
    if (record.state === "undone") return this.view(record);
    if (record.state !== "confirmed") return refuse(record.state, `There is no confirmed booking to undo. It is ${record.state}.`);
    if (this.now() >= record.undoUntil) return refuse("too_late", "The free undo time is over, so the booking stands.");
    this.store.set(key, { ...record, state: "undone" });
    return this.view(this.find(key, caller));
  }

  /** The only verb a hub may repeat freely after it lost a reply. It changes nothing. */
  status({ key }, caller) {
    const record = this.find(key, caller);
    return record ? this.view(record) : { ok: true, key, state: "none" };
  }

  /** A record, with expiry applied. A key that another caller made does not exist here. */
  find(key, caller) {
    const record = this.store.get(key);
    if (!record || record.caller !== caller) return null;
    if (record.state === "held" && this.now() >= record.heldUntil) {
      record.state = "expired";
      this.store.set(key, record);
    }
    return record;
  }

  taken(slot, offer) {
    return this.store.all().some((r) => r.slot === slot && r.offer === offer
      && (r.state === "confirmed" || (r.state === "held" && this.now() < r.heldUntil)))
      && !this.business.unlimited;
  }

  view(r) {
    return {
      ok: true, key: r.key, state: r.state, slot: r.slot, offer: r.offer, name: r.name, party: r.party,
      priceCents: r.priceCents, terms: r.terms, heldUntil: r.heldUntil,
      ...(r.reference ? { reference: r.reference, undoUntil: r.undoUntil } : {}),
    };
  }
}
