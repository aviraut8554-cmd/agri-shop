import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { accessMode, normalPlan, oneDeviceOnly, planIncludes } from "../src/lib/plans";
import { db, markRemote, setWriteLock, stamp } from "../src/lib/db";
import { ageing, remindList } from "../src/lib/recovery";
import { suggestOrder } from "../src/lib/reorder";
import type { Party } from "../src/lib/types";
import type { OpenDoc } from "../src/lib/ops";

test("plans: features by tier, old basic is starter, trial has everything", () => {
  assert.equal(normalPlan("basic"), "starter");
  assert.equal(planIncludes("starter", "compliance"), true);
  assert.equal(planIncludes("starter", "insights"), false);
  assert.equal(planIncludes("basic", "estimates"), false);
  assert.equal(planIncludes("pro", "reminders"), true);
  assert.equal(planIncludes("pro", "recovery"), false);
  assert.equal(planIncludes("promax", "marketing"), true);
  assert.equal(planIncludes("trial", "reorder"), true);
  assert.equal(oneDeviceOnly("starter"), true);
  assert.equal(oneDeviceOnly("pro"), false);
});

test("plans: read-only after the end, or after 30 days without an online check", () => {
  assert.deepEqual(accessMode({ usable: false, lastOnlineCheck: "2026-12-10T00:00:00Z", todayIso: "2026-12-14" }), { mode: "readOnly", reason: "ended" });
  assert.equal(accessMode({ usable: true, lastOnlineCheck: "2026-11-15T00:00:00Z", todayIso: "2026-12-14" }).mode, "full");
  assert.deepEqual(accessMode({ usable: true, lastOnlineCheck: "2026-11-10T00:00:00Z", todayIso: "2026-12-14" }), { mode: "readOnly", reason: "offlineTooLong" });
  assert.equal(accessMode({ usable: true, lastOnlineCheck: "", todayIso: "2026-12-14" }).mode, "full");
});

test("write lock blocks local entries but lets cloud records and settings through", async () => {
  const p = stamp("s1", "Owner", { type: "farmer" as const, name: "A", nameLocal: "", village: "", phone: "", gstin: "", state: "", creditLimit: 0, creditDays: 0, openingBalance: 0, companies: "", notes: "" });
  setWriteLock("ended");
  try {
    await assert.rejects(() => db.parties.add(p), /errReadOnly/);
    // A record arriving from the cloud is still saved.
    await db.transaction("rw", db.parties, async () => {
      markRemote();
      await db.parties.put({ ...p, _dirty: 0 } as Party);
    });
    assert.ok(await db.parties.get(p.id));
    await assert.rejects(() => db.parties.update(p.id, { name: "B" }), /errReadOnly/);
  } finally {
    setWriteLock("");
  }
  await db.parties.update(p.id, { name: "B" });
  assert.equal((await db.parties.get(p.id))?.name, "B");
});

const farmer = (id: string, extra: Partial<Party> = {}): Party =>
  ({ id, shopId: "s1", createdAt: "", updatedAt: "", type: "farmer", name: id, nameLocal: "", village: "", phone: "9999999999", gstin: "", state: "", creditLimit: 0, creditDays: 0, openingBalance: 0, companies: "", notes: "", ...extra }) as Party;
const doc = (due: number, dueDate: string): OpenDoc => ({ docId: Math.random().toString(), no: "", date: "", dueDate, amount: due, paid: 0, due });

test("udhaar reminders: overdue or due soon, once a week, not before a promised date", () => {
  const td = "2026-12-14";
  const parties = [
    farmer("late", {}),
    farmer("soon", {}),
    farmer("later", {}),
    farmer("remindedRecently", { lastRemindedAt: "2026-12-10T10:00:00Z" }),
    farmer("promised", { followUpDate: "2026-12-20" }),
    farmer("noPhone", { phone: "" }),
  ];
  const docs = new Map<string, OpenDoc[]>([
    ["late", [doc(1000, "2026-11-01")]],
    ["soon", [doc(500, "2026-12-16")]],
    ["later", [doc(500, "2027-01-30")]],
    ["remindedRecently", [doc(800, "2026-11-01")]],
    ["promised", [doc(800, "2026-11-01")]],
    ["noPhone", [doc(800, "2026-11-01")]],
  ]);
  const bal = new Map([...docs].map(([k, v]) => [k, v.reduce((s, d) => s + d.due, 0)]));
  const list = remindList(parties, docs, bal, td);
  assert.deepEqual(list.map((r) => r.party.id), ["late", "soon"]);
  assert.equal(list[0].daysOverdue, 43);

  const ages = ageing(docs, td);
  assert.equal(ages.find((a) => a.key === "ageNotDue")?.amount, 1000);
  assert.equal(ages.find((a) => a.key === "age31to60")?.amount, 1000 + 800 * 3);
});

test("reorder: larger of recent sales and same days last year, minus stock and open orders", () => {
  assert.deepEqual(suggestOrder({ productId: "p", soldRecent: 60, soldLastYear: 10, stock: 5, onOrder: 5 }, 60, 30), { need: 30, order: 20, basis: "recent" });
  assert.deepEqual(suggestOrder({ productId: "p", soldRecent: 6, soldLastYear: 40, stock: 0, onOrder: 0 }, 60, 30), { need: 40, order: 40, basis: "lastYear" });
  assert.equal(suggestOrder({ productId: "p", soldRecent: 10, soldLastYear: 0, stock: 50, onOrder: 0 }, 60, 30).order, 0);
});
