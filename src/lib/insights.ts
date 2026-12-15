import { addDays, daysBetween, r2 } from "./calc";
import { allRows, db, today } from "./db";
import { openDocsAll, stockByBatch } from "./ops";
import type { Category, Sale } from "./types";

export interface Range {
  from: string; // inclusive yyyy-mm-dd
  to: string; // inclusive
}

export interface Kpis {
  sales: number; // net of sales returns, GST inclusive
  taxable: number; // net taxable value (excl. GST)
  cost: number; // purchase cost of goods sold
  grossProfit: number;
  marginPct: number; // gross profit / taxable
  bills: number;
  avgBill: number;
  itemsPerBill: number;
  discount: number; // rupees given as discount
  cashUpi: number; // paid at the counter
  credit: number; // credit given on bills
  recovered: number; // farmer payments received
  collection: number; // cashUpi + recovered
  returns: number;
  expenses: number;
  netProfit: number; // gross profit - expenses
  purchases: number;
  newFarmers: number;
  activeFarmers: number;
}

export interface Row {
  key: string;
  label: string;
  sales: number;
  profit: number;
  qty?: number;
  bills?: number;
  taxable?: number;
}

export interface Insights {
  range: Range;
  prevRange: Range;
  kpis: Kpis;
  prev: Kpis;
  trend: { label: string; sales: number; profit: number; credit: number; recovered: number }[];
  trendUnit: "hour" | "day" | "week";
  mix: { cash: number; upi: number; credit: number };
  categories: Row[];
  products: Row[];
  companies: Row[];
  farmers: Row[];
  villages: Row[];
  staff: Row[];
  suppliers: Row[];
  dues: { total: number; overdue: number; buckets: [number, number, number, number]; farmers: number };
  stock: { value: number; deadValue: number; deadCount: number; expiringValue: number; expiredValue: number; coverDays: number | null };
}

export function rangeLength(r: Range) {
  return daysBetween(r.from, r.to) + 1;
}

export function previousRange(r: Range): Range {
  const n = rangeLength(r);
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}

