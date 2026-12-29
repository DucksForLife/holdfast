import { business } from "./business.js";
import { getOffers, checkDates, store } from "./facts.js";
import { addDays, dateLabel, datesBetween, isoDate, money, slotLabel } from "./holdfast/slots.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function drawOffers() {
  const { offers, facts, booking } = getOffers();
  $("offers").replaceChildren(...offers.map((offer) => {
    const item = make("li");
    item.append(make("h3", offer.name), make("p", offer.detail), make("p", offer.price, "price"),
      make("p", [offer.group, ...offer.suits].join(" · ").replace(/^./, (c) => c.toUpperCase()), "small"));
    return item;
  }));
  $("facts").replaceChildren(...Object.entries({ ...facts, "Undo a booking": booking.undo }).flatMap(([k, v]) => [make("dt", k), make("dd", v)]));
}

function drawDates() {
  const from = addDays(isoDate(), 1);
  const to = addDays(from, 13);
  const party = Number($("party").value);
  const result = checkDates({ from, to, party });
  if (!result.ok) {
    $("dates").replaceChildren(make("p", result.reason));
    return;
  }
  const free = new Set(result.free.map((f) => f.slot));
  const why = new Map(result.not_free.map((line) => [line.slice(0, 13), line.slice(15)]));
  const rows = [make("span"), make("b", "Morning"), make("b", "Afternoon")];
  for (const date of datesBetween(from, to)) {
    rows.push(make("span", dateLabel(date), "date"));
    for (const part of ["am", "pm"]) {
      const slot = `${date}/${part}`;
      rows.push(make("span", free.has(slot) ? "Free" : why.get(slot), free.has(slot) ? "free" : "busy"));
    }
  }
  $("dates").replaceChildren(...rows);
}

const STATES = { held: "Held", confirmed: "Booked", released: "Let go", undone: "Undone", expired: "Hold ran out" };

function drawDesk() {
  const records = store.all().sort((a, b) => b.heldAt - a.heldAt).slice(0, 8);
  $("clear").hidden = !records.length;
  $("desk").replaceChildren(...(records.length ? records.map((r) => {
    const state = r.state === "held" && Date.now() >= r.heldUntil ? "expired" : r.state;
    const item = make("li", undefined, state);
    item.append(make("b", STATES[state]), make("span", `${slotLabel(r.slot)}. ${r.name}, ${r.party} people, ${money(r.priceCents)}`));
    return item;
  }) : [make("li", "No holds in this browser yet.", "empty")]));
}

$("party").value = Math.min(30, business.offers[0].max);
$("party").addEventListener("input", drawDates);
$("clear").addEventListener("click", () => { store.clear(); drawDesk(); drawDates(); });
// A hold made from another tab shows up here at once.
addEventListener("storage", () => { drawDesk(); drawDates(); });
drawOffers();
drawDates();
drawDesk();
