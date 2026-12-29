// The planner page: its state and its operations. The page's buttons and the assistant's
// tools call the same methods here, so both follow one set of rules.

import { ask } from "./assistant/dialog.js";
import { BrowserJournal, Coordinator, assess, confirmOrder, findMatches, uncheckedNeeds } from "./holdfast/coordinator.js";
import { DeskClient } from "./holdfast/desk-client.js";
import { addDays, dateLabel, datesBetween, isDate, isoDate, money, slotLabel } from "./holdfast/slots.js";
import { discover } from "./discover.js";
import { View } from "./view.js";

export const NEEDS = {
  stepFree: "Step-free access",
  vegan: "Vegan food",
  nutFree: "Nut-free food",
  halal: "Halal food",
  signing: "Sign language",
};
const ADDED = "holdfast.providers";
const WINDOW_DAYS = 14;
const refuse = (reason, field) => ({ ok: false, reason, ...(field ? { field } : {}) });

export class App {
  /** The one page object. site.js and site-actions.js use it too. */
  static page = null;

  constructor({ providers, sample }) {
    this.sample = sample;
    this.defaults = providers.map((p) => p.id);
    this.desks = new Map();
    this.about = new Map();
    this.approved = new Set();
    for (const provider of [...providers, ...this.loadAdded()]) this.connect(provider);
    const from = addDays(isoDate(), 7);
    this.brief = { from, to: addDays(from, WINDOW_DAYS - 1), party: 38, needs: { stepFree: true, vegan: true, nutFree: true } };
    this.found = null;
    this.chosen = null;
    this.busy = false;
    this.rehearse = null;
    this.hub = new Coordinator(this.desks, { journal: new BrowserJournal(), onChange: () => this.view?.renderPlan() });
    this.hub.restore();
    this.view = new View(this);
  }

  connect(provider) {
    this.desks.set(provider.id, new DeskClient(provider));
  }

