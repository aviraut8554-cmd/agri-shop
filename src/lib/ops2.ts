// Phase 2 business logic: estimates, purchase orders, reorder suggestions,
// interest and settlement, company schemes, PoS checks, registers and
// season / payables reports.
import { audit, db, getSetting, nowIso, setSetting, stamp, today } from "./db";
import { addDays, daysBetween, fy, r2, totals } from "./calc";
import { openDocs, openDocsAll, stockByBatch, stockByProduct, type Ctx, type OpenDoc } from "./ops";
import type {
  Adjustment, Category, Estimate, LineItem, OrderLine, Party, PosCheck, Product, PurchaseOrder, Scheme, SchemeSlab, Shop,
} from "./types";

/* ---------------- Numbering ---------------- */

async function nextNo(series: string, prefix: string, date: string): Promise<string> {
  const dev = (await getSetting("devicePrefix")) || "A";
  const key = `seq:${series}:${dev}:${fy(date)}`;
  const n = Number(await getSetting(key, "0")) + 1;
  await setSetting(key, String(n));
  return `${prefix}${dev}/${fy(date)}/${String(n).padStart(4, "0")}`;
}

/* ---------------- Estimates ---------------- */

export interface EstimateInput {
  date: string;
  validTill: string;
  party: Party | null;
  partyState: string;
  interState: boolean;
  items: LineItem[];
  note: string;
}

export async function saveEstimate(ctx: Ctx, input: EstimateInput, existing?: Estimate): Promise<Estimate> {
  if (!input.items.length) throw new Error("errNoItems");
  const tot = totals(input.items);
  const base = {
    date: input.date,
    validTill: input.validTill,
    partyId: input.party?.id ?? "",
    partyName: input.party?.name ?? "Walk-in",
    partyState: input.partyState,
    items: input.items,
    taxable: tot.taxable,
    tax: tot.tax,
    interState: (input.interState ? 1 : 0) as 0 | 1,
    roundOff: tot.roundOff,
    total: tot.total,
    note: input.note,
  };
  if (existing) {
    if (existing.status !== "open") throw new Error("errEstimateClosed");
    const e = { ...existing, ...base, updatedAt: nowIso() };
    await db.estimates.put(e);
    await audit(ctx.shopId, ctx.user, "estimates", e.id, "update", e.no);
    return e;
  }
  const e = stamp(ctx.shopId, ctx.user, { ...base, no: await nextNo("est", "EST-", input.date), status: "open" as const, saleId: "" });
  await db.estimates.add(e);
  await audit(ctx.shopId, ctx.user, "estimates", e.id, "create", e.no);
  return e;
}

export async function setEstimateStatus(ctx: Ctx, id: string, status: Estimate["status"], saleId = "") {
  const e = await db.estimates.get(id);
  if (!e) return;
  await db.estimates.update(id, { status, saleId, updatedAt: nowIso() });
  await audit(ctx.shopId, ctx.user, "estimates", id, status === "cancelled" ? "cancel" : "update", `${e.no} ${status}`);
}

/* ---------------- Purchase orders and reorder ---------------- */

export async function savePurchaseOrder(
  ctx: Ctx,
  supplier: Party,
  date: string,
  items: OrderLine[],
  note: string,
  existing?: PurchaseOrder,
): Promise<PurchaseOrder> {
  const lines = items.filter((i) => i.qty > 0);
  if (!lines.length) throw new Error("errNoItems");
  const total = r2(lines.reduce((s, i) => s + i.qty * i.rate, 0));
  if (existing) {
    if (existing.status !== "open") throw new Error("errOrderClosed");
    const po = { ...existing, supplierId: supplier.id, supplierName: supplier.name, date, items: lines, total, note, updatedAt: nowIso() };
    await db.purchaseOrders.put(po);
    await audit(ctx.shopId, ctx.user, "purchaseOrders", po.id, "update", po.no);
    return po;
  }
  const po = stamp(ctx.shopId, ctx.user, {
    no: await nextNo("po", "PO-", date),
    date,
    supplierId: supplier.id,
    supplierName: supplier.name,
    items: lines,
    total,
    status: "open" as const,
    purchaseId: "",
    note,
  });
  await db.purchaseOrders.add(po);
  await audit(ctx.shopId, ctx.user, "purchaseOrders", po.id, "create", po.no);
  return po;
}

