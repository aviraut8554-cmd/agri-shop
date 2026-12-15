// The owner's dashboard (PC): day-by-day money and the few things that need attention.
import { addDays, r2 } from "./calc";
import { allRows, db, today } from "./db";
import { cashBook, openDocsAll, stockByBatch } from "./ops";
import type { Range } from "./insights";

export interface DayRow {
  date: string;
  sales: number;
  cash: number;
  upi: number;
  credit: number; // udhaar given on bills
  recovered: number; // udhaar paid by farmers
  expenses: number;
  toBank: number;
  toHome: number;
  drawer: number | null; // counted at close, or now for an open today
  closed: boolean;
}

export interface Attention {
  late90: { farmers: number; amount: number };
  suppliersWeek: { suppliers: number; amount: number };
  low: number;
  expiring30: { batches: number; value: number };
}

export interface DashboardExtra {
  days: DayRow[]; // newest first
  drawerNow: number;
  toBank: number;
  toHome: number;
  attention: Attention;
}

export async function dashboardExtra(r: Range): Promise<DashboardExtra> {
  const td = today();
  const between = <T,>(t: import("dexie").Table<T, string>) => t.where("date").between(r.from, r.to, true, true).toArray();
  const [sales, payments, expenses, moves, closings, parties, now] = await Promise.all([
    between(db.sales),
    between(db.payments),
    between(db.expenses),
    between(db.cashMoves),
    between(db.dayClosings),
    allRows(db.parties),
    cashBook(td),
  ]);
  const farmer = new Set(parties.filter((p) => p.type === "farmer").map((p) => p.id));
  const by = new Map<string, DayRow>();
  for (let d = r.to; d >= r.from; d = addDays(d, -1)) {
    by.set(d, { date: d, sales: 0, cash: 0, upi: 0, credit: 0, recovered: 0, expenses: 0, toBank: 0, toHome: 0, drawer: null, closed: false });
  }
  for (const s of sales) {
    const x = by.get(s.date);
    if (!x || s.status !== "active") continue;
    x.sales += s.total;
    x.cash += s.paidCash;
    x.upi += s.paidUpi;
    x.credit += s.credit;
  }
  for (const p of payments) {
    const x = by.get(p.date);
    if (x && !p.deleted && p.direction === "in" && farmer.has(p.partyId)) x.recovered += p.amount;
  }
  for (const e of expenses) {
    const x = by.get(e.date);
    if (x && !e.deleted) x.expenses += e.amount;
  }
  for (const m of moves) {
    const x = by.get(m.date);
    if (!x || m.deleted) continue;
    if (m.kind === "bank") x.toBank += m.amount;
    if (m.kind === "home") x.toHome += m.amount;
  }
  for (const c of closings) {
    const x = by.get(c.date);
    if (x && !c.deleted) {
      x.closed = true;
      x.drawer = c.countedCash;
    }
  }
  const today_ = by.get(td);
  if (today_ && !today_.closed) today_.drawer = now.closing;
  const days = [...by.values()].map((x) => ({
    ...x, sales: r2(x.sales), cash: r2(x.cash), upi: r2(x.upi), credit: r2(x.credit), recovered: r2(x.recovered),
    expenses: r2(x.expenses), toBank: r2(x.toBank), toHome: r2(x.toHome),
  }));

  // Things to look at, whatever range is picked.
  const [farmerDocs, supplierDocs, products, batches, qty] = await Promise.all([
    openDocsAll("farmer"),
    openDocsAll("supplier"),
    allRows(db.products),
    allRows(db.batches),
    stockByBatch(),
  ]);
  const late = addDays(td, -90);
  let lateFarmers = 0, lateAmount = 0;
  for (const docs of farmerDocs.values()) {
    const amt = docs.filter((d) => d.due > 0.5 && d.dueDate < late).reduce((s, d) => s + d.due, 0);
    if (amt > 0) { lateFarmers++; lateAmount += amt; }
  }
  const week = addDays(td, 7);
  let sup = 0, supAmt = 0;
  for (const docs of supplierDocs.values()) {
    const amt = docs.filter((d) => d.due > 0.5 && d.dueDate <= week).reduce((s, d) => s + d.due, 0);
    if (amt > 0) { sup++; supAmt += amt; }
  }
  const perProduct = new Map<string, number>();
  for (const b of batches) if (!b.deleted) perProduct.set(b.productId, (perProduct.get(b.productId) ?? 0) + (qty.get(b.id) ?? 0));
  const low = products.filter((p) => !p.deleted && p.active && (perProduct.get(p.id) ?? 0) <= p.reorderLevel).length;
  const in30 = addDays(td, 30);
  const exp = batches.filter((b) => !b.deleted && b.expiry && b.expiry >= td && b.expiry <= in30 && (qty.get(b.id) ?? 0) > 0);
  return {
    days,
    drawerNow: now.closing,
    toBank: r2(days.reduce((s, d) => s + d.toBank, 0)),
    toHome: r2(days.reduce((s, d) => s + d.toHome, 0)),
    attention: {
      late90: { farmers: lateFarmers, amount: r2(lateAmount) },
      suppliersWeek: { suppliers: sup, amount: r2(supAmt) },
      low,
      expiring30: { batches: exp.length, value: r2(exp.reduce((s, b) => s + (qty.get(b.id) ?? 0) * b.purchaseRate, 0)) },
    },
  };
}
