import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, stamp, today } from "../src/lib/db";
import { seedDemo } from "../src/lib/demo";
import { addDays, r2 } from "../src/lib/calc";
import { balances, ledger, openDocs, stockByProduct } from "../src/lib/ops";
import {
  ageing, lotTrace, pendingInterest, reorderSuggestions, saveAdjustment, saveEstimate, savePurchaseOrder, saveScheme,
  schemeProgress, seasonRange, settleScheme, stockOn, stockRegister, stockValueBy, upiUri, whatsappLink,
} from "../src/lib/ops2";
import { einvoiceJson, einvoiceProblems, ewayBillJson, tallyXml } from "../src/lib/exports";
import type { Shop } from "../src/lib/types";

const ctx = { shopId: "p2", user: "Owner" };
let shop: Shop;

test("setup demo shop", async () => {
  shop = { ...stamp("p2", "Owner", { name: "Demo", address: "Main Road, Shirur", phone: "9800000000", gstin: "27ABCDE1234F1Z5", state: "Maharashtra", billFooter: "", paperSize: "80mm" as const, billLang: "en" as const, pin: "412210", upiId: "demo@upi", interestPctMonth: 1.5, interestGraceDays: 0 }), id: "p2" };
  await db.shops.add(shop);
  await seedDemo(ctx);
});

test("interest, settlement and adjustments keep ledger, balances and dues equal", async () => {
  const farmers = await db.parties.where("type").equals("farmer").toArray();
  let charged = 0;
  for (const f of farmers) {
    const i = await pendingInterest(shop, f);
    if (i.total <= 0) continue;
    for (const l of i.lines) assert.ok(l.days > 0 && l.interest === r2((l.due * 1.5 * l.days) / 3000));
    await saveAdjustment(ctx, f, "interest", i.total, today(), "test");
    charged++;
    // Once charged up to today, nothing more is pending today.
    assert.equal((await pendingInterest(shop, f)).total, 0);
  }
  assert.ok(charged > 0, "some farmer had overdue interest");
  // Settle one farmer: discount the full balance.
  const f = farmers.find((x) => x.openingBalance >= 0)!;
  const bal = (await balances("farmer")).get(f.id) ?? 0;
  if (bal > 0) await saveAdjustment(ctx, f, "discount", -bal, today(), "settle");
  const b = await balances("farmer");
  for (const p of farmers) {
    const l = await ledger(p);
    assert.equal(b.get(p.id), l.balance, `${p.name} balance`);
    const due = (await openDocs(p)).reduce((s, x) => s + x.due, 0);
    if (l.balance >= 0) assert.ok(Math.abs(due - l.balance) < 0.01, `${p.name} dues ${due} vs ${l.balance}`);
  }
  assert.ok(Math.abs(b.get(f.id) ?? 0) < 0.01, "settled farmer at zero");
  const ag = await ageing("farmer");
  const total = ag.reduce((s, r) => s + r.total, 0);
  const pos = [...b.values()].filter((x) => x > 0).reduce((s, x) => s + x, 0);
  assert.ok(Math.abs(total - pos) < 1, `ageing ${total} vs balances ${pos}`);
});

test("company scheme counts purchases and its credit lowers the supplier balance", async () => {
  const purchases = (await db.purchases.toArray()).filter((p) => p.status === "active");
  const products = new Map((await db.products.toArray()).map((p) => [p.id, p]));
  const p0 = purchases[0];
  const company = products.get(p0.items[0].productId)!.company;
  const expected = r2(purchases.flatMap((p) => p.items).filter((i) => products.get(i.productId)?.company === company).reduce((s, i) => s + i.taxable, 0));
  const s = await saveScheme(ctx, {
    name: "Test", company, supplierId: p0.supplierId, from: addDays(today(), -400), to: addDays(today(), 30), basis: "value", category: "",
    slabs: [{ min: 1, rate: 2, kind: "pct" }, { min: 1e9, rate: 5, kind: "pct" }], status: "running", claimDate: "", claimAmount: 0, settledAmount: 0, creditNoteNo: "", note: "",
  });
  const pr = await schemeProgress(s);
  const returned = r2((await db.returns.toArray()).filter((r) => r.kind === "purchase").flatMap((r) => r.items).filter((i) => products.get(i.productId)?.company === company).reduce((a, i) => a + i.taxable, 0));
  assert.ok(Math.abs(pr.achieved - (expected - returned)) < 0.01, `achieved ${pr.achieved} vs ${expected - returned}`);
  assert.equal(pr.earned, r2(pr.achieved * 0.02));
  assert.ok(pr.next && pr.gapToNext > 0);
  const sup = (await db.parties.get(p0.supplierId))!;
  const before = (await balances("supplier")).get(sup.id)!;
  await settleScheme(ctx, s, 500, "CN-1", today());
  const after = (await balances("supplier")).get(sup.id)!;
  assert.equal(r2(before - after), 500);
  assert.equal((await ledger(sup)).balance, after);
});