export async function markOrderReceived(ctx: Ctx, id: string, purchaseId: string) {
  const po = await db.purchaseOrders.get(id);
  if (!po) return;
  await db.purchaseOrders.update(id, { status: "received", purchaseId, updatedAt: nowIso() });
  await audit(ctx.shopId, ctx.user, "purchaseOrders", id, "update", `${po.no} received`);
}

export async function cancelPurchaseOrder(ctx: Ctx, id: string) {
  const po = await db.purchaseOrders.get(id);
  if (!po) return;
  await db.purchaseOrders.update(id, { status: "cancelled", updatedAt: nowIso() });
  await audit(ctx.shopId, ctx.user, "purchaseOrders", id, "cancel", po.no);
}

export interface ReorderRow {
  product: Product;
  stock: number;
  onOrder: number;
  soldPerDay: number; // average over the last 30 days
  daysLeft: number | null;
  suggest: number;
  lastRate: number;
  lastSupplierId: string;
}

/** Products to buy: below reorder level or running out within `coverDays`. */
export async function reorderSuggestions(coverDays = 30): Promise<ReorderRow[]> {
  const td = today();
  const [products, stock, sales, orders, purchases, batches] = await Promise.all([
    db.products.toArray(),
    stockByProduct(),
    db.sales.where("date").aboveOrEqual(addDays(td, -29)).toArray(),
    db.purchaseOrders.where("status").equals("open").toArray(),
    db.purchases.orderBy("date").toArray(),
    db.batches.toArray(),
  ]);
  const sold = new Map<string, number>();
  for (const s of sales) if (s.status === "active") for (const i of s.items) sold.set(i.productId, (sold.get(i.productId) ?? 0) + i.qty);
  const onOrder = new Map<string, number>();
  for (const o of orders) if (!o.deleted) for (const i of o.items) onOrder.set(i.productId, (onOrder.get(i.productId) ?? 0) + i.qty);
  const last = new Map<string, { rate: number; supplierId: string }>();
  for (const p of purchases) if (p.status === "active") for (const i of p.items) last.set(i.productId, { rate: i.rate, supplierId: p.supplierId });
  const lastBatchRate = new Map<string, number>();
  for (const b of batches) lastBatchRate.set(b.productId, b.purchaseRate);
  const rows: ReorderRow[] = [];
  for (const p of products) {
    if (p.deleted || !p.active) continue;
    const st = r2(stock.get(p.id) ?? 0);
    const perDay = (sold.get(p.id) ?? 0) / 30;
    const daysLeft = perDay > 0 ? Math.floor(st / perDay) : null;
    const ord = onOrder.get(p.id) ?? 0;
    const need = Math.max(p.reorderLevel || 0, Math.ceil(perDay * coverDays));
    const low = (p.reorderLevel > 0 && st <= p.reorderLevel) || (daysLeft !== null && daysLeft < coverDays);
    if (!low) continue;
    const suggest = Math.max(0, Math.ceil(need - st - ord));
    if (suggest <= 0 && ord > 0) continue;
    rows.push({
      product: p,
      stock: st,
      onOrder: ord,
      soldPerDay: r2(perDay),
      daysLeft,
      suggest: suggest || Math.max(1, p.reorderLevel),
      lastRate: last.get(p.id)?.rate ?? lastBatchRate.get(p.id) ?? 0,
      lastSupplierId: last.get(p.id)?.supplierId ?? "",
    });
  }
  return rows.sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.product.name.localeCompare(b.product.name));
}

/* ---------------- Interest and settlement ---------------- */

export interface InterestLine {
  docId: string;
  no: string;
  due: number;
  fromDate: string; // interest starts
  days: number;
  interest: number;
}

