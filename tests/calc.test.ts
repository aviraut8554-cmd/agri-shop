import { test } from "node:test";
import assert from "node:assert/strict";
import { calcPurchaseLine, calcSaleLine, gstSummary, totals } from "../src/lib/calc";

const close = (a: number, b: number) => Math.abs(a - b) < 0.001;

test("line parts add up to the line amount and CGST + SGST equals tax, to the paisa", () => {
  for (let qty = 1; qty <= 12; qty++)
    for (let rate = 1; rate <= 900; rate += 13.37)
      for (const gst of [0, 5, 12, 18, 28])
        for (const disc of [0, 2.5, 7]) {
          const li = { productId: "p", name: "x", batchId: "b", batchNo: "", expiry: "", hsn: "", unit: "", qty, rate: Math.round(rate * 100) / 100, discountPct: disc, gstRate: gst, taxable: 0, tax: 0, amount: 0 };
          const s = calcSaleLine(li);
          assert.ok(close(s.taxable + s.tax, s.amount), `sale ${JSON.stringify(li)}`);
          const p = calcPurchaseLine(li);
          assert.ok(close(p.taxable + p.tax, p.amount), `purchase ${JSON.stringify(li)}`);
          const g = gstSummary([s], false)[0];
          assert.ok(close(g.cgst + g.sgst, s.tax), `split ${JSON.stringify(li)}`);
        }
});

test("bill total is the rounded sum and round off makes up the difference", () => {
  const items = [
    { qty: 3, rate: 333.33, gstRate: 5 },
    { qty: 1, rate: 99.99, gstRate: 18, discountPct: 3 },
  ].map((x) => calcSaleLine({ productId: "p", name: "x", batchId: "b", batchNo: "", expiry: "", hsn: "", unit: "", discountPct: 0, taxable: 0, tax: 0, amount: 0, ...x }));
  const t = totals(items);
  assert.equal(t.total, 1097);
  assert.ok(close(t.taxable + t.tax + t.roundOff, t.total));
  assert.ok(close(items.reduce((s, i) => s + i.amount, 0), t.taxable + t.tax));
});
