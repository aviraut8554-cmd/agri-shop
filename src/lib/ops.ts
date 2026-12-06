import { audit, db, getSetting, nowIso, setSetting, stamp, today, uid } from "./db";
import { addDays, fy, r2, totals } from "./calc";
import type {
  Adjustment,
  Allocation,
  Batch,
  LineItem,
  MoveReason,
  Party,
  Payment,
  Purchase,
  Return,
  Sale,
} from "./types";

export interface Ctx {
  shopId: string;
  user: string;
}

/* ---------------- Stock ---------------- */

/** Stock quantity per batch id, from all stock moves. */
export async function stockByBatch(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const m of await db.stockMoves.toArray()) {
    if (!m.deleted) map.set(m.batchId, (map.get(m.batchId) ?? 0) + m.qty);
  }
  for (const [k, v] of map) map.set(k, r2(v));
  return map;
}

export async function stockByProduct(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const m of await db.stockMoves.toArray()) {
    if (!m.deleted) map.set(m.productId, (map.get(m.productId) ?? 0) + m.qty);
  }
  for (const [k, v] of map) map.set(k, r2(v));
  return map;
}

export async function batchesWithStock(productId: string) {
  const batches = await db.batches.where("productId").equals(productId).toArray();
  const moves = await db.stockMoves.where("productId").equals(productId).toArray();
  const q = new Map<string, number>();
  for (const m of moves) if (!m.deleted) q.set(m.batchId, r2((q.get(m.batchId) ?? 0) + m.qty));
  return batches
    .filter((b) => !b.deleted)
    .map((b) => ({ ...b, qty: q.get(b.id) ?? 0 }))
    .sort((a, b) => (a.expiry || "9999").localeCompare(b.expiry || "9999"));
}

async function move(
  ctx: Ctx,
  batch: { id: string; productId: string },
  qty: number,
  reason: MoveReason,
  refType: "" | "sale" | "purchase" | "return" | "adjust",
  refId: string,
  date: string,
  note = "",
) {
  await db.stockMoves.add(
    stamp(ctx.shopId, ctx.user, {
      batchId: batch.id,
      productId: batch.productId,
      qty: r2(qty),
      reason,
      refType,
      refId,
      date,
      note,
    }),
  );
}

/** Find or create a batch for a product. */
export async function ensureBatch(
  ctx: Ctx,
  productId: string,
  batchNo: string,
  expiry: string,
  mfgDate: string,
  purchaseRate: number,
  mrp: number,
): Promise<Batch> {
  const no = batchNo.trim() || "NA";
  const existing = (await db.batches.where("productId").equals(productId).toArray()).find(
    (b) => !b.deleted && b.batchNo.toLowerCase() === no.toLowerCase(),
  );
  if (existing) {
    const patch = {
      expiry: expiry || existing.expiry,
      mfgDate: mfgDate || existing.mfgDate,
      purchaseRate: purchaseRate || existing.purchaseRate,
      mrp: mrp || existing.mrp,
      updatedAt: nowIso(),
    };
    await db.batches.update(existing.id, patch);
    return { ...existing, ...patch };
  }
  const b = stamp(ctx.shopId, ctx.user, {
    productId,
    batchNo: no,
    expiry,
    mfgDate,
    purchaseRate,
    mrp,
  });
  await db.batches.add(b);
  return b;
}

export async function addOpeningStock(
  ctx: Ctx,
  productId: string,
  batchNo: string,
  expiry: string,
  qty: number,
  purchaseRate: number,
  mrp: number,
) {
  await db.transaction("rw", [db.batches, db.stockMoves, db.audit, db.outbox], async () => {
    const b = await ensureBatch(ctx, productId, batchNo, expiry, "", purchaseRate, mrp);
    await move(ctx, b, qty, "opening", "adjust", "", today(), "Opening stock");
    await audit(ctx.shopId, ctx.user, "batches", b.id, "update", `opening +${qty}`);
  });
}