test("estimates and purchase orders get numbers and do not touch stock", async () => {
  const stock = await stockByProduct();
  const prod = (await db.products.toArray())[0];
  const e = await saveEstimate(ctx, {
    date: today(), validTill: addDays(today(), 10), party: null, partyState: "Maharashtra", interState: false, note: "",
    items: [{ productId: prod.id, batchId: "", name: prod.name, hsn: prod.hsn, batchNo: "", expiry: "", unit: prod.unit, qty: 3, rate: prod.saleRate, discountPct: 0, gstRate: prod.gstRate, taxable: r2((3 * prod.saleRate) / (1 + prod.gstRate / 100)), tax: 0, amount: 3 * prod.saleRate }],
  });
  assert.match(e.no, /^EST-[A-Z]+\/\d\d-\d\d\/0001$/);
  const sup = (await db.parties.where("type").equals("supplier").first())!;
  const po = await savePurchaseOrder(ctx, sup, today(), [{ productId: prod.id, name: prod.name, unit: prod.unit, qty: 10, rate: 100 }], "");
  assert.match(po.no, /^PO-/);
  assert.equal(po.total, 1000);
  assert.deepEqual(await stockByProduct(), stock);
  // An open order counts as "on order" in reorder suggestions.
  const rs = await reorderSuggestions(365);
  const row = rs.find((r) => r.product.id === prod.id);
  if (row) assert.equal(row.onOrder, 10);
});

test("stock register balances match stock, lot trace finds buyers", async () => {
  const blocks = await stockRegister("", "2000-01-01", today());
  const stock = await stockByProduct();
  for (const b of blocks) {
    assert.equal(b.closing, r2(stock.get(b.product.id) ?? 0), `${b.product.name} closing`);
    let bal = b.opening;
    for (const r of b.rows) {
      bal = r2(bal + r.inQty - r.outQty);
      assert.equal(r.balance, bal);
    }
  }
  const on = await stockOn(today());
  for (const [id, q] of stock) assert.equal(r2(on.get(id) ?? 0), r2(q));
  const sale = (await db.sales.toArray()).find((s) => s.status === "active")!;
  const res = await lotTrace(sale.items[0].batchNo);
  assert.ok(!Array.isArray(res) && res.sales.some((x) => x.billNo === sale.billNo));
  const sv = await stockValueBy("category");
  assert.ok(sv.length > 0 && sv.every((r) => r.value >= 0));
});

test("seasons, links and export files", async () => {
  assert.deepEqual(seasonRange("rabi", 2026), { from: "2026-11-01", to: "2027-03-31" });
  assert.ok(upiUri("a@upi", "Shop", 10, "x").startsWith("upi://pay?pa=a%40upi"));
  assert.ok(whatsappLink("98765 43210", "hi").startsWith("https://wa.me/919876543210?text=hi"));
  const sales = (await db.sales.toArray()).filter((s) => s.status === "active");
  const parties = new Map((await db.parties.toArray()).map((p) => [p.id, p]));
  const xml = tallyXml("Demo", { sales, purchases: await db.purchases.toArray(), payments: await db.payments.toArray(), returns: await db.returns.toArray(), parties });
  assert.ok(xml.startsWith("<?xml") && xml.includes("<VOUCHER VCHTYPE=\"Sales\""));
  // Every voucher balances: debits (negative) + credits (positive) = 0.
  for (const v of xml.match(/<VOUCHER [\s\S]*?<\/VOUCHER>/g) ?? []) {
    const sum = [...v.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((s, m) => s + Number(m[1]), 0);
    assert.ok(Math.abs(sum) < 0.02, `voucher unbalanced by ${sum}: ${v.slice(0, 160)}`);
  }
  const buyer = { ...[...parties.values()].find((p) => p.type === "farmer")!, gstin: "27AAAAA0000A1Z5", pin: "412210" };
  const s = { ...sales[0], items: sales[0].items.map((i) => ({ ...i, hsn: i.hsn || "3808" })) };
  assert.deepEqual(einvoiceProblems(shop, s, buyer), []);
  const [inv] = einvoiceJson(shop, [{ sale: s, buyer }]);
  assert.equal(inv.Version, "1.1");
  assert.ok(Math.abs(inv.ValDtls.AssVal + inv.ValDtls.CgstVal + inv.ValDtls.SgstVal + inv.ValDtls.IgstVal + inv.ValDtls.RndOffAmt - inv.ValDtls.TotInvVal) < 0.05);
  const ew = ewayBillJson(shop, [{ sale: s, buyer }], { distanceKm: 12, vehicleNo: "mh 12 ab 1234", mode: "1", transporterId: "" });
  assert.equal(ew.billLists[0].vehicleNo, "MH12AB1234");
  assert.equal(ew.billLists[0].fromStateCode, 27);
});
