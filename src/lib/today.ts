// "What to do today" for the dashboard: a few grouped tasks, each with one action.
import { addDays, daysBetween, r2 } from "./calc";
import { allRows, db, today } from "./db";
import { cashBook, openDocsAll, stockByBatch } from "./ops";
import { schemeProgress } from "./ops2";
import { expensesOfMonth } from "./expenses";
import type { Feature } from "./types";

export interface Task {
  id: string;
  level: "red" | "amber" | "blue";
  icon: string;
  title: string; // i18n key
  params: Record<string, string | number>;
  detail: string; // names, already readable
  action: string; // i18n key of the button
  href: string;
}

export interface TodayData {
  sales: number;
  bills: number;
  received: number; // cash + UPI at the counter and from khata
  creditGiven: number;
  cashInDrawer: number;
  closedToday: boolean;
  tasks: Task[];
}

const names = (list: string[], n = 3) => list.slice(0, n).join(", ") + (list.length > n ? ` +${list.length - n}` : "");

export async function loadToday(opts: { owner: boolean; staff: boolean; has: (f: Feature) => boolean; canPurchase: boolean }): Promise<TodayData> {
  const td = today();
  const week = addDays(td, 7);
  const [sales, pays, cb, parties] = await Promise.all([
    db.sales.where("date").equals(td).toArray(),
    db.payments.where("date").equals(td).toArray(),
    cashBook(td),
    allRows(db.parties),
  ]);
  const active = sales.filter((s) => s.status === "active");
  const pmap = new Map(parties.map((p) => [p.id, p]));
  const tasks: Task[] = [];

  /* Money to collect from farmers. */
  const fDocs = await openDocsAll("farmer");
  const overdue: { name: string; amt: number }[] = [];
  const soon: { name: string; amt: number }[] = [];
  for (const [id, docs] of fDocs) {
    const p = pmap.get(id);
    if (!p || p.deleted) continue;
    let od = 0, sn = 0;
    for (const d of docs) {
      if (d.due <= 0) continue;
      if (d.dueDate < td) od += d.due;
      else if (d.dueDate <= week) sn += d.due;
    }
    if (od > 0.5) overdue.push({ name: p.name, amt: od });
    if (sn > 0.5) soon.push({ name: p.name, amt: sn });
  }
  overdue.sort((a, b) => b.amt - a.amt);
  if (overdue.length)
    tasks.push({ id: "collect", level: "red", icon: "💰", title: "tdCollect", params: { n: overdue.length, amt: r2(overdue.reduce((s, x) => s + x.amt, 0)) }, detail: names(overdue.map((x) => x.name)), action: "tdSendReminders", href: opts.has("reminders") && !opts.staff ? "/recovery/" : "/dues/" });
  if (soon.length)
    tasks.push({ id: "soon", level: "amber", icon: "📅", title: "tdDueSoon", params: { n: soon.length, amt: r2(soon.reduce((s, x) => s + x.amt, 0)) }, detail: names(soon.map((x) => x.name)), action: "tdSee", href: "/dues/" });

  /* Money to pay suppliers this week (owner only). */
  if (opts.owner) {
    let amt = 0;
    const who: string[] = [];
    for (const [id, docs] of await openDocsAll("supplier")) {
      const due = docs.filter((d) => d.due > 0 && d.dueDate <= week).reduce((s, d) => s + d.due, 0);
      if (due > 0.5) {
        amt += due;
        who.push(pmap.get(id)?.name ?? "");
      }
    }
    if (who.length) tasks.push({ id: "pay", level: "amber", icon: "🏭", title: "tdPay", params: { n: who.length, amt: r2(amt) }, detail: names(who), action: "tdSee", href: "/dues/?tab=supplier" });
  }

  /* Stock: out / low, expired, expiring. */
  const [products, batches, q] = await Promise.all([allRows(db.products), allRows(db.batches), stockByBatch()]);
  const per = new Map<string, number>();
  const expired: string[] = [];
  const expiring: string[] = [];
  const prodById = new Map(products.map((p) => [p.id, p]));
  for (const b of batches) {
    const p = prodById.get(b.productId);
    if (!p || p.deleted || b.deleted) continue;
    const qty = q.get(b.id) ?? 0;
    per.set(p.id, (per.get(p.id) ?? 0) + qty);
    if (qty <= 0 || !b.expiry) continue;
    if (b.expiry < td) expired.push(p.name);
    else if (b.expiry <= addDays(td, 30)) expiring.push(p.name);
  }
  const live = products.filter((p) => !p.deleted && p.active);
  const short = live.filter((p) => (per.get(p.id) ?? 0) <= Math.max(0, p.reorderLevel));
  if (short.length) {
    const toOrders = opts.canPurchase && opts.has("orders");
    tasks.push({ id: "buy", level: short.some((p) => (per.get(p.id) ?? 0) <= 0) ? "red" : "amber", icon: "📦", title: "tdBuy", params: { n: short.length }, detail: names(short.map((p) => p.name)), action: toOrders ? "tdMakeOrder" : "tdSee", href: toOrders ? "/orders/" : "/products/?filter=low" });
  }
  if (expired.length)
    tasks.push({ id: "expired", level: "red", icon: "⛔", title: "tdExpired", params: { n: new Set(expired).size }, detail: names([...new Set(expired)]), action: opts.canPurchase ? "tdReturn" : "tdSee", href: "/stock/" });
  if (expiring.length)
    tasks.push({ id: "expiring", level: "amber", icon: "⏳", title: "tdExpiring", params: { n: new Set(expiring).size }, detail: names([...new Set(expiring)]), action: "tdSellFirst", href: "/products/?filter=near" });

  /* Licences. */
  const lic = (await allRows(db.licences)).filter((l) => !l.deleted && l.validTill && l.validTill <= addDays(td, 60));
  if (lic.length && !opts.staff) {
    const first = lic.sort((a, b) => a.validTill.localeCompare(b.validTill))[0];
    tasks.push({ id: "licence", level: first.validTill < td || daysBetween(td, first.validTill) <= 15 ? "red" : "amber", icon: "📜", title: "tdLicence", params: { n: lic.length, days: daysBetween(td, first.validTill) }, detail: lic.map((l) => l.number).join(", "), action: "tdSee", href: "/settings/" });
  }

  /* Yesterday's cash not closed. */
  if (!opts.staff) {
    const y = addDays(td, -1);
    const hadSales = (await db.sales.where("date").equals(y).count()) > 0;
    const closed = (await db.dayClosings.where("date").equals(y).toArray()).some((c) => !c.deleted);
    if (hadSales && !closed) tasks.push({ id: "close", level: "amber", icon: "🧮", title: "tdCloseDay", params: {}, detail: "", action: "tdSee", href: `/close/?date=${y}` });
  }

  /* Monthly bills (rent, salaries, electricity) that fell due this month and are not paid yet. */
  if (opts.owner) {
    const shop = (await allRows(db.shops))[0];
    const list = shop?.monthlyExpenses ?? [];
    if (list.length) {
      const month = td.slice(0, 7);
      const paid = new Set((await expensesOfMonth(month)).map((e) => e.monthlyId).filter(Boolean));
      const due = list.filter((m) => m.day <= Number(td.slice(8, 10)) && !paid.has(m.id));
      if (due.length) {
        tasks.push({ id: "monthly", level: "amber", icon: "🗓", title: "tdMonthly", params: { n: due.length, amt: Math.round(due.reduce((s, m) => s + m.amount, 0)).toLocaleString("en-IN") }, detail: names(due.map((m) => (m.note ? `${m.head} (${m.note})` : m.head))), action: "tdPayNow", href: "/expenses/" });
      }
    }
  }

  /* Company schemes ending within 15 days with a slab still in reach. */
  if (opts.owner && opts.has("schemes")) {
    for (const s of (await db.schemes.where("status").equals("running").toArray()).filter((x) => !x.deleted && x.to >= td && x.to <= addDays(td, 15))) {
      const pr = await schemeProgress(s);
      if (pr.next) tasks.push({ id: `scheme:${s.id}`, level: "blue", icon: "🎯", title: "tdScheme", params: { name: s.name, days: daysBetween(td, s.to) }, detail: "", action: "tdSee", href: "/schemes/" });
    }
  }

  const rank = { red: 0, amber: 1, blue: 2 };
  return {
    sales: r2(active.reduce((s, x) => s + x.total, 0)),
    bills: active.length,
    received: r2(active.reduce((s, x) => s + x.paidCash + x.paidUpi, 0) + pays.filter((p) => !p.deleted && p.direction === "in").reduce((s, p) => s + p.amount, 0)),
    creditGiven: r2(active.reduce((s, x) => s + x.credit, 0)),
    cashInDrawer: cb.closing,
    closedToday: !!cb.closed,
    tasks: tasks.sort((a, b) => rank[a.level] - rank[b.level]),
  };
}