/** Interest not yet charged on a farmer's overdue bills (simple interest, % per month). */
export async function pendingInterest(shop: Shop, party: Party, docs?: OpenDoc[]): Promise<{ lines: InterestLine[]; total: number; chargedUpTo: string }> {
  const rate = shop.features?.interest === 0 ? 0 : (shop.interestPctMonth ?? 0);
  if (!rate || party.type !== "farmer" || party.noInterest) return { lines: [], total: 0, chargedUpTo: "" };
  const list = docs ?? (await openDocs(party));
  const charged = (await db.adjustments.where("partyId").equals(party.id).toArray()).filter((a) => !a.deleted && a.kind === "interest");
  const chargedUpTo = charged.map((a) => a.date).sort().pop() ?? "";
  const td = today();
  const grace = shop.interestGraceDays ?? 0;
  const lines: InterestLine[] = [];
  for (const d of list) {
    if (d.due <= 0 || charged.some((a) => a.id === d.docId)) continue;
    let from = addDays(d.dueDate || d.date, grace);
    if (chargedUpTo && chargedUpTo > from) from = chargedUpTo;
    const days = daysBetween(from, td);
    if (days <= 0) continue;
    const interest = r2((d.due * rate * days) / 3000);
    if (interest > 0) lines.push({ docId: d.docId, no: d.no, due: d.due, fromDate: from, days, interest });
  }
  return { lines, total: r2(lines.reduce((s, l) => s + l.interest, 0)), chargedUpTo };
}

export async function saveAdjustment(
  ctx: Ctx,
  party: Party,
  kind: Adjustment["kind"],
  amount: number,
  date: string,
  note: string,
  refNo = "",
): Promise<Adjustment> {
  if (!amount) throw new Error("errAmount");
  const a = stamp(ctx.shopId, ctx.user, { partyId: party.id, date, amount: r2(amount), kind, refNo, note });
  await db.adjustments.add(a);
  await audit(ctx.shopId, ctx.user, "adjustments", a.id, "create", `${party.name} ${kind} ${a.amount}`);
  return a;
}

export async function deleteAdjustment(ctx: Ctx, a: Adjustment) {
  await db.adjustments.update(a.id, { deleted: 1, updatedAt: nowIso() });
  await audit(ctx.shopId, ctx.user, "adjustments", a.id, "delete", `${a.kind} ${a.amount}`);
}

/* ---------------- WhatsApp reminder ---------------- */

export function payLink(shop: Shop, amount: number, note: string): string {
  if (!shop.upiId) return "";
  const base = typeof window !== "undefined" ? window.location.origin : "";
  const q = new URLSearchParams({ pa: shop.upiId, pn: shop.name, am: amount.toFixed(2), tn: note });
  return `${base}/pay/?${q.toString()}`;
}

export function upiUri(pa: string, pn: string, am: number, tn: string): string {
  const q = new URLSearchParams({ pa, pn, cu: "INR", tn });
  if (am > 0) q.set("am", am.toFixed(2));
  return `upi://pay?${q.toString()}`;
}

export function whatsappLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, "");
  const to = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/* ---------------- Company schemes ---------------- */

export interface SchemeProgress {
  achieved: number; // rupees (excl. GST) or units bought in the period
  slab: SchemeSlab | null; // highest slab reached
  next: SchemeSlab | null;
  gapToNext: number;
  earned: number;
  bills: number;
}

function slabValue(slab: SchemeSlab, value: number, qty: number) {
  if (slab.kind === "pct") return (value * slab.rate) / 100;
  if (slab.kind === "perUnit") return qty * slab.rate;
  return slab.rate;
}