/** Financial year (April–March) start for a date. */
export function fyStart(d: string) {
  const [y, m] = d.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

async function loadRange(r: Range) {
  const [sales, returns, payments, expenses, purchases] = await Promise.all([
    db.sales.where("date").between(r.from, r.to, true, true).toArray(),
    db.returns.where("date").between(r.from, r.to, true, true).toArray(),
    db.payments.where("date").between(r.from, r.to, true, true).toArray(),
    db.expenses.where("date").between(r.from, r.to, true, true).toArray(),
    db.purchases.where("date").between(r.from, r.to, true, true).toArray(),
  ]);
  return {
    sales: sales.filter((s) => s.status === "active"),
    returns: returns.filter((x) => !x.deleted),
    payments: payments.filter((p) => !p.deleted),
    expenses: expenses.filter((e) => !e.deleted),
    purchases: purchases.filter((p) => p.status === "active"),
  };
}

type Data = Awaited<ReturnType<typeof loadRange>>;

function kpisOf(d: Data, cost: Map<string, number>, firstSaleByFarmer: Map<string, string>, r: Range): Kpis {
  let gross = 0, taxable = 0, cogs = 0, discount = 0, items = 0, cashUpi = 0, credit = 0;
  for (const s of d.sales) {
    gross += s.total;
    cashUpi += s.paidCash + s.paidUpi;
    credit += s.credit;
    for (const i of s.items) {
      taxable += i.taxable;
      cogs += (cost.get(i.batchId) ?? 0) * i.qty;
      items++;
      if (i.discountPct) discount += (i.qty * i.rate * i.discountPct) / 100;
    }
  }
  let returns = 0;
  for (const x of d.returns) {
    if (x.kind !== "sale") continue;
    returns += x.total;
    for (const i of x.items) {
      taxable -= i.taxable;
      cogs -= (cost.get(i.batchId) ?? 0) * i.qty;
    }
  }
  const recovered = d.payments.filter((p) => p.direction === "in").reduce((s, p) => s + p.amount, 0);
  const expenses = d.expenses.reduce((s, e) => s + e.amount, 0);
  const purchases = d.purchases.reduce((s, p) => s + p.total, 0);
  const gp = taxable - cogs;
  const farmers = new Set(d.sales.filter((s) => s.partyId).map((s) => s.partyId));
  let newFarmers = 0;
  for (const f of farmers) {
    const first = firstSaleByFarmer.get(f);
    if (first && first >= r.from && first <= r.to) newFarmers++;
  }
  const bills = d.sales.length;
  return {
    sales: r2(gross - returns),
    taxable: r2(taxable),
    cost: r2(cogs),
    grossProfit: r2(gp),
    marginPct: taxable > 0 ? r2((gp / taxable) * 100) : 0,
    bills,
    avgBill: bills ? r2(gross / bills) : 0,
    itemsPerBill: bills ? r2(items / bills) : 0,
    discount: r2(discount),
    cashUpi: r2(cashUpi),
    credit: r2(credit),
    recovered: r2(recovered),
    collection: r2(cashUpi + recovered),
    returns: r2(returns),
    expenses: r2(expenses),
    netProfit: r2(gp - expenses),
    purchases: r2(purchases),
    newFarmers,
    activeFarmers: farmers.size,
  };
}

function group(sales: Sale[], cost: Map<string, number>, keyOf: (s: Sale, i: Sale["items"][number]) => [string, string] | null, withQty = false): Row[] {
  const m = new Map<string, Row & { billSet: Set<string> }>();
  for (const s of sales) {
    for (const i of s.items) {
      const k = keyOf(s, i);
      if (!k) continue;
      const row = m.get(k[0]) ?? { key: k[0], label: k[1], sales: 0, profit: 0, qty: 0, taxable: 0, billSet: new Set<string>() };
      row.sales += i.amount;
      row.taxable = (row.taxable ?? 0) + i.taxable;
      row.profit += i.taxable - (cost.get(i.batchId) ?? 0) * i.qty;
      row.qty = (row.qty ?? 0) + i.qty;
      row.billSet.add(s.id);
      m.set(k[0], row);
    }
  }
  return [...m.values()]
    .map(({ billSet, ...r }) => ({ ...r, sales: r2(r.sales), profit: r2(r.profit), taxable: r2(r.taxable ?? 0), qty: withQty ? r2(r.qty ?? 0) : undefined, bills: billSet.size }))
    .sort((a, b) => b.sales - a.sales);
}

/** Everything the Business Insights screen shows, for a date range. */
export async function computeInsights(range: Range): Promise<Insights> {
  const prevRange = previousRange(range);
  const [cur, prv, batches, products, parties, allSalesIdx] = await Promise.all([
    loadRange(range),
    loadRange(prevRange),
    allRows(db.batches),
    allRows(db.products),
    allRows(db.parties),
    db.sales.orderBy("date").toArray(),
  ]);
  const cost = new Map(batches.map((b) => [b.id, b.purchaseRate]));
  const pmap = new Map(products.map((p) => [p.id, p]));
  const party = new Map(parties.map((p) => [p.id, p]));
  const firstSale = new Map<string, string>();
  for (const s of allSalesIdx) if (s.status === "active" && s.partyId && !firstSale.has(s.partyId)) firstSale.set(s.partyId, s.date);

  const kpis = kpisOf(cur, cost, firstSale, range);
  const prev = kpisOf(prv, cost, firstSale, prevRange);

  /* Trend: by hour for one day, by day up to 62 days, else by week. */
  const len = rangeLength(range);
  const trendUnit: Insights["trendUnit"] = len === 1 ? "hour" : len <= 62 ? "day" : "week";
  const buckets = new Map<string, { label: string; sales: number; profit: number; credit: number; recovered: number }>();
  const bucketOf = (date: string, iso?: string): [string, string] => {
    if (trendUnit === "hour") {
      const h = iso ? new Date(iso).getHours() : 0;
      return [String(h).padStart(2, "0"), `${h}:00`];
    }
    if (trendUnit === "day") return [date, date.slice(8, 10) + "/" + date.slice(5, 7)];
    const w = Math.floor(daysBetween(range.from, date) / 7);
    const start = addDays(range.from, w * 7);
    return [start, start.slice(8, 10) + "/" + start.slice(5, 7)];
  };
  // Pre-fill so empty days show as zero.
  if (trendUnit === "hour") for (let h = 6; h <= 21; h++) buckets.set(String(h).padStart(2, "0"), { label: `${h}:00`, sales: 0, profit: 0, credit: 0, recovered: 0 });
  else for (let d = range.from; d <= range.to; d = addDays(d, trendUnit === "day" ? 1 : 7)) {
    const [k, label] = bucketOf(d);
    buckets.set(k, { label, sales: 0, profit: 0, credit: 0, recovered: 0 });
  }
  const bucket = (k: string, label: string) => {
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = { label, sales: 0, profit: 0, credit: 0, recovered: 0 }));
    return b;
  };
  for (const s of cur.sales) {
    const [k, label] = bucketOf(s.date, s.createdAt);
    const b = bucket(k, label);
    b.sales += s.total;
    b.credit += s.credit;
    for (const i of s.items) b.profit += i.taxable - (cost.get(i.batchId) ?? 0) * i.qty;
  }
  for (const p of cur.payments) {
    if (p.direction !== "in") continue;
    const [k, label] = bucketOf(p.date, p.createdAt);
    bucket(k, label).recovered += p.amount;
  }
  const trend = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => ({ ...v, sales: r2(v.sales), profit: r2(v.profit), credit: r2(v.credit), recovered: r2(v.recovered) }));

  const mix = {
    cash: r2(cur.sales.reduce((s, x) => s + x.paidCash, 0)),
    upi: r2(cur.sales.reduce((s, x) => s + x.paidUpi, 0)),
    credit: kpis.credit,
  };

  const categories = group(cur.sales, cost, (_s, i) => {
    const c: Category = pmap.get(i.productId)?.category ?? "other";
    return [c, c];
  });
  const productsRows = group(cur.sales, cost, (_s, i) => [i.productId, i.name], true);
  const companies = group(cur.sales, cost, (_s, i) => {
    const c = pmap.get(i.productId)?.company || "—";
    return [c, c];
  });
  const farmers = group(cur.sales, cost, (s) => (s.partyId ? [s.partyId, s.partyName] : null));
  const villages = group(cur.sales, cost, (s) => {
    const v = (s.partyId && party.get(s.partyId)?.village) || "—";
    return [v, v];
  });
  const staff = group(cur.sales, cost, (s) => [s.createdBy || "—", s.createdBy || "—"]);
  const supMap = new Map<string, Row>();
  for (const p of cur.purchases) {
    const r = supMap.get(p.supplierId) ?? { key: p.supplierId, label: p.supplierName, sales: 0, profit: 0, bills: 0 };
    r.sales = r2(r.sales + p.total);
    r.bills = (r.bills ?? 0) + 1;
    supMap.set(p.supplierId, r);
  }
  const suppliers = [...supMap.values()].sort((a, b) => b.sales - a.sales);

  /* Dues health (as of today). */
  const td = today();
  const docs = await openDocsAll("farmer");
  const duesBuckets: [number, number, number, number] = [0, 0, 0, 0];
  let total = 0, overdue = 0, withDues = 0;
  for (const list of docs.values()) {
    let has = false;
    for (const d of list) {
      if (d.due <= 0) continue;
      has = true;
      total += d.due;
      if (d.dueDate < td) overdue += d.due;
      const age = daysBetween(d.date, td);
      duesBuckets[age <= 30 ? 0 : age <= 90 ? 1 : age <= 180 ? 2 : 3] += d.due;
    }
    if (has) withDues++;
  }

  /* Stock health (as of today). */
  const q = await stockByBatch();
  const soldRecently = new Set<string>();
  for (const s of await db.sales.where("date").aboveOrEqual(addDays(td, -90)).toArray()) {
    if (s.status === "active") for (const i of s.items) soldRecently.add(i.productId);
  }
  let value = 0, deadValue = 0, expiringValue = 0, expiredValue = 0;
  const deadProducts = new Set<string>();
  for (const b of batches) {
    const qty = q.get(b.id) ?? 0;
    if (b.deleted || qty <= 0 || pmap.get(b.productId)?.deleted) continue;
    const v = qty * b.purchaseRate;
    value += v;
    if (!soldRecently.has(b.productId)) {
      deadValue += v;
      deadProducts.add(b.productId);
    }
    if (b.expiry && b.expiry < td) expiredValue += v;
    else if (b.expiry && b.expiry <= addDays(td, 90)) expiringValue += v;
  }
  // Days of stock cover: stock value / average daily cost of goods sold (last 30 days).
  const last30 = await loadRange({ from: addDays(td, -29), to: td });
  const cogs30 = kpisOf(last30, cost, firstSale, { from: addDays(td, -29), to: td }).cost;
  const coverDays = cogs30 > 0 ? Math.round(value / (cogs30 / 30)) : null;

  return {
    range,
    prevRange,
    kpis,
    prev,
    trend,
    trendUnit,
    mix,
    categories,
    products: productsRows,
    companies,
    farmers,
    villages,
    staff,
    suppliers,
    dues: { total: r2(total), overdue: r2(overdue), buckets: duesBuckets.map(r2) as [number, number, number, number], farmers: withDues },
    stock: { value: r2(value), deadValue: r2(deadValue), deadCount: deadProducts.size, expiringValue: r2(expiringValue), expiredValue: r2(expiredValue), coverDays },
  };
}