export async function adjustStock(
  ctx: Ctx,
  batch: Batch,
  qty: number,
  reason: MoveReason,
  note: string,
) {
  await db.transaction("rw", [db.stockMoves, db.audit, db.outbox], async () => {
    await move(ctx, batch, qty, reason, "adjust", "", today(), note);
    await audit(ctx.shopId, ctx.user, "batches", batch.id, "update", `${reason} ${qty} ${note}`);
  });
}

/* ---------------- Bill numbers ---------------- */

/** Next number in a series. Invoices and credit notes have separate series
 * so the invoice numbers stay consecutive (GST rule). */
export async function nextBillNo(date: string, series: "inv" | "cn" = "inv"): Promise<string> {
  const prefix = await getSetting("devicePrefix", "A");
  const year = fy(date);
  const key = series === "inv" ? `seq:${prefix}:${year}` : `seq:CN-${prefix}:${year}`;
  const head = `${series === "cn" ? "CN-" : ""}${prefix}/${year}/`;
  let last = await getSetting(key, "");
  if (last === "") {
    // First number of this series on this device: look at bills already here
    // (e.g. pulled from the cloud after a reinstall) so no number is reused.
    let maxUsed = 0;
    if (series === "inv") {
      for (const x of await db.sales.toArray()) {
        if (x.billNo.startsWith(head)) maxUsed = Math.max(maxUsed, Number(x.billNo.slice(head.length)) || 0);
      }
    } else {
      for (const r of await db.returns.toArray()) {
        if (r.creditNoteNo.startsWith(head)) maxUsed = Math.max(maxUsed, Number(r.creditNoteNo.slice(head.length)) || 0);
      }
    }
    last = String(maxUsed);
  }
  const n = Number(last) + 1;
  await setSetting(key, String(n));
  return `${head}${String(n).padStart(4, "0")}`;
}

/** Keep the local counters ahead of bill numbers that arrive from the cloud. */
export async function noteUsedNumber(no: string): Promise<void> {
  const m = /^(CN-)?([^/]+)\/(\d\d-\d\d)\/(\d+)$/.exec(no);
  if (!m) return;
  const key = m[1] ? `seq:CN-${m[2]}:${m[3]}` : `seq:${m[2]}:${m[3]}`;
  const cur = Number(await getSetting(key, "0"));
  if (Number(m[4]) > cur) await setSetting(key, m[4]);
}

async function assertOpen(date: string) {
  if (await isDayLocked(date)) {
    throw new Error("errDayClosed");
  }
}

/* ---------------- Sales ---------------- */

export interface SaleInput {
  date: string;
  party: Party | null;
  partyState: string;
  shopState: string;
  items: LineItem[];
  paidCash: number;
  paidUpi: number;
  dueDate: string;
  season: string;
}

export async function saveSale(ctx: Ctx, input: SaleInput): Promise<Sale> {
  const t = totals(input.items);
  const credit = r2(t.total - input.paidCash - input.paidUpi);
  if (credit < 0) throw new Error("errPaidMore");
  if (credit > 0 && !input.party) throw new Error("errCreditNeedsFarmer");
  await assertOpen(input.date);
  let saved!: Sale;
  await db.transaction(
    "rw",
    [db.sales, db.stockMoves, db.settings, db.audit, db.outbox, db.batches],
    async () => {
      const billNo = await nextBillNo(input.date);
      const sale = stamp(ctx.shopId, ctx.user, {
        billNo,
        date: input.date,
        partyId: input.party?.id ?? "",
        partyName: input.party?.name ?? "Walk-in",
        partyState: input.partyState,
        items: input.items,
        taxable: t.taxable,
        tax: t.tax,
        interState: (input.partyState && input.partyState !== input.shopState ? 1 : 0) as 0 | 1,
        roundOff: t.roundOff,
        total: t.total,
        paidCash: r2(input.paidCash),
        paidUpi: r2(input.paidUpi),
        credit,
        dueDate: credit > 0 ? input.dueDate : "",
        season: credit > 0 ? input.season : "",
        status: "active" as const,
      });
      await db.sales.add(sale);
      for (const li of input.items) {
        await move(ctx, { id: li.batchId, productId: li.productId }, -li.qty, "sale", "sale", sale.id, input.date);
      }
      await audit(ctx.shopId, ctx.user, "sales", sale.id, "create", billNo);
      saved = sale;
    },
  );
  return saved;
}

