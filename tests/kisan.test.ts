import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRef, dueAtShop, isToken, okLink, orderLines, refLooksRight, tokenOf, youtubeThumb } from "../src/lib/kisan";
import { kt, KTEXT } from "../src/lib/kisanText";

test("UPI ref check: spaces allowed, 6-40 letters or digits", () => {
  assert.equal(cleanRef("6331 0042 1187"), "633100421187");
  assert.ok(refLooksRight("6331 0042 1187"));
  assert.ok(!refLooksRight("12"));
  assert.ok(!refLooksRight("1234-5678"));
});

test("links and video pictures", () => {
  assert.ok(okLink("https://youtu.be/dQw4w9WgXcQ"));
  assert.ok(!okLink("youtu.be/x"));
  assert.equal(youtubeThumb("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(youtubeThumb("https://youtube.com/shorts/dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(youtubeThumb("https://instagram.com/reel/x"), "");
});

test("farmer app words exist in all three languages with the same blanks", () => {
  const blanks = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const k of Object.keys(KTEXT.en) as (keyof typeof KTEXT.en)[]) {
    for (const l of ["hi", "mr"] as const) {
      assert.ok(KTEXT[l][k], `${l}.${k}`);
      assert.equal(blanks(KTEXT[l][k]), blanks(KTEXT.en[k]), `${l}.${k}`);
    }
  }
  assert.equal(kt("en", "overdue", { amt: "₹5" }), "₹5 overdue");
});

test("PIN hash made in the shop app matches the server's check", async () => {
  const { pinHash } = await import("../src/lib/kisan");
  // Same as SQL: encode(extensions.digest('party-123:4821', 'sha256'), 'hex')
  assert.equal(await pinHash("party-123", "4821"), "b7faff730f8c544e1fe91e85e73b78a19cd99b031d5cd58dee0c3ba5609a79c6");
});

test("server copy of the dues maths is the same as the app's", async () => {
  const fs = await import("node:fs");
  const app = fs.readFileSync("src/lib/khata.ts", "utf8");
  const srv = fs.readFileSync("supabase/functions/kisan-push/khata.ts", "utf8");
  const part = (s: string) => s.slice(s.indexOf("export function openDocsFrom"), s.indexOf("return docs;"));
  assert.equal(part(srv), part(app), "run: python3 scripts/copy-khata.py, then redeploy kisan-push");
});

test("orders: the bill takes the packed quantity, and leaves out what the shop does not have", () => {
  const items = [
    { id: "a", name: "Urea", unit: "bag", qty: 4, rate: 266.5 },
    { id: "b", name: "DAP", unit: "bag", qty: 2, rate: null },
    { id: "c", name: "Zinc", unit: "kg", qty: 1, rate: null },
  ];
  assert.deepEqual(orderLines({ items, answer_items: [] }).map((i) => [i.id, i.qty]), [["a", 4], ["b", 2], ["c", 1]]);
  assert.deepEqual(orderLines({ items, answer_items: [{ id: "a", qty: 3 }, { id: "c", qty: 0 }] }).map((i) => [i.id, i.qty]), [["a", 3], ["b", 2]]);
});

test("pack sizes of one product stand together, smallest first", async () => {
  const { packOf, groupPacks } = await import("../src/lib/kisan");
  assert.deepEqual(packOf("Coragen 60ml"), { base: "Coragen", pack: "60ml", size: 60 });
  assert.deepEqual(packOf("2,4-D Amine Salt 58% SL 1L"), { base: "2,4-D Amine Salt 58% SL", pack: "1L", size: 1000 });
  assert.deepEqual(packOf("10:26:26 50kg"), { base: "10:26:26", pack: "50kg", size: 50000 });
  assert.deepEqual(packOf("oxygen"), { base: "oxygen", pack: "", size: 0 });
  assert.equal(packOf("Soybean JS-335").pack, "");
  const x = (id: string, name: string, company = "A", category = "pesticide") => ({ id, name, company, category, rate: 1, inStock: true });
  const g = groupPacks([x("1", "Saaf 1kg"), x("2", "Saaf 250g"), x("3", "Saaf 500g", "B"), x("4", "oxygen"), x("5", "oxygen")]);
  assert.deepEqual(g.map((y) => y.map((z) => z.id)), [["2", "1"], ["3"], ["4"], ["5"]]);
});

test("what the farmer has paid for an order, after refunds", async () => {
  const { orderPaid } = await import("../src/lib/kisan");
  assert.equal(orderPaid({ amount: 1153, refund: 0, paid_at: null }), 0); // nobody has checked the money
  assert.equal(orderPaid({ amount: 1153, refund: 0, paid_at: "2026-12-30" }), 1153);
  assert.equal(orderPaid({ amount: 1153, refund: 533, paid_at: "2026-12-30" }), 620);
});

test("the day of an order is the day in India", async () => {
  const { indiaDate } = await import("../src/lib/kisan");
  assert.equal(indiaDate("2026-12-29T20:10:00Z"), "2026-12-30");
  assert.equal(indiaDate("2026-12-30T10:00:00+00:00"), "2026-12-30");
});

test("the drawing shows the right use for every medicine on the ready list", async () => {
  const { purposeOf, lookOf } = await import("../src/lib/productLook");
  const { CATALOG } = await import("../src/lib/catalog");
  const want: Record<string, string> = { insecticide: "insect", fungicide: "fungus", herbicide: "weed", growth: "plant" };
  let n = 0;
  for (const c of CATALOG) {
    if (!(c.kind in want)) continue;
    n++;
    assert.equal(purposeOf(c.category, c.technical, c.name), want[c.kind], `${c.name}: ${c.technical}`);
  }
  assert.ok(n > 100);
  // An insecticide mixed with a fungicide, or something unknown: no claim.
  assert.equal(purposeOf("pesticide", "Thiamethoxam 25% + Mancozeb 50%"), "other");
  assert.equal(purposeOf("pesticide", ""), "other");
  assert.deepEqual(lookOf({ name: "10:26:26 50kg", category: "fertilizer", unit: "bag" }).grade, ["10:26:26"]);
  assert.deepEqual(lookOf({ name: "Ammonium Sulphate 50kg", category: "fertilizer", unit: "bag" }).grade, ["AMMONIUM", "SULPHATE"]);
  assert.equal(lookOf({ name: "Bt Cotton 475g", category: "seed", unit: "pkt" }).crop, "cotton");
  assert.equal(lookOf({ name: "Roundup 1L", category: "pesticide", unit: "btl", technical: "Glyphosate 41% SL" }).shape, "can");
});

test("token booking: the same token as the server, and what is left to pay at the counter", () => {
  assert.equal(tokenOf(2940, 20), 588);
  assert.equal(tokenOf(1355, 20), 271);
  assert.equal(tokenOf(1001, 20), 201); // rounded up to a whole rupee
  assert.equal(tokenOf(1, 20), null); // the token would be the whole order
  assert.equal(tokenOf(500, 0), null);
  assert.equal(tokenOf(500, undefined), null);
  assert.equal(isToken({ amount: 588, total: 2940 }), true);
  assert.equal(isToken({ amount: 2940, total: 2940 }), false);
  assert.equal(isToken({ amount: 900, total: 0 }), false); // orders from before tokens
  const items = [{ id: "a", name: "A", unit: "bag", qty: 2, rate: 1470 }];
  assert.equal(dueAtShop(items, [], 588), 2352);
  assert.equal(dueAtShop(items, [{ id: "a", qty: 1 }], 588), 882);
  assert.equal(dueAtShop(items, [{ id: "a", qty: 0 }], 588), 0); // nothing given: the token goes back
});