/** Purchases counted for a scheme: same company (and category, if set) in the period. */
export async function schemeProgress(s: Scheme): Promise<SchemeProgress> {
  const [purchases, products] = await Promise.all([
    db.purchases.where("date").between(s.from, s.to, true, true).toArray(),
    db.products.toArray(),
  ]);
  const pmap = new Map(products.map((p) => [p.id, p]));
  const company = s.company.trim().toLowerCase();
  let value = 0, qty = 0, bills = 0;
  for (const p of purchases) {
    if (p.status !== "active") continue;
    if (s.supplierId && p.supplierId !== s.supplierId && !company) continue;
    let hit = false;
    for (const i of p.items) {
      const prod = pmap.get(i.productId);
      if (company && (prod?.company ?? "").trim().toLowerCase() !== company) continue;
      if (s.category && prod?.category !== s.category) continue;
      value += i.taxable;
      qty += i.qty;
      hit = true;
    }
    if (hit) bills++;
  }
  const returns = await db.returns.where("date").between(s.from, s.to, true, true).toArray();
  for (const r of returns) {
    if (r.deleted || r.kind !== "purchase") continue;
    for (const i of r.items) {
      const prod = pmap.get(i.productId);
      if (company && (prod?.company ?? "").trim().toLowerCase() !== company) continue;
      if (s.category && prod?.category !== s.category) continue;
      value -= i.taxable;
      qty -= i.qty;
    }
  }
  const achieved = r2(s.basis === "value" ? value : qty);
  const slabs = [...s.slabs].sort((a, b) => a.min - b.min);
  const slab = [...slabs].reverse().find((x) => achieved >= x.min) ?? null;
  const next = slabs.find((x) => achieved < x.min) ?? null;
  return {
    achieved,
    slab,
    next,
    gapToNext: next ? r2(next.min - achieved) : 0,
    earned: slab ? r2(slabValue(slab, value, qty)) : 0,
    bills,
  };
}

export async function saveScheme(ctx: Ctx, s: Omit<Scheme, keyof import("./types").SyncFields>, existing?: Scheme): Promise<Scheme> {
  if (!s.name.trim()) throw new Error("errName");
  if (!s.from || !s.to || s.to < s.from) throw new Error("errDates");
  if (!s.slabs.length) throw new Error("errSlabs");
  if (existing) {
    const x = { ...existing, ...s, updatedAt: nowIso() };
    await db.schemes.put(x);
    await audit(ctx.shopId, ctx.user, "schemes", x.id, "update", x.name);
    return x;
  }
  const x = stamp(ctx.shopId, ctx.user, s);
  await db.schemes.add(x);
  await audit(ctx.shopId, ctx.user, "schemes", x.id, "create", x.name);
  return x;
}

/** Credit note received from the company: lowers what we owe the supplier. */
export async function settleScheme(ctx: Ctx, s: Scheme, amount: number, creditNoteNo: string, date: string) {
  const supplier = s.supplierId ? await db.parties.get(s.supplierId) : undefined;
  if (supplier && amount > 0) await saveAdjustment(ctx, supplier, "scheme", -amount, date, s.name, creditNoteNo);
  await db.schemes.update(s.id, { status: "settled", settledAmount: r2(amount), creditNoteNo, updatedAt: nowIso() });
  await audit(ctx.shopId, ctx.user, "schemes", s.id, "update", `settled ${amount}`);
}

/* ---------------- PoS (iFMS) check ---------------- */

export async function savePosCheck(ctx: Ctx, date: string, rows: { productId: string; posQty: number; bookQty: number }[], note: string) {
  const out: PosCheck[] = [];
  for (const r of rows) {
    const x = stamp(ctx.shopId, ctx.user, { date, productId: r.productId, posQty: r2(r.posQty), bookQty: r2(r.bookQty), note });
    out.push(x);
  }
  await db.posChecks.bulkAdd(out);
  await audit(ctx.shopId, ctx.user, "posChecks", out[0]?.id ?? "", "create", `${date} ${rows.length} items`);
}

/** Book stock of a product as of the end of a date. */
export async function stockOn(date: string): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  await db.stockMoves.where("date").belowOrEqual(date).each((mv) => {
    if (!mv.deleted) m.set(mv.productId, r2((m.get(mv.productId) ?? 0) + mv.qty));
  });
  return m;
}

/* ---------------- Stock register (insecticide / seed / fertilizer) ---------------- */

export interface RegisterRow {
  date: string;
  kind: "receipt" | "sale" | "return" | "adjust";
  docNo: string;
  party: string;
  batchNo: string;
  mfgDate: string;
  expiry: string;
  inQty: number;
  outQty: number;
  balance: number;
}

export interface RegisterBlock {
  product: Product;
  opening: number;
  rows: RegisterRow[];
  closing: number;
}