/** Owner edit of a saved bill. The bill keeps its number; old stock moves are
 * voided and new ones written, so stock and khata follow the new items. */
export async function updateSale(ctx: Ctx, old: Sale, input: SaleInput): Promise<Sale> {
  if (old.status !== "active") throw new Error("errCancelledEdit");
  if ((await db.returns.where("refId").equals(old.id).count()) > 0) throw new Error("errHasReturn");
  await assertOpen(old.date);
  await assertOpen(input.date);
  const t = totals(input.items);
  const credit = r2(t.total - input.paidCash - input.paidUpi);
  if (credit < 0) throw new Error("errPaidMore");
  if (credit > 0 && !input.party) throw new Error("errCreditNeedsFarmer");
  const paid = await allocatedTo(old.id);
  if (paid > credit) throw new Error("errCreditBelowPaid");
  if (paid > 0 && input.party?.id !== old.partyId) throw new Error("errFarmerLocked");
  const updated: Sale = {
    ...old,
    date: input.date,
    partyId: input.party?.id ?? "",
    partyName: input.party?.name ?? "Walk-in",
    partyState: input.partyState,
    items: input.items,
    taxable: t.taxable,
    tax: t.tax,
    interState: (input.partyState && input.partyState !== input.shopState ? 1 : 0) as 0 | 1,
    roundOff: t.roundOff,
    total: t.total,
    paidCash: r2(input.paidCash),
    paidUpi: r2(input.paidUpi),
    credit,
    dueDate: credit > 0 ? input.dueDate : "",
    season: credit > 0 ? input.season : "",
    updatedAt: nowIso(),
  };
  await db.transaction("rw", [db.sales, db.stockMoves, db.audit, db.outbox, db.dayClosings], async () => {
    const moves = await db.stockMoves.where("refId").equals(old.id).toArray();
    for (const m of moves) {
      if (!m.deleted && m.reason === "sale") await db.stockMoves.update(m.id, { deleted: 1, updatedAt: nowIso() });
    }
    for (const li of input.items) {
      await move(ctx, { id: li.batchId, productId: li.productId }, -li.qty, "sale", "sale", old.id, input.date);
    }
    await db.sales.put(updated);
    await audit(ctx.shopId, ctx.user, "sales", old.id, "update", `edited ${old.billNo}: ${old.total} -> ${updated.total}`);
  });
  return updated;
}

export async function cancelSale(ctx: Ctx, sale: Sale, reason: string) {
  const paid = await allocatedTo(sale.id);
  if (paid > 0) throw new Error("errPaymentsLinked");
  if ((await db.returns.where("refId").equals(sale.id).count()) > 0) throw new Error("errHasReturn");
  await assertOpen(sale.date);
  await db.transaction("rw", [db.sales, db.stockMoves, db.audit, db.outbox], async () => {
    await db.sales.update(sale.id, { status: "cancelled", updatedAt: nowIso() });
    for (const li of sale.items) {
      await move(ctx, { id: li.batchId, productId: li.productId }, li.qty, "cancel", "sale", sale.id, today(), "Bill cancelled");
    }
    await audit(ctx.shopId, ctx.user, "sales", sale.id, "cancel", reason);
  });
}

/* ---------------- Purchases ---------------- */

export interface PurchaseLineInput extends LineItem {
  mfgDate?: string;
  mrp?: number;
}

