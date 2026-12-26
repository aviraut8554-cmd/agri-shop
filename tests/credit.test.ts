import { test } from "node:test";
import assert from "node:assert/strict";
import { byVillage, farmerRating, isHarvestTime, oldestLateDays, planState, splitPlan } from "../src/lib/credit";
import { remindList } from "../src/lib/recovery";
import type { Party } from "../src/lib/types";
import type { OpenDoc } from "../src/lib/ops";

const td = "2026-12-15";
const farmer = (id: string, x: Partial<Party> = {}): Party =>
  ({ id, shopId: "s", type: "farmer", name: id, nameLocal: "", village: "Kendur", phone: "98", gstin: "", state: "", creditLimit: 0, creditDays: 0, openingBalance: 0, companies: "", notes: "", ...x }) as Party;
const doc = (due: number, dueDate: string, date = "2026-06-01"): OpenDoc => ({ docId: `${due}-${dueDate}-${date}`, no: "", date, dueDate, amount: due, paid: 0, due });

test("rating: A on time, B late, C 90+ days late or over limit", () => {
  assert.equal(farmerRating(farmer("a"), 0, [], td), "A");
  assert.equal(farmerRating(farmer("a"), 5000, [doc(5000, "2027-01-30")], td), "A");
  assert.equal(farmerRating(farmer("b"), 5000, [doc(5000, "2026-11-15")], td), "B");
  assert.equal(farmerRating(farmer("c"), 5000, [doc(5000, "2026-09-01")], td), "C");
  assert.equal(farmerRating(farmer("c", { creditLimit: 3000 }), 5000, [doc(5000, "2027-01-30")], td), "C");
  assert.equal(oldestLateDays([doc(10, "2026-12-05"), doc(10, "2026-11-15")], td), 30);
  // On a plan and paying the instalments: judged by the plan, not the old bill.
  const onPlan = farmer("p", { plan: { start: "2026-10-01", parts: [{ date: "2027-02-01", amount: 5000 }] } });
  assert.equal(farmerRating(onPlan, 5000, [doc(5000, "2026-06-01")], td), "A");
  const behind = farmer("p", { plan: { start: "2026-08-01", parts: [{ date: "2026-08-15", amount: 2000 }, { date: "2027-02-01", amount: 3000 }] } });
  assert.equal(farmerRating(behind, 5000, [doc(5000, "2026-06-01")], td), "C");
});

test("harvest time: harvest month or the month after", () => {
  assert.equal(isHarvestTime(farmer("x", { harvestMonths: [11] }), td), true);
  assert.equal(isHarvestTime(farmer("x", { harvestMonths: [12] }), td), true);
  assert.equal(isHarvestTime(farmer("x", { harvestMonths: [10] }), td), false);
  assert.equal(isHarvestTime(farmer("x", { harvestMonths: [12] }), "2027-01-10"), true);
  assert.equal(isHarvestTime(farmer("x"), td), false);
});

test("instalments: split adds up; only due instalments are asked; new bills not yet due are not asked", () => {
  const parts = splitPlan(10000, 3, "2026-11-01", 30);
  assert.equal(parts.reduce((s, x) => s + x.amount, 0), 10000);
  assert.deepEqual(parts.map((x) => x.date), ["2026-11-01", "2026-12-01", "2026-12-31"]);
  const plan = { start: "2026-10-15", parts };
  // Nothing paid yet: two instalments fell due.
  assert.deepEqual(parts.map((x) => x.amount), [3333, 3333, 3334]);
  assert.equal(planState(plan, 10000, [doc(10000, "2026-07-01")], td).ask, 6666);
  // First instalment paid: only the second is due.
  assert.equal(planState(plan, 6667, [doc(6667, "2026-07-01")], td).ask, 3333);
  // A new bill after the plan, due later, is not asked now.
  const st = planState(plan, 6667 + 2000, [doc(6667, "2026-07-01"), doc(2000, "2027-03-01", "2026-12-10")], td);
  assert.equal(st.ask, 3333);
  assert.equal(st.next?.date, "2026-12-31");
});

test("reminders: harvest-time farmers first; plan farmers asked only their instalment", () => {
  const parties = [
    farmer("big", { harvestMonths: [6] }),
    farmer("harvest", { harvestMonths: [11] }),
    farmer("plan", { plan: { start: "2026-10-01", parts: [{ date: "2026-12-01", amount: 1000 }, { date: "2027-02-01", amount: 4000 }] } }),
    farmer("planOk", { plan: { start: "2026-10-01", parts: [{ date: "2027-02-01", amount: 5000 }] } }),
  ];
  const docs = new Map<string, OpenDoc[]>([
    ["big", [doc(9000, "2026-11-01")]],
    ["harvest", [doc(2000, "2026-11-01")]],
    ["plan", [doc(5000, "2026-07-01")]],
    ["planOk", [doc(5000, "2026-07-01")]],
  ]);
  const bal = new Map([...docs].map(([k, v]) => [k, v.reduce((s, d) => s + d.due, 0)]));
  const list = remindList(parties, docs, bal, td);
  assert.deepEqual(list.map((r) => r.party.id), ["harvest", "big", "plan"]);
  const p = list.find((r) => r.party.id === "plan")!;
  assert.equal(p.ask, 1000);
  assert.equal(p.onPlan, true);
  assert.equal(list[0].ask, 2000);
});

test("by village: grouped, most overdue first", () => {
  const parties = [farmer("a", { village: "Pabal" }), farmer("b", { village: "Kendur" }), farmer("c", { village: "kendur " }), farmer("d", { village: "" })];
  const docs = new Map<string, OpenDoc[]>([["a", [doc(1000, "2027-01-01")]], ["b", [doc(500, "2026-11-01")]], ["c", [doc(700, "2026-12-01")]], ["d", [doc(100, "2026-10-01")]]]);
  const bal = new Map([...docs].map(([k, v]) => [k, v.reduce((s, d) => s + d.due, 0)]));
  const rows = byVillage(parties, bal, docs, td, "No village");
  assert.deepEqual(rows.map((r) => [r.village, r.total, r.farmers.length]), [["Kendur", 1200, 2], ["No village", 100, 1], ["Pabal", 1000, 1]]);
});
