import type { OpenDoc } from "./khata";
import type { InstalmentPlan, Party } from "./types";

/** Days between two YYYY-MM-DD dates (b - a). */
function days(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

/** Overdue this many days or more: the farmer is rated C (pays late). */
export const RATING_C_DAYS = 90;

export type Rating = "A" | "B" | "C";

/** Oldest unpaid bill's days past its due date (0 when nothing is late). */
export function oldestLateDays(docs: OpenDoc[], td: string): number {
  const late = docs.filter((d) => d.due > 0.5 && d.dueDate && d.dueDate < td).map((d) => d.dueDate).sort();
  return late[0] ? days(late[0], td) : 0;
}

/**
 * How well a farmer pays right now, from his open bills only (no guessing):
 * A = nothing past its due date, B = late but under 90 days, C = 90 days or more late,
 * or above his credit limit. Farmers who owe nothing are A. A farmer on an instalment
 * plan is judged by his instalments, not by the old bills the plan covers.
 */
export function farmerRating(p: Party, balance: number, docs: OpenDoc[], td: string): Rating {
  if (balance <= 0.5) return "A";
  const late = lateDays(p, balance, docs, td);
  if (late >= RATING_C_DAYS || (p.creditLimit > 0 && balance > p.creditLimit)) return "C";
  return late > 0 ? "B" : "A";
}

/** Days late, counting instalments (not old bills) for a farmer on a plan. */
export function lateDays(p: Party, balance: number, docs: OpenDoc[], td: string): number {
  if (!p.plan?.parts.length) return oldestLateDays(docs, td);
  if (planState(p.plan, balance, docs, td).ask <= 0.5) return 0;
  const first = p.plan.parts.filter((x) => x.date < td).map((x) => x.date).sort()[0];
  return first ? days(first, td) : 0;
}

/** Money late now: instalments due for a farmer on a plan, else overdue bills. */
export function lateAmount(p: Party, balance: number, docs: OpenDoc[], td: string): number {
  if (p.plan?.parts.length) return planState(p.plan, balance, docs, td).ask;
  return docs.filter((d) => d.due > 0.5 && d.dueDate && d.dueDate < td).reduce((s, d) => s + d.due, 0);
}

/** Harvest time: this month or last month is one of the farmer's harvest months. Farmers pay after selling the crop. */
export function isHarvestTime(p: Party, td: string): boolean {
  const m = p.harvestMonths ?? [];
  if (!m.length) return false;
  const now = Number(td.slice(5, 7));
  const prev = now === 1 ? 12 : now - 1;
  return m.includes(now) || m.includes(prev);
}

export interface PlanState {
  ask: number; // instalments due by today and not yet paid
  next?: { date: string; amount: number }; // next instalment not yet due
  left: number; // instalments still to come after today
}

/**
 * Where a farmer stands on his instalment plan. Money owed beyond the instalments still
 * to come, and beyond new bills (after the plan) that are not yet due, is due now.
 */
export function planState(plan: InstalmentPlan, balance: number, docs: OpenDoc[], td: string): PlanState {
  const future = plan.parts.filter((x) => x.date > td).sort((a, b) => a.date.localeCompare(b.date));
  const futureSum = future.reduce((s, x) => s + x.amount, 0);
  const newNotDue = docs.filter((d) => d.due > 0.5 && d.date >= plan.start && (!d.dueDate || d.dueDate >= td)).reduce((s, d) => s + d.due, 0);
  const ask = Math.max(0, Math.round((balance - futureSum - newNotDue) * 100) / 100);
  return { ask: Math.min(ask, Math.max(0, balance)), next: future[0], left: future.length };
}

/** Split an amount into n instalments, every `gap` days from `first`. Paise go on the last one. */
export function splitPlan(amount: number, n: number, first: string, gap: number): { date: string; amount: number }[] {
  const n2 = Math.max(1, Math.min(12, Math.round(n)));
  const each = Math.floor(amount / n2);
  const out: { date: string; amount: number }[] = [];
  for (let i = 0; i < n2; i++) {
    const d = new Date(`${first}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i * gap);
    const amt = i === n2 - 1 ? Math.round((amount - each * (n2 - 1)) * 100) / 100 : each;
    out.push({ date: d.toISOString().slice(0, 10), amount: amt });
  }
  return out;
}

export interface VillageRow {
  village: string;
  total: number;
  overdue: number;
  farmers: { party: Party; balance: number; overdue: number; lateDays: number }[];
}

/** Money owed by farmers, village by village (most money first), for a collection round. */
export function byVillage(parties: Party[], bal: Map<string, number>, docs: Map<string, OpenDoc[]>, td: string, noVillage: string): VillageRow[] {
  const map = new Map<string, VillageRow>();
  for (const p of parties) {
    if (p.deleted || p.type !== "farmer") continue;
    const balance = bal.get(p.id) ?? 0;
    if (balance <= 0.5) continue;
    const open = docs.get(p.id) ?? [];
    const overdue = lateAmount(p, balance, open, td);
    const key = p.village.trim() || noVillage;
    const v = map.get(key.toLowerCase()) ?? { village: key, total: 0, overdue: 0, farmers: [] };
    v.total += balance;
    v.overdue += overdue;
    v.farmers.push({ party: p, balance, overdue, lateDays: lateDays(p, balance, open, td) });
    map.set(key.toLowerCase(), v);
  }
  const rows = [...map.values()];
  for (const r of rows) r.farmers.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance);
  return rows.sort((a, b) => b.overdue - a.overdue || b.total - a.total);
}
