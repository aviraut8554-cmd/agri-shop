import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRef, okLink, orderLines, refLooksRight, youtubeThumb } from "../src/lib/kisan";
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
