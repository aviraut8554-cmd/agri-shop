import "fake-indexeddb/auto";
import { db, stamp, today, uid, nowIso } from "../src/lib/db";
import { addDays } from "../src/lib/calc";
import { balances, cashBook, openDocs, openDocsAll, stockByBatch, stockByProduct, nextBillNo, ledger } from "../src/lib/ops";

const N_SALES = 20000, N_PROD = 300, N_FARMERS = 800;
async function time(label: string, fn: () => Promise<unknown>) {
  const t = performance.now(); await fn(); console.log(label.padEnd(28), Math.round(performance.now() - t), "ms");
}
(async () => {
  const td = today();
  const prods = Array.from({ length: N_PROD }, (_, i) => stamp("S", "o", { name: "P" + i, nameLocal: "", category: "pesticide" as const, company: "C" + (i % 20), technical: "", code: "", hsn: "3808", gstRate: 18, mrp: 500, saleRate: 500, unit: "nos", packSize: "", reorderLevel: 2, batchTracked: 1 as const, active: 1 as const }));
  const batches = prods.map((p) => stamp("S", "o", { productId: p.id, batchNo: "B", expiry: "2030-01-01", mfgDate: "", purchaseRate: 400, mrp: 500 }));
  const farmers = Array.from({ length: N_FARMERS }, (_, i) => stamp("S", "o", { type: "farmer" as const, name: "F" + i, nameLocal: "", village: "V" + (i % 30), phone: "", gstin: "", state: "MH", creditLimit: 0, creditDays: 0, openingBalance: 0, companies: "", notes: "" }));
  await db.products.bulkAdd(prods); await db.batches.bulkAdd(batches); await db.parties.bulkAdd(farmers);
  const moves: unknown[] = batches.map((b) => stamp("S", "o", { batchId: b.id, productId: b.productId, qty: 100000, reason: "opening" as const, refType: "" as const, refId: "", date: "2025-04-01", note: "" }));
  const sales = []; const pays = [];
  for (let i = 0; i < N_SALES; i++) {
    const date = addDays(td, -Math.floor(i / 30));
    const f = farmers[i % N_FARMERS];
    const items = [0, 1, 2].map((k) => { const b = batches[(i * 3 + k) % N_PROD]; return { productId: b.productId, batchId: b.id, name: "x", hsn: "3808", batchNo: "B", expiry: "", unit: "nos", qty: 1, rate: 500, discountPct: 0, gstRate: 18, taxable: 423.73, tax: 76.27, amount: 500 }; });
    const id = uid();
    sales.push({ ...stamp("S", "o", { billNo: `A/26-27/${String(i + 1).padStart(5, "0")}`, date, partyId: f.id, partyName: f.name, partyState: "MH", items, taxable: 1271.19, tax: 228.81, interState: 0 as const, roundOff: 0, total: 1500, paidCash: i % 2 ? 1500 : 0, paidUpi: 0, credit: i % 2 ? 0 : 1500, dueDate: date, season: "", status: "active" as const }), id });
    for (const it of items) moves.push(stamp("S", "o", { batchId: it.batchId, productId: it.productId, qty: -1, reason: "sale" as const, refType: "sale" as const, refId: id, date, note: "" }));
    if (i % 4 === 0) pays.push(stamp("S", "o", { partyId: f.id, direction: "in" as const, date, amount: 1500, mode: "cash" as const, reference: "", chequeDate: "", allocations: [{ docId: id, amount: 1500 }], note: "" }));
  }
  await db.sales.bulkAdd(sales); await db.stockMoves.bulkAdd(moves as never); await db.payments.bulkAdd(pays);
  console.log(`data: ${sales.length} bills, ${moves.length} stock moves, ${pays.length} payments`);
  await time("stockByBatch", () => stockByBatch());
  await time("stockByProduct", () => stockByProduct());
  await time("balances(farmer)", () => balances("farmer"));
  await time("openDocs(one farmer)", () => openDocs(farmers[0]));
  await time("dues: all farmers", () => openDocsAll("farmer"));
  await time("ledger(one farmer)", () => ledger(farmers[0]));
  await time("cashBook(today)", () => cashBook(td));
  await time("nextBillNo", () => nextBillNo(td));
  await time("sales last 30 days", () => db.sales.where("date").between(addDays(td, -30), td, true, true).toArray());
})();
