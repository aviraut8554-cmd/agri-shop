import { test } from "node:test";
import assert from "node:assert/strict";
import { matchScore, skeleton } from "../src/lib/search";

test("English and Devanagari spellings match", () => {
  const cases: [string, string[], boolean][] = [
    ["dap", ["DAP 50kg", "डीएपी"], true],
    ["डीएपी", ["DAP 50kg", "डीएपी"], true],
    ["soyabin", ["Soybean JS-335", "सोयाबीन बियाणे"], true],
    ["ramesh", ["Ramesh Patil", "रमेश पाटील"], true],
    ["रमेश", ["Ramesh Patil", ""], true],
    ["patil", ["Ramesh Patil"], true],
    ["coragen", ["Coragen 60ml", "कोराजन"], true],
    ["kapus", ["Bt Cotton 475g", "कापूस बियाणे"], true],
    ["urea", ["DAP 50kg", "डीएपी"], false],
    ["neem", ["Neem Oil 1L", "निम तेल"], true],
    ["xyz", ["Coragen 60ml"], false],
  ];
  for (const [q, f, want] of cases) assert.equal(matchScore(q, f) > 0, want, `${q} vs ${f.join("/")} (${skeleton(q)})`);
});

test("exact match ranks above sound-alike", () => {
  assert.equal(matchScore("dap", ["DAP 50kg"]), 2);
  assert.equal(matchScore("dap", ["डीएपी"]), 1);
});

test("phone digits", () => {
  assert.equal(matchScore("0001", ["Ramesh"], "+91 98000 00001") > 0, true);
  assert.equal(matchScore("98000", ["Ramesh"], "9800000001") > 0, true);
  assert.equal(matchScore("5555", ["Ramesh"], "9800000001"), 0);
});
