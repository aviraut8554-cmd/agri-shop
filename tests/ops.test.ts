// Calculation tests for the core business logic, run in Node with an
// in-memory IndexedDB:  npm test
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, setSetting, stamp, today } from "../src/lib/db";
import { calcPurchaseLine, calcSaleLine, gstSummary, totals } from "../src/lib/calc";
import {
  addOpeningStock, balances, batchesWithStock, cashBook, ledger, openDocs, savePayment,
  savePurchase, saveReturn, saveSale, stockByProduct, cancelSale,
} from "../src/lib/ops";
import type { LineItem, Party, Product } from "../src/lib/types";

const ctx = { shopId: "shop1", user: "Owner" };
const STATE = "Maharashtra";
const td = today();

function product(name: string, gst: number, mrp: number, sale: number): Product {
  return stamp(ctx.shopId, ctx.user, {
    name, nameLocal: "", category: "pesticide" as const, company: "X", technical: "", code: "", hsn: "3808",
    gstRate: gst, mrp, saleRate: sale, unit: "nos", packSize: "", reorderLevel: 0, batchTracked: 1 as const, active: 1 as const,
  });
}
function party(type: "farmer" | "supplier", name: string, opening = 0): Party {
  return stamp(ctx.shopId, ctx.user, {
    type, name, nameLocal: "", village: "V", phone: "", gstin: "", state: STATE, creditLimit: 0,
    creditDays: type === "supplier" ? 30 : 0, openingBalance: opening, companies: "", notes: "",
  });
}
async function saleLine(p: Product, qty: number): Promise<LineItem> {
  const b = (await batchesWithStock(p.id))[0];
  return calcSaleLine({ productId: p.id, batchId: b.id, name: p.name, hsn: p.hsn, batchNo: b.batchNo, expiry: b.expiry,
    unit: p.unit, qty, rate: p.saleRate, discountPct: 0, gstRate: p.gstRate, taxable: 0, tax: 0, amount: 0 });
}

test("line and GST maths", () => {
  const s = calcSaleLine({ qty: 1, rate: 118, discountPct: 0, gstRate: 18 } as LineItem);
  assert.equal(s.taxable, 100); assert.equal(s.tax, 18); assert.equal(s.amount, 118);
  const p = calcPurchaseLine({ qty: 10, rate: 500, discountPct: 10, gstRate: 18 } as LineItem);
  assert.equal(p.taxable, 4500); assert.equal(p.tax, 810); assert.equal(p.amount, 5310);
  const t = totals([calcSaleLine({ qty: 4, rate: 266.5, discountPct: 0, gstRate: 5 } as LineItem)]);
  assert.equal(t.total, 1066); assert.equal(t.roundOff, 0);
  const g = gstSummary([s], false);
  assert.deepEqual(g, [{ rate: 18, taxable: 100, cgst: 9, sgst: 9, igst: 0 }]);
});

test("full shop flow", async () => {
  await setSetting("devicePrefix", "A");
  const A = product("Coragen", 18, 650, 620);
  const B = product("DAP", 5, 1350, 1350);
  await db.products.bulkAdd([A, B]);
  await addOpeningStock(ctx, A.id, "A1", "2030-01-01", 10, 480, 650);
  await addOpeningStock(ctx, B.id, "B1", "2030-01-01", 20, 1250, 1350);
  const F = party("farmer", "Ramesh", 500);
  const S = party("supplier", "Agro Dist");
  await db.parties.bulkAdd([F, S]);

  // Bill 1: 620 + 2700 = 3320, cash 1000, credit 2320
  const s1 = await saveSale(ctx, { date: td, party: F, partyState: STATE, shopState: STATE,
    items: [await saleLine(A, 1), await saleLine(B, 2)], paidCash: 1000, paidUpi: 0, dueDate: td, season: "" });
  assert.equal(s1.total, 3320); assert.equal(s1.credit, 2320); assert.equal(s1.billNo.endsWith("/0001"), true);
  assert.equal((await balances("farmer")).get(F.id), 2820);

  // Sales return of 1 x A on khata: exact 620, credit note in its own series
  const r1 = await saveReturn(ctx, "sale", s1.id, s1.billNo, F.id, [{ ...s1.items[0], qty: 1 }], "credit");
  assert.equal(r1.total, 620); assert.match(r1.creditNoteNo, /^CN-A\/.+\/0001$/);
  assert.equal((await balances("farmer")).get(F.id), 2200);
  let docs = await openDocs(F);
  assert.deepEqual(docs.map((d) => d.due), [500, 1700]);

  // Overpayment 2500: opening 500 + bill 1700, 300 advance
  await savePayment(ctx, F, { date: td, amount: 2500, mode: "cash", reference: "", chequeDate: "", note: "" });
  assert.equal((await balances("farmer")).get(F.id), -300);
  assert.equal((await ledger(F)).balance, -300);

  // Bill 2 on credit 1350: advance 300 applies, due 1050. Invoice numbers stay consecutive.
  const s2 = await saveSale(ctx, { date: td, party: F, partyState: STATE, shopState: STATE,
    items: [await saleLine(B, 1)], paidCash: 0, paidUpi: 0, dueDate: td, season: "" });
  assert.equal(s2.billNo.endsWith("/0002"), true);
  docs = (await openDocs(F)).filter((d) => d.due > 0);
  assert.deepEqual(docs.map((d) => d.due), [1050]);
  assert.equal((await balances("farmer")).get(F.id), 1050);

  // Stock: A 10-1+1 = 10, B 20-2-1 = 17
  const st = await stockByProduct();
  assert.equal(st.get(A.id), 10); assert.equal(st.get(B.id), 17);

  // Purchase: 10 @ 500, 10% disc, 18% GST, 1 free => 5310; cost per unit 4500/11
  const p1 = await savePurchase(ctx, S, "SB-1", td, "", STATE, [
    { ...calcPurchaseLine({ productId: A.id, batchId: "", name: "Coragen", hsn: "3808", batchNo: "A2", expiry: "2029-06-30",
      unit: "nos", qty: 10, freeQty: 1, rate: 500, discountPct: 10, gstRate: 18, taxable: 0, tax: 0, amount: 0 }), mrp: 650 },
  ]);
  assert.equal(p1.total, 5310);
  const a2 = (await batchesWithStock(A.id)).find((b) => b.batchNo === "A2")!;
  assert.equal(a2.qty, 11); assert.equal(a2.purchaseRate, 409.09);
  await assert.rejects(savePurchase(ctx, S, "sb-1", td, "", STATE, p1.items), /errDuplicateBill/);

  // Purchase return 1 unit on credit: 531 off the supplier bill
  await saveReturn(ctx, "purchase", p1.id, p1.billNo, S.id, [{ ...calcPurchaseLine({ ...p1.items[0], qty: 1, freeQty: 0 }) }], "credit");
  assert.equal((await balances("supplier")).get(S.id), 4779);
  assert.deepEqual((await openDocs(S)).map((d) => d.due), [4779]);

  // Cash book: 1000 at bill + 2500 payment = 3500
  const cb = await cashBook(td);
  assert.equal(cb.closing, 3500); assert.equal(cb.creditSales, 2320 + 1350);

  // A bill with a return cannot be cancelled
  await assert.rejects(cancelSale(ctx, s1, "x"), /errPaymentsLinked|errHasReturn/);

  // Close the day: further payments and bills on that date are blocked
  await db.dayClosings.add(stamp(ctx.shopId, ctx.user, { date: td, expectedCash: 3500, countedCash: 3500, note: "" }));
  await assert.rejects(savePayment(ctx, F, { date: td, amount: 10, mode: "cash", reference: "", chequeDate: "", note: "" }), /errDayClosed/);
  await assert.rejects(saveSale(ctx, { date: td, party: null, partyState: STATE, shopState: STATE, items: [await saleLine(B, 1)], paidCash: 1350, paidUpi: 0, dueDate: "", season: "" }), /errDayClosed/);
});

