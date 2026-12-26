import type { OpenDoc } from "./ops";
import type { Party } from "./types";
import { isHarvestTime, planState } from "./credit";

/** Days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

/** The local calendar day (yyyy-mm-dd) of a saved ISO time such as lastRemindedAt. */
export function localDay(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso.slice(0, 10);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export const REMIND_GAP_DAYS = 7; // one reminder per farmer per week at most
export const DUE_SOON_DAYS = 3; // remind a few days before the due date too
/** WhatsApp reminders by hand per day. Many messages from one number in a day can get it blocked. */
export const DAILY_REMIND_LIMIT = 25;
/** Bills this late rarely come back by reminders alone; they go after the others. */
export const VERY_LATE_DAYS = 365;

export interface RemindRow {
  party: Party;
  balance: number;
  overdue: number;
  oldestOverdue: string; // due date of the oldest unpaid overdue bill
  daysOverdue: number;
  nextDue: string; // nearest due date not yet passed
  ask: number; // amount to ask for: the balance, or only the instalments due under a plan
  harvest: boolean; // his crop was harvested this month or last month
  onPlan: boolean; // he has an instalment plan
}

/**
 * Farmers to remind today: money is owed, a phone number is saved, a bill is overdue
 * or falls due within 3 days, and no reminder went in the last 7 days. A farmer who
 * promised to pay on a later date is left alone until then. A farmer on an instalment plan
 * is reminded only for instalments that are due. Farmers at harvest time come first.
 */
export function remindList(parties: Party[], docs: Map<string, OpenDoc[]>, bal: Map<string, number>, td: string): RemindRow[] {
  const rows: RemindRow[] = [];
  for (const p of parties) {
    if (p.deleted || p.type !== "farmer" || !p.phone) continue;
    const balance = bal.get(p.id) ?? 0;
    if (balance <= 0.5) continue;
    if (p.lastRemindedAt && daysBetween(localDay(p.lastRemindedAt), td) < REMIND_GAP_DAYS) continue;
    if (p.followUpDate && p.followUpDate > td) continue;
    const all = docs.get(p.id) ?? [];
    const open = all.filter((d) => d.due > 0.5);
    const harvest = isHarvestTime(p, td);
    if (p.plan?.parts.length) {
      // On a plan: remind only for instalments that fell due (or fall due within 3 days).
      const st = planState(p.plan, balance, all, td);
      const soonPart = st.next && daysBetween(td, st.next.date) <= DUE_SOON_DAYS ? st.next : undefined;
      if (st.ask <= 0.5 && !soonPart) continue;
      const lateParts = p.plan.parts.filter((x) => x.date < td).map((x) => x.date).sort();
      rows.push({
        party: p,
        balance,
        overdue: st.ask,
        oldestOverdue: st.ask > 0.5 ? (lateParts[0] ?? "") : "",
        daysOverdue: st.ask > 0.5 && lateParts[0] ? daysBetween(lateParts[0], td) : 0,
        nextDue: soonPart?.date ?? "",
        ask: st.ask > 0.5 ? st.ask : (soonPart?.amount ?? 0),
        harvest,
        onPlan: true,
      });
      continue;
    }
    const over = open.filter((d) => d.dueDate && d.dueDate < td).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const soon = open.filter((d) => d.dueDate && d.dueDate >= td).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    const overdue = over.reduce((s, d) => s + d.due, 0);
    const dueSoon = !!soon && daysBetween(td, soon.dueDate) <= DUE_SOON_DAYS;
    if (overdue <= 0.5 && !dueSoon) continue;
    rows.push({
      party: p,
      balance,
      overdue,
      oldestOverdue: over[0]?.dueDate ?? "",
      daysOverdue: over[0] ? daysBetween(over[0].dueDate, td) : 0,
      nextDue: soon?.dueDate ?? "",
      ask: balance,
      harvest,
      onPlan: false,
    });
  }
  // Late money first, and among it farmers at harvest time (they have just sold the crop);
  // bills due soon after the late ones; a year or more late last.
  const group = (r: RemindRow) => (r.daysOverdue > VERY_LATE_DAYS ? 3 : r.overdue > 0.5 ? (r.harvest ? 0 : 1) : 2);
  return rows.sort((a, b) => group(a) - group(b) || b.overdue - a.overdue || b.balance - a.balance);
}

export const AGE_BUCKETS = [
  { key: "ageNotDue", from: -Infinity, to: 0 },
  { key: "age1to30", from: 1, to: 30 },
  { key: "age31to60", from: 31, to: 60 },
  { key: "age61to90", from: 61, to: 90 },
  { key: "age90plus", from: 91, to: Infinity },
] as const;

/** Unpaid farmer money by how many days past its due date (bill-wise). */
export function ageing(docs: Map<string, OpenDoc[]>, td: string): { key: string; amount: number; farmers: number }[] {
  const out = AGE_BUCKETS.map((b) => ({ key: b.key as string, amount: 0, ids: new Set<string>() }));
  for (const [id, list] of docs) {
    for (const d of list) {
      if (d.due <= 0.5) continue;
      const late = d.dueDate ? daysBetween(d.dueDate, td) : 0;
      const i = AGE_BUCKETS.findIndex((b) => late >= b.from && late <= b.to);
      out[i].amount += d.due;
      out[i].ids.add(id);
    }
  }
  return out.map((b) => ({ key: b.key, amount: Math.round(b.amount * 100) / 100, farmers: b.ids.size }));
}

/** How many reminders went out today (by hand), from each farmer's last reminder time. */
export function remindedToday(parties: Party[], td: string): number {
  return parties.filter((p) => !p.deleted && p.type === "farmer" && p.lastRemindedAt && localDay(p.lastRemindedAt) === td).length;
}