/** Day-wise receipts and sales per product, with opening and closing stock. */
export async function stockRegister(category: Category | "", from: string, to: string): Promise<RegisterBlock[]> {
  const [products, moves, batches, sales, purchases, returns] = await Promise.all([
    db.products.toArray(),
    db.stockMoves.where("date").belowOrEqual(to).toArray(),
    db.batches.toArray(),
    db.sales.where("date").between(from, to, true, true).toArray(),
    db.purchases.where("date").between(from, to, true, true).toArray(),
    db.returns.where("date").between(from, to, true, true).toArray(),
  ]);
  const bmap = new Map(batches.map((b) => [b.id, b]));
  const smap = new Map(sales.map((s) => [s.id, s]));
  const pmap = new Map(purchases.map((p) => [p.id, p]));
  const rmap = new Map(returns.map((r) => [r.id, r]));
  const out: RegisterBlock[] = [];
  const byProduct = new Map<string, typeof moves>();
  for (const m of moves) {
    if (m.deleted) continue;
    const l = byProduct.get(m.productId) ?? [];
    l.push(m);
    byProduct.set(m.productId, l);
  }
  for (const p of products.sort((a, b) => a.name.localeCompare(b.name))) {
    if (p.deleted || (category && p.category !== category)) continue;
    const list = (byProduct.get(p.id) ?? []).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    let opening = 0;
    const rows: RegisterRow[] = [];
    for (const m of list) {
      if (m.date < from) {
        opening += m.qty;
        continue;
      }
      const b = bmap.get(m.batchId);
      let docNo = "", party = "", kind: RegisterRow["kind"] = "adjust";
      if (m.refType === "sale") {
        const s = smap.get(m.refId);
        docNo = s?.billNo ?? "";
        party = s?.partyName ?? "";
        kind = "sale";
      } else if (m.refType === "purchase") {
        const pu = pmap.get(m.refId);
        docNo = pu?.billNo ?? "";
        party = pu?.supplierName ?? "";
        kind = "receipt";
      } else if (m.refType === "return") {
        const r = rmap.get(m.refId);
        docNo = r?.creditNoteNo || r?.refNo || "";
        kind = "return";
      } else {
        party = m.note || m.reason;
      }
      rows.push({
        date: m.date, kind, docNo, party, batchNo: b?.batchNo ?? "", mfgDate: b?.mfgDate ?? "", expiry: b?.expiry ?? "",
        inQty: m.qty > 0 ? m.qty : 0, outQty: m.qty < 0 ? -m.qty : 0, balance: 0,
      });
    }
    if (!rows.length && opening === 0) continue;
    let bal = r2(opening);
    for (const r of rows) {
      bal = r2(bal + r.inQty - r.outQty);
      r.balance = bal;
    }
    out.push({ product: p, opening: r2(opening), rows, closing: bal });
  }
  return out;
}

/** Which farmers got a seed lot (batch number): for complaints and recalls. */
export async function lotTrace(batchNo: string) {
  const q = batchNo.trim().toLowerCase();
  if (!q) return [];
  const batches = (await db.batches.toArray()).filter((b) => b.batchNo.trim().toLowerCase() === q);
  const ids = new Set(batches.map((b) => b.id));
  const out: { date: string; billNo: string; farmer: string; partyId: string; product: string; qty: number; phone: string; village: string }[] = [];
  const parties = new Map((await db.parties.toArray()).map((p) => [p.id, p]));
  await db.sales.each((s) => {
    if (s.status !== "active") return;
    for (const i of s.items) {
      if (!ids.has(i.batchId)) continue;
      const party = parties.get(s.partyId);
      out.push({ date: s.date, billNo: s.billNo, farmer: s.partyName, partyId: s.partyId, product: i.name, qty: i.qty, phone: party?.phone ?? "", village: party?.village ?? "" });
    }
  });
  return { batches, sales: out.sort((a, b) => a.date.localeCompare(b.date)) };
}

/* ---------------- Payables ageing ---------------- */

export interface AgeingRow {
  party: Party;
  notDue: number;
  d30: number;
  d60: number;
  d90: number;
  over90: number;
  total: number;
}

