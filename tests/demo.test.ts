import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, stamp } from "../src/lib/db";
import { seedDemo } from "../src/lib/demo";
import { balances, cashBook, ledger, openDocs, stockByProduct } from "../src/lib/ops";
import { addDays } from "../src/lib/calc";
import { today } from "../src/lib/db";

test("demo data fills every area consistently", async () => {
  const ctx = { shopId: "demo", user: "Owner" };
  await db.shops.add({ ...stamp("demo", "Owner", { name: "Demo", address: "", phone: "", gstin: "", state: "Maharashtra", billFooter: "", paperSize: "80mm" as const, billLang: "en" as const }), id: "demo" });
  await seedDemo(ctx);
  for (const t of ["products", "batches", "parties", "sales", "purchases", "returns", "payments", "expenses", "dayClosings", "licences"] as const) {
    assert.ok((await db.table(t).count()) > 0, `${t} has data`);
  }
  // Balances from the fast path match the full ledger for every party.
  for (const type of ["farmer", "supplier"] as const) {
    const b = await balances(type);
    for (const p of await db.parties.where("type").equals(type).toArray()) {
      const l = await ledger(p);
      assert.equal(b.get(p.id), l.balance, `${p.name} balance`);
      const due = (await openDocs(p)).reduce((s, x) => s + x.due, 0);
      if (l.balance >= 0) assert.ok(Math.abs(due - l.balance) < 0.01, `${p.name} bill-wise dues ${due} = balance ${l.balance}`);
    }
  }
  // No negative stock.
  for (const [, q] of await stockByProduct()) assert.ok(q >= 0);
  // Yesterday's closing equals the counted cash, and today opens with it.
  const y = await cashBook(addDays(today(), -1));
  const t = await cashBook(today());
  assert.equal(t.opening, y.closing);
  // Second load is refused.
  await assert.rejects(seedDemo(ctx), /already has data/);
});