  loadAdded() {
    try { return JSON.parse(localStorage.getItem(ADDED)) ?? []; } catch { return []; }
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  get plan() { return this.hub.plan; }

  /** True while a plan holds or is changing something at a business. */
  get engaged() {
    return ["holding", "held", "confirming", "unwinding", "unsettled"].includes(this.plan?.phase);
  }

  /** Plain data for the assistant. */
  getState() {
    const today = isoDate();
    return {
      today: { date: today, label: dateLabel(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) },
      brief: { ...this.brief, needs: this.neededNames() },
      possible_needs: Object.entries(NEEDS).map(([id, label]) => ({ id, label })),
      businesses: [...this.desks.values()].map((d) => ({
        name: d.label, site: d.url.replace(/desk\.html$/, ""), role: this.about.get(d.id)?.role ?? "not asked yet",
        free_undo: this.about.has(d.id) ? undoText(this.about.get(d.id).terms) : "not asked yet",
      })),
      matches: this.matchList(),
      plan: this.planState(),
    };
  }

  neededNames() {
    return Object.keys(this.brief.needs).filter((n) => this.brief.needs[n]);
  }

  matchList(limit = 8) {
    return (this.found?.matches ?? []).slice(0, limit).map((m) => ({
      slot: m.slot, label: slotLabel(m.slot), total: money(m.totalCents),
      parts: m.cells.map((c) => `${c.label}: ${c.option.name}, ${money(c.option.priceCents)}`),
    }));
  }

  planState() {
    const plan = this.plan;
    if (!plan) return null;
    return {
      phase: plan.phase, meaning: PHASES[plan.phase], reason: plan.reason, slot: plan.slot, when: slotLabel(plan.slot),
      people: plan.party, total: money(this.hub.totalCents), total_cents: this.hub.totalCents, safety: assess(plan.legs).text,
      parts: confirmOrder(plan.legs).map((leg) => ({
        business: leg.label, booked: leg.name, price: money(leg.priceCents), state: leg.state, free_undo: undoText(leg.terms),
        ...(leg.reference ? { reference: leg.reference } : {}), ...(leg.reason ? { reason: leg.reason } : {}),
      })),
    };
  }

  // ── Consent ────────────────────────────────────────────────────────────────

  /**
   * Ask before the page first contacts a business. The form's own button lists the
   * businesses beside it, so pressing it is the answer for those.
   */
  async approveContact(purpose) {
    const fresh = [...this.desks.values()].filter((d) => !this.approved.has(d.id));
    if (!fresh.length) return true;
    const yes = await ask({
      title: `Ask ${fresh.length === 1 ? fresh[0].label : `these ${fresh.length} businesses`}?`,
      sentence: `Holdfast will contact ${fresh.length === 1 ? "this site" : "each site"} ${purpose}. It sends dates, the group size and needs, and nothing personal.`,
      rows: fresh.map((d) => [d.label, d.origin]),
      confirm: "Ask them", decline: "Don't contact anyone",
    });
    if (yes) fresh.forEach((d) => this.approved.add(d.id));
    return yes;
  }

  // ── Searching ──────────────────────────────────────────────────────────────

  /** Check a brief without changing anything. */
  checkBrief({ from, to, party, needs = {} }) {
    if (!isDate(from)) return refuse("Give a first date.", "from");
    if (!isDate(to)) return refuse("Give a last date.", "to");
    if (from < isoDate()) return refuse("The first date is in the past.", "from");
    if (to < from) return refuse("The last date is before the first date.", "to");
    if (datesBetween(from, to).length > 28) return refuse("Search at most four weeks at a time.", "to");
    if (!Number.isInteger(party) || party < 1 || party > 200) return refuse("Give a group size from 1 to 200.", "party");
    const unknown = Object.keys(needs).find((n) => !Object.hasOwn(NEEDS, n));
    if (unknown) return refuse(`"${unknown}" is not a need this page knows.`, "needs");
    return { ok: true };
  }

  /** Ask every business for free times, and show where they line up. */
  async search(brief, { approved = false } = {}) {
    const check = this.checkBrief(brief);
    if (!check.ok) return check;
    if (this.engaged) return refuse("A plan is still open. Confirm it or let it go first.");
    if (this.busy) return refuse("A search is already running.");
    if (!approved && !(await this.approveContact("for its free dates and prices"))) return refuse("The visitor chose not to contact the businesses. Nothing was sent.");
    if (approved) this.desks.forEach((d) => this.approved.add(d.id));
    this.brief = { ...brief, needs: { ...brief.needs } };
    this.setBusy(true);
    const answers = await Promise.all([...this.desks.values()].map(async (desk) => {
      try {
        if (!this.about.has(desk.id)) this.about.set(desk.id, await desk.call("describe"));
        const result = await desk.call("query", this.brief);
        return { desk: desk.id, label: desk.label, result };
      } catch {
        return { desk: desk.id, label: desk.label, result: { ok: false, reason: "did not answer" } };
      }
    }));
    this.chosen = null;
    this.hub.plan = null;
    this.setBusy(false);
    const silent = answers.filter((a) => !a.result.ok);
    if (silent.length) {
      this.found = null;
      this.view.render();
      return refuse(`${silent.map((a) => `${a.label} ${a.result.reason}`).join("; ")}. Every business must answer before a date can match.`);
    }
    this.found = findMatches(answers);
    this.view.render();
    return {
      ok: true, matches: this.matchList(), match_count: this.found.matches.length,
      nobody_can_check: uncheckedNeeds(this.brief.needs, [...this.about.values()]).map((n) => NEEDS[n]),
      why_not: this.found.matches.length ? undefined : this.whyNot(),
    };
  }

  /** The commonest reasons that slots do not match, per business. */
  whyNot() {
    const counts = {};
    for (const { cells } of this.found.board) {
      for (const cell of cells) {
        if (!cell.free) {
          const line = `${cell.label}: ${cell.reason}`;
          counts[line] = (counts[line] ?? 0) + 1;
        }
      }
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([line, n]) => `${line} (${n} half days)`);
  }

  choose(slot) {
    if (this.engaged) return refuse("A plan is still open. Confirm it or let it go first.");
    const match = this.found?.matches.find((m) => m.slot === slot);
    if (!match) return refuse("Not every business is free then. Pick a slot from the matches.", "slot");
    this.chosen = match;
    this.hub.plan = null;
    this.view.render();
    return { ok: true };
  }

  // ── Holding and booking ────────────────────────────────────────────────────

  async hold() {
    if (this.engaged) return refuse("A plan is already open.");
    if (!this.chosen) return refuse("Choose a matching slot first.");
    await this.hub.hold(this.chosen, this.brief);
    this.view.render();
    return { ok: this.plan.phase === "held", reason: this.plan.reason, plan: this.planState() };
  }

  /** The read-only check that confirming, and its dialog, both start with. */
  checkConfirm({ totalCents } = {}) {
    if (this.plan?.phase !== "held") return refuse("There is no held plan to confirm. Hold a slot first.");
    if (totalCents !== undefined && totalCents !== this.hub.totalCents) {
      return refuse(`The total is ${money(this.hub.totalCents)}, not ${money(totalCents)}. Read the plan again.`, "totalCents");
    }
    return { ok: true };
  }

  /** What the visitor agrees to, for the dialog. */
  confirmDetails() {
    const legs = confirmOrder(this.plan.legs);
    return {
      title: `Book all ${legs.length} for ${money(this.hub.totalCents)}?`,
      sentence: `${slotLabel(this.plan.slot)}, ${this.plan.party} people. ${assess(legs).text}`,
      rows: [
        ...legs.map((leg, i) => [`${i + 1}. ${leg.label}`, `${leg.name}, ${money(leg.priceCents)}. ${undoText(leg.terms)}. Sent to ${leg.origin}`]),
        ["Total", money(this.hub.totalCents)],
      ],
      exact: legs.map((leg) => `confirm → ${leg.origin}\n${JSON.stringify({ key: leg.key, priceCents: leg.priceCents })}`).join("\n\n"),
      confirm: `Book all ${legs.length}`, decline: "Not yet",
    };
  }

  /** Call it only after the visitor agreed. */
  async confirm(args = {}) {
    const check = this.checkConfirm(args);
    if (!check.ok) return check;
    await this.hub.confirm({ rehearse: this.rehearse ?? undefined });
    this.view.render();
    return { ok: this.plan.phase === "confirmed", reason: this.plan.reason, plan: this.planState() };
  }

  async release() {
    if (this.plan?.phase !== "held") return refuse("There is no held plan to let go.");
    await this.hub.release();
    this.view.render();
    return { ok: true, plan: this.planState() };
  }

  checkUndo() {
    return ["confirmed", "partial"].includes(this.plan?.phase) ? { ok: true } : refuse("There is no confirmed plan to undo.");
  }

  undoDetails() {
    const legs = confirmOrder(this.plan.legs).filter((leg) => leg.state === "confirmed");
    const stays = legs.filter((leg) => leg.undoUntil <= Date.now());
    return {
      title: "Undo this plan?",
      sentence: stays.length
        ? `${stays.map((l) => l.label).join(" and ")} cannot be undone, so that booking and its cost stay with you.`
        : "Every part can still be undone for free.",
      rows: legs.map((leg) => [leg.label, stays.includes(leg) ? `Stays booked, ${money(leg.priceCents)}` : `Undone for free. Sent to ${leg.origin}`]),
      exact: legs.map((leg) => `undo → ${leg.origin}\n${JSON.stringify({ key: leg.key })}`).join("\n\n"),
      confirm: stays.length ? "Undo the rest" : "Undo everything", decline: "Keep the plan",
    };
  }

  async undo() {
    const check = this.checkUndo();
    if (!check.ok) return check;
    await this.hub.cancel();
    this.view.render();
    return { ok: true, plan: this.planState() };
  }

  checkSettle() {
    return this.plan?.phase === "unsettled" ? { ok: true } : refuse("Nothing is waiting to be settled.");
  }

  settleDetails() {
    return {
      title: "Ask what happened?",
      sentence: "Holdfast asks every business what is true now. If every part is still good, it finishes the booking you agreed to. If not, it undoes the rest.",
      rows: this.plan.legs.map((leg) => [leg.label, `${leg.name}, ${money(leg.priceCents)}. ${leg.origin}`]),
      confirm: "Ask and finish", decline: "Not yet",
    };
  }

  async settle() {
    const check = this.checkSettle();
    if (!check.ok) return check;
    await this.hub.resume();
    this.view.render();
    return { ok: this.plan.phase !== "unsettled", reason: this.plan.reason, plan: this.planState() };
  }

  // ── More businesses ────────────────────────────────────────────────────────

  /** Connect any site that publishes a hold desk. */
  async addProvider(url) {
    if (this.engaged) return refuse("Finish or let go of the open plan first.");
    let base;
    try { base = new URL(url); } catch { return refuse("That is not a web address."); }
    const yes = await ask({
      title: "Contact this site?",
      sentence: "Holdfast will read its public agent files and open its hold desk, to see what it offers.",
      rows: [["Site", base.href]], confirm: "Contact it", decline: "Don't contact it",
    });
    if (!yes) return refuse("Nothing was contacted.");
    const found = await discover(base.href);
    if (!found.ok) return found;
    if (this.desks.has(found.provider.id)) return refuse(`${found.provider.label} is already on the list.`);
    this.connect(found.provider);
    this.approved.add(found.provider.id);
    this.about.set(found.provider.id, found.about);
    localStorage.setItem(ADDED, JSON.stringify([...this.loadAdded(), found.provider]));
    this.reset();
    return { ok: true, name: found.provider.label };
  }

  removeProvider(id) {
    if (this.engaged) return refuse("Finish or let go of the open plan first.");
    if (this.desks.size <= 1) return refuse("Keep at least one business.");
    this.desks.get(id)?.close();
    this.desks.delete(id);
    this.about.delete(id);
    localStorage.setItem(ADDED, JSON.stringify(this.loadAdded().filter((p) => p.id !== id)));
    this.reset();
    return { ok: true };
  }

  reset() {
    this.found = null;
    this.chosen = null;
    this.hub.plan = null;
    this.view.render();
  }

  setBusy(busy) {
    this.busy = busy;
    this.view.renderBusy();
  }
}

export const PHASES = {
  holding: "Asking every business to hold its slot",
  held: "Every part is held for free. Nothing is booked yet",
  confirming: "Booking, one business at a time",
  confirmed: "Every part is booked",
  unwinding: "Going back: undoing and releasing",
  released: "The holds were let go. Nothing is booked",
  undone: "One part fell through, so everything was undone. Nothing is booked",
  unsettled: "A business went silent. Nobody should guess what happened",
  partial: "Some parts are still booked because they could not be undone",
};

export function undoText(terms) {
  return terms.undoHours > 0 ? `Free undo for ${terms.undoHours} hours` : "No undo once booked";
}

const settings = await (await fetch(new URL("providers.json", import.meta.url))).json();
App.page = new App(settings);
App.page.view.start();
