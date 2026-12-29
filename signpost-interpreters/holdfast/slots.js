// Slots, money and small helpers shared by desks and hubs.
// A slot is a half day: "2027-01-14/am" or "2027-01-14/pm".

export const PARTS = {
  am: { label: "morning", hours: "09:00–12:30" },
  pm: { label: "afternoon", hours: "13:00–16:30" },
};

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The local calendar date of a time, as YYYY-MM-DD. */
export function isoDate(time = Date.now()) {
  const d = new Date(time);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isDate(text) {
  if (typeof text !== "string" || !DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 is Sunday, 6 is Saturday. */
export function weekday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function datesBetween(from, to, limit = 31) {
  const dates = [];
  for (let d = from; d <= to && dates.length < limit; d = addDays(d, 1)) dates.push(d);
  return dates;
}

export function parseSlot(slot) {
  const [date, part, extra] = String(slot).split("/");
  if (!isDate(date) || !Object.hasOwn(PARTS, part ?? "") || extra !== undefined) return null;
  return { date, part };
}

export function dateLabel(date, options = { weekday: "short", day: "numeric", month: "short" }) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}

export function slotLabel(slot) {
  const parsed = parseSlot(slot);
  if (!parsed) return String(slot);
  const day = dateLabel(parsed.date, { weekday: "long", day: "numeric", month: "long" });
  return `${day}, ${PARTS[parsed.part].label}`;
}

export function money(cents) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** A small stable hash (FNV-1a), for repeatable demo calendars. */
export function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  return h >>> 0;
}