export async function savePurchase(
  ctx: Ctx,
  supplier: Party,
  billNo: string,
  date: string,
  dueDate: string,
  shopState: string,
  lines: PurchaseLineInput[],
  existing?: Purchase,
): Promise<Purchase> {
  const dup = (await db.purchases.where("supplierId").equals(supplier.id).toArray()).find(
    (p) => p.id !== existing?.id && p.status === "active" && p.billNo.trim().toLowerCase() === billNo.trim().toLowerCase(),
  );
  if (dup) throw new Error("errDuplicateBill");
  if (existing) {
    if (existing.status !== "active") throw new Error("errCancelledEdit");
    if ((await db.returns.where("refId").equals(existing.id).count()) > 0) throw new Error("errHasReturn");
    const paid = await allocatedTo(existing.id);
    if (paid > 0 && supplier.id !== existing.supplierId) throw new Error("errFarmerLocked");
    if (paid > 0 && paid > totals(lines).total) throw new Error("errCreditBelowPaid");
  }
  let saved!: Purchase;
  await db.transaction(
    "rw",
    [db.purchases, db.batches, db.stockMoves, db.audit, db.outbox, db.products],
    async () => {
      const items: LineItem[] = [];
      const purchaseId = existing?.id ?? uid();
      const touched = new Set<string>();
      if (existing) {
        for (const m of await db.stockMoves.where("refId").equals(existing.id).toArray()) {
          if (!m.deleted && m.reason === "purchase") {
            await db.stockMoves.update(m.id, { deleted: 1, updatedAt: nowIso() });
            touched.add(m.batchId);
          }
        }
      }
      for (const l of lines) {
        const units = l.qty + (l.freeQty ?? 0);
        const costPerUnit = units > 0 ? r2(l.taxable / units) : l.rate;
        const b = await ensureBatch(ctx, l.productId, l.batchNo, l.expiry, l.mfgDate ?? "", costPerUnit, l.mrp ?? 0);
        items.push({ ...l, batchId: b.id, batchNo: b.batchNo });
        touched.add(b.id);
        await move(ctx, b, l.qty + (l.freeQty ?? 0), "purchase", "purchase", purchaseId, date);
        if (l.mrp) await db.products.update(l.productId, { mrp: l.mrp, updatedAt: nowIso() });
      }
      const t = totals(items);
      const p = {
        ...stamp(ctx.shopId, ctx.user, {
          supplierId: supplier.id,
          supplierName: supplier.name,
          billNo: billNo.trim(),
          date,
          dueDate: dueDate || addDays(date, supplier.creditDays || 0),
          items,
          taxable: t.taxable,
          tax: t.tax,
          interState: (supplier.state && supplier.state !== shopState ? 1 : 0) as 0 | 1,
          roundOff: t.roundOff,
          total: t.total,
          status: "active" as const,
        }),
        id: purchaseId,
        ...(existing ? { createdAt: existing.createdAt, createdBy: existing.createdBy } : {}),
      };
      if (existing) {
        // Editing must not leave a batch with less stock than was already sold.
        for (const batchId of touched) {
          const q = (await db.stockMoves.where("batchId").equals(batchId).toArray()).reduce((sum, m) => sum + (m.deleted ? 0 : m.qty), 0);
          if (q < -0.0001) throw new Error("errNegativeStock");
        }
        await db.purchases.put(p);
        await audit(ctx.shopId, ctx.user, "purchases", p.id, "update", `edited ${billNo}: ${existing.total} -> ${p.total}`);
      } else {
        await db.purchases.add(p);
        await audit(ctx.shopId, ctx.user, "purchases", p.id, "create", billNo);
      }
      saved = p;
    },
  );
  return saved;
}

export async function cancelPurchase(ctx: Ctx, p: Purchase, reason: string) {
  const paid = await allocatedTo(p.id);
  if (paid > 0) throw new Error("errPaymentsLinked");
  if ((await db.returns.where("refId").equals(p.id).count()) > 0) throw new Error("errHasReturn");
  await db.transaction("rw", [db.purchases, db.stockMoves, db.audit, db.outbox], async () => {
    await db.purchases.update(p.id, { status: "cancelled", updatedAt: nowIso() });
    for (const li of p.items) {
      await move(ctx, { id: li.batchId, productId: li.productId }, -(li.qty + (li.freeQty ?? 0)), "cancel", "purchase", p.id, today(), "Purchase cancelled");
    }
    await audit(ctx.shopId, ctx.user, "purchases", p.id, "cancel", reason);
  });
}

/* ---------------- Returns ---------------- */