/** Bills not yet paid, by days past due date. */
export async function ageing(type: "farmer" | "supplier"): Promise<AgeingRow[]> {
  const docs = await openDocsAll(type);
  const parties = new Map((await db.parties.where("type").equals(type).toArray()).map((p) => [p.id, p]));
  const td = today();
  const rows: AgeingRow[] = [];
  for (const [id, list] of docs) {
    const party = parties.get(id);
    if (!party) continue;
    const r: AgeingRow = { party, notDue: 0, d30: 0, d60: 0, d90: 0, over90: 0, total: 0 };
    for (const d of list) {
      if (d.due <= 0) continue;
      const late = daysBetween(d.dueDate || d.date, td);
      if (late <= 0) r.notDue += d.due;
      else if (late <= 30) r.d30 += d.due;
      else if (late <= 60) r.d60 += d.due;
      else if (late <= 90) r.d90 += d.due;
      else r.over90 += d.due;
      r.total += d.due;
    }
    if (r.total > 0) rows.push({ ...r, notDue: r2(r.notDue), d30: r2(r.d30), d60: r2(r.d60), d90: r2(r.d90), over90: r2(r.over90), total: r2(r.total) });
  }
  return rows.sort((a, b) => b.total - a.total);
}

/* ---------------- Seasons ---------------- */

export type Season = "kharif" | "rabi" | "summer";

/** Kharif: Jun–Oct; Rabi: Nov–Mar (next year); Summer (Zaid): Apr–May. `year` = year the season starts. */
export function seasonRange(season: Season, year: number): { from: string; to: string } {
  if (season === "kharif") return { from: `${year}-06-01`, to: `${year}-10-31` };
  if (season === "rabi") return { from: `${year}-11-01`, to: `${year + 1}-03-31` };
  return { from: `${year}-04-01`, to: `${year}-05-31` };
}

export function currentSeason(d = today()): { season: Season; year: number } {
  const [y, m] = d.split("-").map(Number);
  if (m >= 6 && m <= 10) return { season: "kharif", year: y };
  if (m >= 11) return { season: "rabi", year: y };
  if (m <= 3) return { season: "rabi", year: y - 1 };
  return { season: "summer", year: y };
}

/** Rate history: every purchase of a product, newest first. */
export async function rateHistory(productId: string) {
  const out: { date: string; supplier: string; billNo: string; rate: number; discountPct: number; qty: number; freeQty: number; netRate: number }[] = [];
  await db.purchases.each((p) => {
    if (p.status !== "active") return;
    for (const i of p.items) {
      if (i.productId !== productId) continue;
      const units = i.qty + (i.freeQty ?? 0);
      out.push({ date: p.date, supplier: p.supplierName, billNo: p.billNo, rate: i.rate, discountPct: i.discountPct, qty: i.qty, freeQty: i.freeQty ?? 0, netRate: units ? r2(i.taxable / units) : i.rate });
    }
  });
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** Stock value (at purchase rate) grouped by category or company. */
export async function stockValueBy(group: "category" | "company") {
  const [q, batches, products] = await Promise.all([stockByBatch(), db.batches.toArray(), db.products.toArray()]);
  const pmap = new Map(products.map((p) => [p.id, p]));
  const m = new Map<string, { key: string; qty: number; value: number; mrpValue: number; items: Set<string> }>();
  for (const b of batches) {
    const qty = q.get(b.id) ?? 0;
    const p = pmap.get(b.productId);
    if (qty <= 0 || !p || p.deleted || b.deleted) continue;
    const key = (group === "category" ? p.category : p.company) || "—";
    const r = m.get(key) ?? { key, qty: 0, value: 0, mrpValue: 0, items: new Set<string>() };
    r.qty += qty;
    r.value += qty * b.purchaseRate;
    r.mrpValue += qty * (b.mrp || p.mrp);
    r.items.add(p.id);
    m.set(key, r);
  }
  return [...m.values()].map((r) => ({ key: r.key, items: r.items.size, qty: r2(r.qty), value: r2(r.value), mrpValue: r2(r.mrpValue) })).sort((a, b) => b.value - a.value);
}
