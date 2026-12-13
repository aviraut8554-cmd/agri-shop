import type { OpenDoc } from "./ops";
import type { Party } from "./types";

/** Days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export const REMIND_GAP_DAYS = 7; // one reminder per farmer per week at most
export const DUE_SOON_DAYS = 3; // remind a few days before the due date too

export interface RemindRow {
  party: Party;
  balance: number;
  overdue: number;
  oldestOverdue: string; // due date of the oldest unpaid overdue bill
  daysOverdue: number;
  nextDue: string; // nearest due date not yet passed
}

/**
 * Farmers to remind today: money is owed, a phone number is saved, a bill is overdue
 * or falls due within 3 days, and no reminder went in the last 7 days. A farmer who
 * promised to pay on a later date is left alone until then. Most overdue first.
 */
export function remindList(parties: Party[], docs: Map<string, OpenDoc[]>, bal: Map<string, number>, td: string): RemindRow[] {
  const rows: RemindRow[] = [];
  for (const p of parties) {
    if (p.deleted || p.type !== "farmer" || !p.phone) continue;
    const balance = bal.get(p.id) ?? 0;
    if (balance <= 0.5) continue;
    if (p.lastRemindedAt && daysBetween(p.lastRemindedAt.slice(0, 10), td) < REMIND_GAP_DAYS) continue;
    if (p.followUpDate && p.followUpDate > td) continue;
    const open = (docs.get(p.id) ?? []).filter((d) => d.due > 0.5);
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
    });
  }
  return rows.sort((a, b) => b.daysOverdue - a.daysOverdue || b.overdue - a.overdue);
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