export async function saveReturn(
  ctx: Ctx,
  kind: "sale" | "purchase",
  refId: string,
  refNo: string,
  partyId: string,
  items: LineItem[],
  settle: "credit" | "cash",
): Promise<Return> {
  // Returns are not rounded to the rupee: the credit note carries the exact value.
  const total = r2(items.reduce((s, i) => s + i.amount, 0));
  if (settle === "cash") await assertOpen(today());
  let saved!: Return;
  await db.transaction("rw", [db.returns, db.stockMoves, db.audit, db.outbox, db.settings, db.dayClosings], async () => {
    const r = stamp(ctx.shopId, ctx.user, {
      kind,
      refId,
      refNo,
      partyId,
      date: today(),
      items,
      total,
      settle,
      creditNoteNo: kind === "sale" ? await nextBillNo(today(), "cn") : "",
      creditNoteReceived: 0 as 0 | 1,
    });
    await db.returns.add(r);
    for (const li of items) {
      const q = kind === "sale" ? li.qty : -li.qty;
      await move(ctx, { id: li.batchId, productId: li.productId }, q, kind === "sale" ? "sale_return" : "purchase_return", "return", r.id, r.date);
    }
    await audit(ctx.shopId, ctx.user, "returns", r.id, "create", `${kind} return ${refNo}`);
    saved = r;
  });
  return saved;
}

/** Quantity already returned per batch for a bill. */
export async function returnedQty(refId: string): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (const r of await db.returns.where("refId").equals(refId).toArray()) {
    for (const li of r.items) m.set(li.batchId, (m.get(li.batchId) ?? 0) + li.qty);
  }
  return m;
}

/* ---------------- Ledger and payments ---------------- */

export async function allocatedTo(docId: string): Promise<number> {
  let s = 0;
  await db.payments.each((p) => {
    if (p.deleted) return;
    for (const a of p.allocations) if (a.docId === docId) s += a.amount;
  });
  return r2(s);
}

export interface OpenDoc {
  docId: string;
  no: string;
  date: string;
  dueDate: string;
  amount: number;
  paid: number;
  due: number;
}

/** Bill-wise open items for a party (credit sales or purchases + opening).
 * Payments reduce the bills they were allocated to; returns reduce their own
 * bill; anything left over (advance, extra return, negative opening) is
 * applied to the oldest bills first. */
export async function openDocs(party: Party): Promise<OpenDoc[]> {
  return openDocsFrom(party, {
    payments: await db.payments.where("partyId").equals(party.id).toArray(),
    sales: party.type === "farmer" ? await db.sales.where("partyId").equals(party.id).toArray() : [],
    purchases: party.type === "supplier" ? await db.purchases.where("supplierId").equals(party.id).toArray() : [],
    returns: await db.returns.where("partyId").equals(party.id).toArray(),
    adjustments: await db.adjustments.where("partyId").equals(party.id).toArray(),
  });
}

interface PartyData {
  payments: Payment[];
  sales: Sale[];
  purchases: Purchase[];
  returns: Return[];
  adjustments: Adjustment[];
}

/** Bill-wise dues for every party of a type, loading each table once (Dues screen). */
export async function openDocsAll(type: "farmer" | "supplier"): Promise<Map<string, OpenDoc[]>> {
  const [parties, payments, sales, purchases, returns, adjustments] = await Promise.all([
    db.parties.where("type").equals(type).toArray(),
    db.payments.toArray(),
    type === "farmer" ? db.sales.toArray() : Promise.resolve([] as Sale[]),
    type === "supplier" ? db.purchases.toArray() : Promise.resolve([] as Purchase[]),
    db.returns.toArray(),
    db.adjustments.toArray(),
  ]);
  const by = new Map<string, PartyData>();
  const get = (id: string) => {
    let d = by.get(id);
    if (!d) by.set(id, (d = { payments: [], sales: [], purchases: [], returns: [], adjustments: [] }));
    return d;
  };
  for (const x of payments) get(x.partyId).payments.push(x);
  for (const x of sales) if (x.partyId) get(x.partyId).sales.push(x);
  for (const x of purchases) get(x.supplierId).purchases.push(x);
  for (const x of returns) get(x.partyId).returns.push(x);
  for (const x of adjustments) get(x.partyId).adjustments.push(x);
  const out = new Map<string, OpenDoc[]>();
  for (const p of parties) out.set(p.id, openDocsFrom(p, by.get(p.id) ?? { payments: [], sales: [], purchases: [], returns: [], adjustments: [] }));
  return out;
}