test("owner edits a saved bill", async () => {
  const { updateSale } = await import("../src/lib/ops");
  const d = "2026-01-10";
  const C = product("Seed X", 0, 500, 500);
  await db.products.add(C);
  await addOpeningStock(ctx, C.id, "S1", "2030-01-01", 10, 400, 500);
  const F = party("farmer", "Suresh");
  await db.parties.add(F);
  const s = await saveSale(ctx, { date: d, party: F, partyState: STATE, shopState: STATE, items: [await saleLine(C, 2)], paidCash: 0, paidUpi: 0, dueDate: d, season: "" });
  assert.equal((await stockByProduct()).get(C.id), 8);
  const line = calcSaleLine({ ...s.items[0], qty: 3 });
  const e = await updateSale(ctx, s, { date: d, party: F, partyState: STATE, shopState: STATE, items: [line], paidCash: 500, paidUpi: 0, dueDate: d, season: "" });
  assert.equal(e.billNo, s.billNo);
  assert.equal(e.total, 1500); assert.equal(e.credit, 1000);
  assert.equal((await stockByProduct()).get(C.id), 7);
  assert.equal((await balances("farmer")).get(F.id), 1000);
  // Payment linked: credit cannot go below it.
  await savePayment(ctx, F, { date: d, amount: 800, mode: "cash", reference: "", chequeDate: "", note: "" });
  const cur = (await db.sales.get(s.id))!;
  await assert.rejects(updateSale(ctx, cur, { date: d, party: F, partyState: STATE, shopState: STATE, items: [line], paidCash: 1000, paidUpi: 0, dueDate: d, season: "" }), /errCreditBelowPaid/);
});

test("owner edits a purchase bill; cannot go below what was sold", async () => {
  const d = "2026-02-10";
  const X = product("Fungicide Y", 18, 300, 300);
  await db.products.add(X);
  const S = party("supplier", "Dist Z");
  await db.parties.add(S);
  const line = (qty: number) => ({ ...calcPurchaseLine({ productId: X.id, batchId: "", name: X.name, hsn: "", batchNo: "Y1", expiry: "2030-01-01", unit: "nos", qty, freeQty: 0, rate: 200, discountPct: 0, gstRate: 18, taxable: 0, tax: 0, amount: 0 }), mrp: 300 });
  const p = await savePurchase(ctx, S, "Z-9", d, "", STATE, [line(10)]);
  assert.equal(p.total, 2360);
  await saveSale(ctx, { date: d, party: null, partyState: STATE, shopState: STATE, items: [await saleLine(X, 6)], paidCash: 1800, paidUpi: 0, dueDate: "", season: "" });
  const e = await savePurchase(ctx, S, "Z-9", d, "", STATE, [line(8)], p);
  assert.equal(e.id, p.id); assert.equal(e.total, 1888);
  assert.equal((await stockByProduct()).get(X.id), 2);
  assert.equal((await balances("supplier")).get(S.id), 1888);
  await assert.rejects(savePurchase(ctx, S, "Z-9", d, "", STATE, [line(5)], e), /errNegativeStock/);
  assert.equal((await stockByProduct()).get(X.id), 2, "failed edit changes nothing");
});
