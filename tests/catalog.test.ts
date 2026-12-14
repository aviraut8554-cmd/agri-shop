import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG, searchCatalog } from "../src/lib/catalog";

test("ready list: unique names, HSN and GST on every item, seeds nil-rated", () => {
  const names = new Set<string>();
  for (const c of CATALOG) {
    assert.ok(!names.has(c.name.toLowerCase()), `duplicate ${c.name}`);
    names.add(c.name.toLowerCase());
    assert.ok(c.hsn.length >= 4, `hsn ${c.name}`);
    assert.ok([0, 5, 18].includes(c.gstRate), `gst ${c.name}`);
    if (c.category === "seed") assert.equal(c.gstRate, 0);
    if (c.category === "pesticide") assert.equal(c.hsn.slice(0, 4), "3808");
  }
  assert.ok(CATALOG.length > 200);
});

test("ready list search matches brand, technical name and company words", () => {
  assert.ok(searchCatalog("coragen 60").some((c) => c.name === "Coragen 60ml"));
  assert.ok(searchCatalog("imidacloprid").length >= 3);
  assert.ok(searchCatalog("syngenta karate").every((c) => c.brand === "Karate"));
  assert.equal(searchCatalog("").length, 0);
});