function openDocsFrom(party: Party, data: PartyData): OpenDoc[] {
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

export interface LedgerRow {
  date: string;
  kind: string;
  ref: string;
  debit: number; // increases balance
  credit: number; // decreases balance
  balance: number;
  id: string;
}

/** Party ledger. Balance > 0 = farmer owes shop / shop owes supplier. */
export async function ledger(party: Party): Promise<{ rows: LedgerRow[]; balance: number }> {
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
    for (const s of await db.sales.where("partyId").equals(party.id).toArray()) {
      if (s.status !== "active") continue;
      rows.push({ date: s.date, kind: "sale", ref: s.billNo, debit: s.total, credit: 0, id: s.id });
      if (s.paidCash + s.paidUpi > 0)
        rows.push({ date: s.date, kind: "paid_at_bill", ref: s.billNo, debit: 0, credit: r2(s.paidCash + s.paidUpi), id: s.id + ":p" });
    }
  } else {
    for (const p of await db.purchases.where("supplierId").equals(party.id).toArray()) {
      if (p.status !== "active") continue;
      rows.push({ date: p.date, kind: "purchase", ref: p.billNo, debit: p.total, credit: 0, id: p.id });
    }
  }
  for (const p of await db.payments.where("partyId").equals(party.id).toArray()) {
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
  for (const r of await db.returns.where("partyId").equals(party.id).toArray()) {
    if (r.deleted) continue;
    rows.push({ date: r.date, kind: "return", ref: r.refNo, debit: 0, credit: r.total, id: r.id });
    if (r.settle === "cash") rows.push({ date: r.date, kind: "refund", ref: r.refNo, debit: r.total, credit: 0, id: r.id + ":c" });
  }
  for (const a of await db.adjustments.where("partyId").equals(party.id).toArray()) {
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

/** Balances for all parties of a type (fast path for lists). */
export async function balances(type: "farmer" | "supplier"): Promise<Map<string, number>> {
  const parties = await db.parties.where("type").equals(type).toArray();
  const m = new Map<string, number>();
  for (const p of parties) m.set(p.id, p.openingBalance || 0);
  const add = (id: string, n: number) => {
    if (m.has(id)) m.set(id, r2((m.get(id) ?? 0) + n));
  };
  if (type === "farmer") {
    await db.sales.each((s) => {
      if (s.status === "active" && s.partyId) add(s.partyId, s.credit);
    });
  } else {
    await db.purchases.each((p) => {
      if (p.status === "active") add(p.supplierId, p.total);
    });
  }
  await db.payments.each((p) => {
    if (p.deleted) return;
    const reduce = (type === "farmer" && p.direction === "in") || (type === "supplier" && p.direction === "out");
    add(p.partyId, reduce ? -p.amount : p.amount);
  });
  await db.returns.each((r) => {
    if (r.deleted) return;
    if (r.settle === "credit") add(r.partyId, -r.total);
  });
  await db.adjustments.each((a) => {
    if (!a.deleted) add(a.partyId, a.amount);
  });
  return m;
}

export async function savePayment(
  ctx: Ctx,
  party: Party,
  input: {
    date: string;
    amount: number;
    mode: Payment["mode"];
    reference: string;
    chequeDate: string;
    note: string;
    docIds?: string[]; // chosen bills; empty = oldest first
  },
): Promise<Payment> {
  await assertOpen(input.date);
  const docs = (await openDocs(party)).filter((d) => d.due > 0);
  const chosen = input.docIds?.length ? docs.filter((d) => input.docIds!.includes(d.docId)) : docs;
  let left = r2(input.amount);
  const allocations: Allocation[] = [];
  for (const d of chosen) {
    if (left <= 0) break;
    const a = r2(Math.min(left, d.due));
    allocations.push({ docId: d.docId, amount: a });
    left = r2(left - a);
  }
  const p = stamp(ctx.shopId, ctx.user, {
    partyId: party.id,
    direction: (party.type === "farmer" ? "in" : "out") as "in" | "out",
    date: input.date,
    amount: r2(input.amount),
    mode: input.mode,
    reference: input.reference,
    chequeDate: input.chequeDate,
    allocations,
    note: input.note,
  });
  await db.transaction("rw", [db.payments, db.audit, db.outbox], async () => {
    await db.payments.add(p);
    await audit(ctx.shopId, ctx.user, "payments", p.id, "create", `${p.direction} ${p.amount}`);
  });
  return p;
}

export async function deletePayment(ctx: Ctx, p: Payment) {
  await assertOpen(p.date);
  await db.transaction("rw", [db.payments, db.audit, db.outbox], async () => {
    await db.payments.update(p.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "payments", p.id, "delete", String(p.amount));
  });
}

/* ---------------- Cash book ---------------- */

/** Net cash movement for all records before a date (for the opening balance). */
async function cashBefore(date: string): Promise<number> {
  // Start from the last closed day before this date (counted cash), then add
  // the cash movements of the days after it. Without a closing, start from
  // the opening cash in Settings.
  const closings = (await db.dayClosings.where("date").below(date).toArray()).filter((c) => !c.deleted);
  const last = closings.sort((a, b) => a.date.localeCompare(b.date)).pop();
  let n = last ? last.countedCash : Number(await getSetting("openingCash", "0"));
  const from = last ? last.date : "";
  const range = <T,>(t: import("dexie").Table<T, string>) => t.where("date").between(from, date, false, false).toArray();
  for (const s of await range(db.sales)) if (s.status === "active") n += s.paidCash;
  for (const p of await range(db.payments)) {
    if (!p.deleted && p.mode === "cash") n += p.direction === "in" ? p.amount : -p.amount;
  }
  for (const e of await range(db.expenses)) if (!e.deleted && e.mode === "cash") n -= e.amount;
  for (const r of await range(db.returns)) {
    if (!r.deleted && r.settle === "cash") n += r.kind === "sale" ? -r.total : r.total;
  }
  // Differences of closings in between (none when starting from the last one).
  return r2(n);
}

export async function cashBook(date: string) {
  const sales = (await db.sales.where("date").equals(date).toArray()).filter((s) => s.status === "active");
  const pays = (await db.payments.where("date").equals(date).toArray()).filter((p) => !p.deleted);
  const exps = (await db.expenses.where("date").equals(date).toArray()).filter((e) => !e.deleted);
  const rets = (await db.returns.where("date").equals(date).toArray()).filter((r) => !r.deleted && r.settle === "cash");
  const opening = await cashBefore(date);

  const cashSales = r2(sales.reduce((s, x) => s + x.paidCash, 0));
  const upiSales = r2(sales.reduce((s, x) => s + x.paidUpi, 0));
  const creditSales = r2(sales.reduce((s, x) => s + x.credit, 0));
  const sumPay = (dir: "in" | "out", cash: boolean) =>
    r2(pays.filter((p) => p.direction === dir && (p.mode === "cash") === cash).reduce((s, p) => s + p.amount, 0));
  const cashIn = sumPay("in", true);
  const bankIn = sumPay("in", false);
  const cashOut = sumPay("out", true);
  const bankOut = sumPay("out", false);
  const expCash = r2(exps.filter((e) => e.mode === "cash").reduce((s, e) => s + e.amount, 0));
  const expBank = r2(exps.filter((e) => e.mode !== "cash").reduce((s, e) => s + e.amount, 0));
  const refundCash = r2(rets.filter((r) => r.kind === "sale").reduce((s, r) => s + r.total, 0));
  const refundIn = r2(rets.filter((r) => r.kind === "purchase").reduce((s, r) => s + r.total, 0));
  const closing = r2(opening + cashSales + cashIn + refundIn - cashOut - expCash - refundCash);
  const closed = (await db.dayClosings.where("date").equals(date).toArray()).find((c) => !c.deleted);
  return {
    opening, cashSales, upiSales, creditSales, cashIn, bankIn, cashOut, bankOut,
    expCash, expBank, refundCash, refundIn, closing, closed, sales, pays, exps,
  };
}

export async function isDayLocked(date: string): Promise<boolean> {
  return (await db.dayClosings.where("date").equals(date).toArray()).some((c) => !c.deleted);
}
