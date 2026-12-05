// Sync engine tests with an in-memory fake of the cloud "records" table.
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { db, setSetting, stamp, today } from "../src/lib/db";
import { pendingCount, setClientForTests, syncNow, clearLocalShopData, registerDevice } from "../src/lib/cloud";
import { addOpeningStock, saveSale, stockByProduct, batchesWithStock, nextBillNo } from "../src/lib/ops";
import { calcSaleLine } from "../src/lib/calc";

type Rec = { shop_id: string; table_name: string; id: string; data: unknown; deleted: boolean; client_updated_at: string; server_updated_at: string };
const server = new Map<string, Rec>();
let clock = Date.parse("2026-12-05T00:00:00Z");
let upserts = 0;

let refuse: ((r: Omit<Rec, "server_updated_at">) => boolean) | null = null;

function query() {
  const f: { eq?: string; gt?: string; from?: number; to?: number; eqs: Record<string, string> } = { eqs: {} };
  const q = {
    select: () => q,
    eq: (c: string, v: string) => ((f.eqs[c] = v), c === "shop_id" ? (f.eq = v) : null, q),
    maybeSingle: async () => {
      const r = server.get(`${f.eqs.shop_id}|${f.eqs.table_name}|${f.eqs.id}`);
      return { data: r ? { data: r.data } : null, error: null };
    },
    gt: (_c: string, v: string) => ((f.gt = v), q),
    order: () => q,
    range: (a: number, b: number) => ((f.from = a), (f.to = b), q),
    then: (res: (v: { data: Rec[]; error: null }) => void) => {
      const rows = [...server.values()]
        .filter((r) => r.shop_id === f.eq && r.server_updated_at > (f.gt ?? ""))
        .sort((a, b) => a.server_updated_at.localeCompare(b.server_updated_at) || a.table_name.localeCompare(b.table_name) || a.id.localeCompare(b.id))
        .slice(f.from ?? 0, (f.to ?? 1e9) + 1);
      res({ data: rows, error: null });
    },
    upsert: async (rows: Omit<Rec, "server_updated_at">[]) => {
      if (refuse && rows.some(refuse)) return { error: { code: "P0001", message: "Only the owner can change product details or prices" } };
      const ts = new Date((clock += 1000)).toISOString();
      for (const r of rows) {
        server.set(`${r.shop_id}|${r.table_name}|${r.id}`, { ...r, server_updated_at: ts });
        upserts++;
      }
      return { error: null };
    },
  };
  return q;
}
setClientForTests({ from: () => query() });

const ctx = { shopId: "S1", user: "Owner" };
const td = today();

test("push, fresh device pull, no ping-pong, other device changes arrive", async () => {
  await setSetting("shopId", "S1");
  const p = stamp("S1", "Owner", { name: "DAP", nameLocal: "", category: "fertilizer" as const, company: "", technical: "", code: "", hsn: "", gstRate: 5, mrp: 1350, saleRate: 1350, unit: "bag", packSize: "", reorderLevel: 0, batchTracked: 1 as const, active: 1 as const });
  await db.products.add(p);
  await addOpeningStock(ctx, p.id, "B1", "2030-01-01", 20, 1200, 1350);
  const prefixA = await registerDevice("S1", "Owner");
  assert.equal(prefixA, "A");
  const b = (await batchesWithStock(p.id))[0];
  await saveSale(ctx, { date: td, party: null, partyState: "MH", shopState: "MH", paidCash: 2700, paidUpi: 0, dueDate: "", season: "",
    items: [calcSaleLine({ productId: p.id, batchId: b.id, name: "DAP", hsn: "", batchNo: "B1", expiry: "", unit: "bag", qty: 2, rate: 1350, discountPct: 0, gstRate: 5, taxable: 0, tax: 0, amount: 0 })] });
  assert.ok((await pendingCount()) > 0);

  const r1 = await syncNow("S1");
  assert.ok(r1.pushed >= 5);
  assert.equal(await pendingCount(), 0, "pulled rows must not become dirty again");
  const before = upserts;
  const r2 = await syncNow("S1");
  assert.equal(r2.pushed, 0, "no ping-pong");
  assert.equal(upserts, before);

  // A second device: empty local DB, pulls everything.
  await clearLocalShopData();
  await setSetting("shopId", "S1");
  assert.equal(await db.sales.count(), 0);
  await syncNow("S1");
  assert.equal(await db.sales.count(), 1);
  assert.equal((await stockByProduct()).get(p.id), 18);
  const prefixB = await registerDevice("S1", "Staff");
  assert.equal(prefixB, "B", "second device gets its own bill prefix");
  assert.match(await nextBillNo(td), /^B\//);

  // A change made on "the other device" (written to the server) arrives here.
  const key = `S1|products|${p.id}`;
  const rec = server.get(key)!;
  server.set(key, { ...rec, data: { ...(rec.data as object), saleRate: 1300 }, server_updated_at: new Date((clock += 120_000)).toISOString() });
  await syncNow("S1");
  assert.equal((await db.products.get(p.id))!.saleRate, 1300);

  // A local edit is pushed once.
  await db.products.update(p.id, { mrp: 1400, updatedAt: new Date().toISOString() });
  assert.equal(await pendingCount(), 1);
  const r3 = await syncNow("S1");
  assert.equal(r3.pushed, 1);
  assert.equal((server.get(key)!.data as { mrp: number }).mrp, 1400);
});

test("a change refused by the cloud is put back to the cloud copy", async () => {
  const p = (await db.products.toArray())[0];
  refuse = (r) => r.table_name === "products" && (r.data as { saleRate: number }).saleRate === 1;
  await db.products.update(p.id, { saleRate: 1, updatedAt: new Date().toISOString() });
  const sale = (await db.sales.toArray())[0];
  await db.payments.add(stamp("S1", "Staff", { partyId: "", direction: "in" as const, date: td, amount: 10, mode: "cash" as const, reference: "", chequeDate: "", allocations: [], note: "" }));
  await syncNow("S1");
  refuse = null;
  assert.equal((await db.products.get(p.id))!.saleRate, 1300, "price reverted to cloud value");
  assert.equal(await pendingCount(), 0, "nothing stuck");
  assert.ok(sale);
  assert.ok([...server.keys()].some((k) => k.includes("|payments|")), "other changes still synced");
});
