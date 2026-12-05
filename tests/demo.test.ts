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
  await assert.rejects(seedDemo(ctx), /errDemoNotEmpty/);
});

test("alerts cover stock, farmers, suppliers, licences and shop routine", async () => {
  const { computeAlerts, snooze, snoozed } = await import("../src/lib/alerts");
  const { translate } = await import("../src/lib/i18n");
  const t = (k: string) => translate("en", k);
  const list = await computeAlerts(t, { owner: true, syncPending: 0, syncError: "" });
  const groups = new Set(list.map((a) => a.group));
  for (const g of ["stock", "farmers", "suppliers", "compliance"]) assert.ok(groups.has(g as never), `has ${g} alerts`);
  assert.ok(list.some((a) => a.title.includes("has expired")), "expired batch alert");
  assert.ok(list.some((a) => /expires in \d+ days|expire within 90 days/.test(a.title)), "near expiry alert");
  assert.ok(list.some((a) => a.title.includes("low on stock")), "low stock alert");
  assert.ok(list.some((a) => a.id.startsWith("fod:")), "farmer overdue alert");
  assert.ok(list.some((a) => a.id.startsWith("ssoon:")), "supplier due this week alert");
  assert.ok(list.some((a) => a.id.startsWith("sod:")), "supplier overdue alert");
  assert.ok(list.some((a) => a.id.startsWith("lic:")), "licence renewal alert");
  assert.equal(list[0].level, "red", "most urgent first");
  // Staff do not see supplier payments.
  const staff = await computeAlerts(t, { owner: false, syncPending: 0, syncError: "" });
  assert.ok(!staff.some((a) => a.group === "suppliers"));
  // Snooze hides until tomorrow.
  await snooze([list[0].id]);
  assert.ok((await snoozed())[list[0].id]);
});
