// Khata maths with no database: the shop app and the farmer app (Kisan app) both
// use these, so a farmer always sees the same balance and dues as the shop.
import { r2 } from "./calc";
import type { Adjustment, Party, Payment, Purchase, Return, Sale } from "./types";

export interface OpenDoc {
  docId: string;
  no: string;
  date: string;
  dueDate: string;
  amount: number;
  paid: number;
  due: number;
}

export interface PartyData {
  payments: Payment[];
  sales: Sale[];
  purchases: Purchase[];
  returns: Return[];
  adjustments: Adjustment[];
}

export interface LedgerRow {
  date: string;
  kind: string;
  ref: string;
  debit: number; // increases balance
  credit: number; // decreases balance
  balance: number;
  id: string;
}

export function openDocsFrom(party: Party, data: PartyData): OpenDoc[] {
  const alloc = new Map<string, number>();
  let pool = 0;
  const reduceDir = party.type === "farmer" ? "in" : "out";
  for (const p of data.payments) {
    if (p.deleted || p.direction !== reduceDir) continue;
    let used = 0;
    for (const a of p.allocations) {
      alloc.set(a.docId, (alloc.get(a.docId) ?? 0) + a.amount);
      used += a.amount;
    }
    pool += p.amount - used;
  }
  if (party.openingBalance < 0) pool += -party.openingBalance;

  const docs: OpenDoc[] = [];
  if (party.openingBalance > 0) {
    docs.push({
      docId: "opening:" + party.id,
      no: "Opening",
      date: party.createdAt.slice(0, 10),
      dueDate: party.createdAt.slice(0, 10),
      amount: party.openingBalance,
      paid: 0,
      due: 0,
    });
  }
  if (party.type === "farmer") {
    for (const s of data.sales) {
      if (s.status !== "active" || s.credit <= 0) continue;
      docs.push({ docId: s.id, no: s.billNo, date: s.date, dueDate: s.dueDate || s.date, amount: s.credit, paid: 0, due: 0 });
    }
  } else {
    for (const p of data.purchases) {
      if (p.status !== "active") continue;
      docs.push({ docId: p.id, no: p.billNo, date: p.date, dueDate: p.dueDate || p.date, amount: p.total, paid: 0, due: 0 });
    }
  }
  // Interest and other charges are bills of their own; discounts and credits settle bills.
  for (const a of data.adjustments ?? []) {
    if (a.deleted) continue;
    if (a.amount > 0) docs.push({ docId: a.id, no: a.refNo || a.kind, date: a.date, dueDate: a.date, amount: a.amount, paid: 0, due: 0 });
    else pool += -a.amount;
  }
  docs.sort((a, b) => a.date.localeCompare(b.date) || (a.no === "Opening" ? -1 : 0));
  for (const d of docs) {
    d.paid = r2(alloc.get(d.docId) ?? 0);
    d.due = r2(d.amount - d.paid);
  }
  // Credit returns reduce their own bill first.
  for (const r of data.returns) {
    if (r.deleted || r.settle !== "credit") continue;
    const d = docs.find((x) => x.docId === r.refId);
    const use = d ? Math.min(Math.max(d.due, 0), r.total) : 0;
    if (d && use > 0) {
      d.paid = r2(d.paid + use);
      d.due = r2(d.due - use);
    }
    pool += r.total - use;
  }
  // Leftover credit settles the oldest bills.
  pool = r2(pool);
  for (const d of docs) {
    if (pool <= 0) break;
    if (d.due <= 0) continue;
    const use = Math.min(d.due, pool);
    d.paid = r2(d.paid + use);
    d.due = r2(d.due - use);
    pool = r2(pool - use);
  }
  return docs;
}

/** Party ledger. Balance > 0 = farmer owes shop / shop owes supplier. */
export function ledgerFrom(party: Party, data: PartyData): { rows: LedgerRow[]; balance: number } {
  const rows: Omit<LedgerRow, "balance">[] = [];
  if (party.openingBalance) {
    rows.push({
      date: party.createdAt.slice(0, 10),
      kind: "opening",
      ref: "",
      debit: Math.max(party.openingBalance, 0),
      credit: Math.max(-party.openingBalance, 0),
      id: "opening",
    });
  }
  if (party.type === "farmer") {
    for (const s of data.sales) {
      if (s.status !== "active") continue;
      rows.push({ date: s.date, kind: "sale", ref: s.billNo, debit: s.total, credit: 0, id: s.id });
      if (s.paidCash + s.paidUpi > 0)
        rows.push({ date: s.date, kind: "paid_at_bill", ref: s.billNo, debit: 0, credit: r2(s.paidCash + s.paidUpi), id: s.id + ":p" });
    }
  } else {
    for (const p of data.purchases) {
      if (p.status !== "active") continue;
      rows.push({ date: p.date, kind: "purchase", ref: p.billNo, debit: p.total, credit: 0, id: p.id });
    }
  }
  for (const p of data.payments) {
    if (p.deleted) continue;
    const isReduce = (party.type === "farmer" && p.direction === "in") || (party.type === "supplier" && p.direction === "out");
    rows.push({
      date: p.date,
      kind: "payment",
      ref: [p.mode.toUpperCase(), p.reference].filter(Boolean).join(" "),
      debit: isReduce ? 0 : p.amount,
      credit: isReduce ? p.amount : 0,
      id: p.id,
    });
  }
  for (const r of data.returns) {
    if (r.deleted) continue;
    rows.push({ date: r.date, kind: "return", ref: r.refNo, debit: 0, credit: r.total, id: r.id });
    if (r.settle === "cash") rows.push({ date: r.date, kind: "refund", ref: r.refNo, debit: r.total, credit: 0, id: r.id + ":c" });
  }
  for (const a of data.adjustments ?? []) {
    if (a.deleted) continue;
    rows.push({ date: a.date, kind: a.kind, ref: [a.refNo, a.note].filter(Boolean).join(" · "), debit: Math.max(a.amount, 0), credit: Math.max(-a.amount, 0), id: a.id });
  }
  rows.sort((a, b) => (a.kind === "opening" ? -1 : b.kind === "opening" ? 1 : a.date.localeCompare(b.date)));
  let bal = 0;
  const out = rows.map((r) => {
    bal = r2(bal + r.debit - r.credit);
    return { ...r, balance: bal };
  });
  return { rows: out, balance: bal };
}
