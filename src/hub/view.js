// Draws the planner. It keeps no state of its own and calls App for every change.

import { ask } from "./assistant/dialog.js";
import { assess, confirmOrder, uncheckedNeeds } from "./holdfast/coordinator.js";
import { PARTS, dateLabel, money, parseSlot, slotLabel } from "./holdfast/slots.js";
import { NEEDS, PHASES, undoText } from "./app.js";

const $ = (selector) => document.querySelector(selector);

/** el("p", {class: "fine"}, "text", child): text is always set as text, never as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "style") for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const STATES = {
  planned: "Free", asking: "Asking", held: "Held", confirming: "Booking", confirmed: "Booked",
  refused: "Refused", released: "Let go", undone: "Undone", expired: "Hold ran out", unknown: "No answer", none: "Not booked",
};

export class View {
  constructor(app) { this.app = app; }

  start() {
    const { app } = this;
    $("#needs").append(...Object.entries(NEEDS).map(([id, label]) =>
      el("label", { class: "chip" }, el("input", { type: "checkbox", name: "need", value: id }), el("span", {}, label))));
    this.fillBrief();
    $("#brief").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.search();
    });
    $("#add-provider").addEventListener("click", () => this.add($("#provider-url").value));
    $("#add-sample").addEventListener("click", () => this.add(app.sample.site));
    $("#demo").addEventListener("click", () => void this.demo());
    setInterval(() => this.tick(), 1000);
    this.render();
  }

  fillBrief() {
    const { brief } = this.app;
    $("#party").value = brief.party;
    $("#from").value = brief.from;
    $("#to").value = brief.to;
    for (const box of document.querySelectorAll("[name=need]")) box.checked = Boolean(brief.needs[box.value]);
  }

  readBrief() {
    const needs = Object.fromEntries([...document.querySelectorAll("[name=need]:checked")].map((b) => [b.value, true]));
    return { party: Number($("#party").value), from: $("#from").value, to: $("#to").value, needs };
  }

  async search() {
    const result = await this.app.search(this.readBrief(), { approved: true });
    $("#brief-message").textContent = result.ok ? "" : result.reason;
    return result;
  }

  async add(url) {
    const message = $("#add-message");
    message.textContent = "";
    const result = await this.app.addProvider(url);
    message.textContent = result.ok ? `${result.name} joined. Ask for free dates again.` : result.reason;
  }

  /** The guided run: a real search and real holds, then the last business refuses. */
  async demo() {
    const button = $("#demo");
    button.disabled = true;
    try {
      if (this.app.plan?.phase === "held") await this.app.release();
      if (this.app.engaged) {
        $("#plan").scrollIntoView({ block: "start" });
        return;
      }
      $("#planner").scrollIntoView({ block: "start" });
      if (!(await this.search()).ok || !this.app.found.matches.length) return;
      await pause(900);
      this.app.choose(this.app.found.matches[0].slot);
      await pause(900);
      if (!(await this.app.hold()).ok) return;
      const last = confirmOrder(this.app.plan.legs).at(-1);
      this.app.rehearse = { desk: last.desk, mode: "refuse" };
      this.renderPlan();
      $("#plan").scrollIntoView({ block: "center" });
      await pause(1200);
      await this.confirm();
    } finally {
      button.disabled = false;
    }
  }

  // ── Drawing ────────────────────────────────────────────────────────────────

  render() {
    this.fillBrief();
    this.renderProviders();
    this.renderBoard();
    this.renderPlan();
  }

  renderBusy() {
    $("#search").disabled = this.app.busy;
    $("#board").classList.toggle("waiting", this.app.busy);
    if (this.app.busy) $("#board-note").textContent = `Asking ${this.app.desks.size} businesses…`;
  }

  renderProviders() {
    const { app } = this;
    $("#providers").replaceChildren(...[...app.desks.values()].map((desk) => el("li", {},
      el("a", { href: desk.url.replace(/desk\.html$/, ""), target: "_blank", rel: "noopener" }, desk.label),
      el("small", {}, desk.site.replace(/^https?:\/\/|\/$/g, "")),
      app.defaults.includes(desk.id) ? null : el("button", { type: "button", class: "link", onclick: () => app.removeProvider(desk.id) }, "Remove"))));
    $("#add-sample").hidden = app.desks.has(app.sample.site);
  }

  renderBoard() {
    const board = $("#board");
    const note = $("#board-note");
    const { found, desks, chosen } = this.app;
    if (!found) {
      board.replaceChildren(el("p", { class: "board-empty" }, `Ask for free dates to see where ${desks.size} calendars line up.`));
      note.textContent = "";
      return;
    }
    const slots = found.board;
    const rows = [...desks.values()];
    const grid = el("div", { class: "grid", style: { "--cols": slots.length } });
    const at = (row, column, node) => {
      node.style.gridRow = String(row);
      node.style.gridColumn = node.classList.contains("day") ? `${column} / span 2` : String(column);
      grid.append(node);
    };
    slots.forEach(({ slot }, i) => {
      if (i % 2) return;
      const { date } = parseSlot(slot);
      at(1, i + 2, el("div", { class: "day" }, dateLabel(date, { weekday: "short" }), el("b", {}, dateLabel(date, { day: "numeric" })), dateLabel(date, { month: "short" })));
    });
    rows.forEach((desk, r) => {
      const cells = slots.map((s) => s.cells.find((c) => c.desk === desk.id));
      at(r + 2, 1, el("div", { class: "name" }, desk.label, el("small", {}, this.app.about.get(desk.id)?.role ?? "")));
      cells.forEach((cell, i) => {
        const classes = ["cell", cell.free && "free", cell.free && !cells[i - 1]?.free && "start", cell.free && !cells[i + 1]?.free && "end"];
        const about = `${desk.label}, ${slotLabel(slots[i].slot)}: ${cell.free ? `${cell.option.name}, ${money(cell.option.priceCents)}` : cell.reason}`;
        at(r + 2, i + 2, el("div", { class: classes.filter(Boolean).join(" "), title: about }, el("i")));
      });
    });
    slots.forEach((s, i) => {
      at(rows.length + 3, i + 2, el("div", { class: "part", "aria-hidden": "true" }, parseSlot(s.slot).part));
      if (!s.match) return;
      const pick = el("button", {
        type: "button", class: "pick", "aria-pressed": String(chosen?.slot === s.slot || this.app.plan?.slot === s.slot),
        "aria-label": `${slotLabel(s.slot)}, ${money(s.totalCents)} in total. Choose`, title: `${slotLabel(s.slot)}: ${money(s.totalCents)}`,
        onclick: () => this.pick(s.slot),
      });
      pick.style.gridRow = `2 / span ${rows.length}`;
      pick.style.gridColumn = String(i + 2);
      grid.append(pick);
      at(rows.length + 2, i + 2, el("div", { class: slots[i - 1]?.match ? "price low" : "price" }, `€${Math.round(s.totalCents / 100)}`));
    });
    board.replaceChildren(grid);
    const unchecked = uncheckedNeeds(this.app.brief.needs, [...this.app.about.values()]).map((n) => NEEDS[n].toLowerCase());
    const count = found.matches.length;
    note.textContent = [
      count ? `${count} ${count === 1 ? "half day works" : "half days work"} for everyone. Pick an amber one.` : `Nothing lines up. ${this.app.whyNot().slice(0, 2).join(". ")}.`,
      unchecked.length ? `Nobody on this list can check: ${unchecked.join(", ")}.` : "",
    ].join(" ");
  }

  pick(slot) {
    const result = this.app.choose(slot);
    if (!result.ok) $("#board-note").textContent = result.reason;
  }

  renderPlan() {
    const box = $("#plan");
    const { app } = this;
    const { plan, chosen } = app;
    box.hidden = !plan && !chosen;
    if (box.hidden) return;
    const legs = confirmOrder(plan?.legs ?? chosen.cells.map((c) => ({
      desk: c.desk, label: c.label, name: c.option.name, detail: c.option.detail, priceCents: c.option.priceCents, terms: c.terms, state: "planned",
    })));
    // Once a plan is over, only the parts that are still booked cost anything.
    const over = ["released", "undone", "partial"].includes(plan?.phase);
    const total = legs.reduce((sum, leg) => sum + (over && leg.state !== "confirmed" ? 0 : leg.priceCents), 0);
    const logOpen = box.querySelector(".log")?.open ?? true;
    box.replaceChildren(
      el("div", {},
        el("h3", {}, slotLabel(plan?.slot ?? chosen.slot)),
        el("p", { class: "plan-sub" }, `${plan?.party ?? app.brief.party} people, ${PARTS[parseSlot(plan?.slot ?? chosen.slot).part].hours}. Booked in this order:`),
        el("ol", { class: "legs" }, legs.map((leg, i) => this.leg(leg, i)))),
      el("div", { class: "decide" },
        el("p", { class: "total" }, el("small", {}, over ? "To pay" : "Total"), money(total)),
        this.outcome(legs), this.buttons(legs)),
      plan ? this.log(plan, logOpen) : "",
    );
  }

  leg(leg, i) {
    return el("li", { class: `leg s-${leg.state}` },
      el("span", { class: "num" }, String(i + 1)),
      el("span", {}, el("b", {}, leg.label), " ", el("span", { class: "state" }, STATES[leg.state] ?? leg.state)),
      el("span", { class: "cost" }, money(leg.priceCents)),
      el("p", {}, `${leg.name}. ${leg.detail ?? ""}`),
      el("p", {}, leg.reference && leg.state === "confirmed" ? `Reference ${leg.reference}. ${undoText(leg.terms)}` : leg.reason && leg.state === "refused" ? leg.reason : undoText(leg.terms)));
  }

  outcome(legs) {
    const { plan } = this.app;
    if (!plan) return el("p", {}, assess(legs).text);
    const tone = { confirmed: "good", undone: "good", released: "", unsettled: "warn", partial: "bad", held: "warn" }[plan.phase] ?? "";
    const headline = plan.phase === "undone" ? "Nothing is booked, nothing to pay" : PHASES[plan.phase];
    const body = plan.phase === "held"
      ? [el("span", { class: "timer", id: "timer" }, this.timeLeft()), " ", assess(legs).text]
      : [plan.reason ?? (plan.phase === "confirmed" ? "All references are below each business." : "")];
    return el("div", { class: `outcome ${tone}`, role: "status" }, el("strong", {}, headline), ...body);
  }

  timeLeft() {
    const until = Math.min(...this.app.plan.legs.filter((l) => l.state === "held").map((l) => l.heldUntil));
    const left = Math.max(0, Math.round((until - Date.now()) / 1000));
    return left ? `The first hold ends in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}.` : "A hold has run out.";
  }

  tick() {
    const timer = $("#timer");
    if (timer && this.app.plan?.phase === "held") timer.textContent = this.timeLeft();
  }

  buttons(legs) {
    const { app } = this;
    const button = (text, onclick, kind = "primary") => el("button", { type: "button", class: kind, onclick }, text);
    const phase = app.plan?.phase;
    if (!phase) return el("div", { class: "buttons" }, button(`Hold all ${legs.length} for free`, () => app.hold()));
    if (phase === "held") {
      return el("div", { class: "decide" },
        el("div", { class: "buttons" }, button(`Book all ${legs.length}`, () => this.confirm()), button("Let go", () => app.release(), "secondary")),
        this.rehearsal(legs));
    }
    if (phase === "confirmed" || phase === "partial") return el("div", { class: "buttons" }, button("Undo this plan", () => this.undo(), "secondary"), button("Plan another", () => this.again(), "secondary"));
    if (phase === "unsettled") return el("div", { class: "buttons" }, button("Ask what happened", () => this.settle()));
    if (phase === "released" || phase === "undone") return el("div", { class: "buttons" }, button("Look for another date", () => this.again()));
    return "";
  }

  rehearsal(legs) {
    const { app } = this;
    const [first, last] = [legs[0], legs.at(-1)];
    const middle = legs[Math.floor(legs.length / 2)];
    const choices = [
      [null, "Nothing goes wrong"],
      [{ desk: last.desk, mode: "refuse" }, `${last.label} refuses at the last moment`],
      [{ desk: first.desk, mode: "lost-reply" }, `${first.label} books, but its reply is lost`],
      [{ desk: middle.desk, mode: "outage" }, `${middle.label} goes silent for 25 seconds`],
    ];
    const current = choices.findIndex(([r]) => r?.desk === app.rehearse?.desk && r?.mode === app.rehearse?.mode);
    const select = el("select", { onchange: (event) => { app.rehearse = choices[event.target.value][0]; } },
      choices.map(([, text], i) => el("option", { value: i, selected: i === Math.max(0, current) }, text)));
    return el("label", { class: "rehearse" }, "Rehearse a failure (demo businesses only)", select);
  }

  async confirm() {
    const check = this.app.checkConfirm();
    if (check.ok && await ask(this.app.confirmDetails())) await this.app.confirm();
  }

  async undo() {
    if (await ask(this.app.undoDetails())) await this.app.undo();
  }

  async settle() {
    if (await ask(this.app.settleDetails())) await this.app.settle();
  }

  async again() {
    this.app.rehearse = null;
    this.app.hub.journal.clear();
    this.app.reset();
    await this.search();
    $("#planner").scrollIntoView({ block: "start" });
  }

  log(plan, open) {
    const entries = plan.log.filter((e) => e.text);
    return el("details", { class: "log", open }, el("summary", {}, "What was sent, and what came back"),
      el("ol", {}, entries.map((e) => el("li", {},
        el("time", {}, new Date(e.at).toLocaleTimeString("en-GB")), el("span", {}, e.label ?? "Holdfast"), el("span", { class: e.kind }, e.text)))));
  }
}

function pause(ms) {
  return new Promise((done) => setTimeout(done, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));
}
