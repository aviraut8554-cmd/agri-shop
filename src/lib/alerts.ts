import { addDays, daysBetween, fmtDate, money, r2 } from "./calc";
import { allRows, db, getSetting, setSetting, today } from "./db";
import { openDocsAll, stockByBatch, balances } from "./ops";

export type AlertLevel = "red" | "amber" | "blue";
export type AlertGroup = "stock" | "farmers" | "suppliers" | "compliance" | "shop";

export interface Alert {
  id: string; // stable key, used for snooze
  level: AlertLevel;
  group: AlertGroup;
  title: string;
  detail: string;
  href: string;
}

type T = (k: string) => string;
const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(p[k] ?? ""));

const MAX_PER_KIND = 8;

/** Everything the shop owner should look at today. */
export async function computeAlerts(t: T, opts: { owner: boolean; syncPending: number; syncError: string }): Promise<Alert[]> {
  const td = today();
  const out: Alert[] = [];
  const push = (a: Alert) => out.push(a);

  /* ---------- Stock ---------- */
  const [products, batches, qty] = await Promise.all([allRows(db.products), allRows(db.batches), stockByBatch()]);
  const pmap = new Map(products.filter((p) => !p.deleted).map((p) => [p.id, p]));
  const perProduct = new Map<string, number>();
  const expired: { name: string; batch: string; expiry: string; qty: number; unit: string }[] = [];
  const soon30: typeof expired = [];
  let soon90 = 0;
  for (const b of batches) {
    const p = pmap.get(b.productId);
    if (!p || b.deleted) continue;
    const q = qty.get(b.id) ?? 0;
    perProduct.set(p.id, (perProduct.get(p.id) ?? 0) + q);
    if (q <= 0 || !b.expiry) continue;
    const row = { name: p.name, batch: b.batchNo, expiry: b.expiry, qty: r2(q), unit: p.unit };
    if (b.expiry < td) expired.push(row);
    else if (b.expiry <= addDays(td, 30)) soon30.push(row);
    else if (b.expiry <= addDays(td, 90)) soon90++;
  }
  expired.sort((a, b) => a.expiry.localeCompare(b.expiry));
  soon30.sort((a, b) => a.expiry.localeCompare(b.expiry));
  for (const e of expired.slice(0, MAX_PER_KIND)) {
    push({ id: `exp:${e.name}:${e.batch}`, level: "red", group: "stock", title: fill(t("alExpired"), e), detail: fill(t("alExpiredDetail"), { ...e, date: fmtDate(e.expiry) }), href: "/products/?filter=expired" });
  }
  if (expired.length > MAX_PER_KIND) push({ id: "exp:more", level: "red", group: "stock", title: fill(t("alMore"), { n: expired.length - MAX_PER_KIND }), detail: t("alExpiredMore"), href: "/products/?filter=expired" });
  for (const e of soon30.slice(0, MAX_PER_KIND)) {
    push({ id: `soon:${e.name}:${e.batch}`, level: "amber", group: "stock", title: fill(t("alExpiring"), { ...e, days: daysBetween(td, e.expiry) }), detail: fill(t("alExpiredDetail"), { ...e, date: fmtDate(e.expiry) }), href: "/products/?filter=near" });
  }
  if (soon30.length > MAX_PER_KIND) push({ id: "soon:more", level: "amber", group: "stock", title: fill(t("alMore"), { n: soon30.length - MAX_PER_KIND }), detail: t("alExpiringMore"), href: "/products/?filter=near" });
  if (soon90 > 0) push({ id: `soon90:${soon90}`, level: "blue", group: "stock", title: fill(t("alExpiring90"), { n: soon90 }), detail: t("alExpiring90Detail"), href: "/products/?filter=near" });

  const active = [...pmap.values()].filter((p) => p.active);
  const out0 = active.filter((p) => (perProduct.get(p.id) ?? 0) <= 0);
  const low = active.filter((p) => {
    const q = perProduct.get(p.id) ?? 0;
    return q > 0 && q <= p.reorderLevel;
  });
  if (out0.length) push({ id: `out:${out0.length}`, level: "red", group: "stock", title: fill(t("alOutOfStock"), { n: out0.length }), detail: out0.slice(0, 5).map((p) => p.name).join(", ") + (out0.length > 5 ? "…" : ""), href: "/products/?filter=out" });
  if (low.length) push({ id: `low:${low.length}`, level: "amber", group: "stock", title: fill(t("alLowStock"), { n: low.length }), detail: low.slice(0, 5).map((p) => `${p.name} (${perProduct.get(p.id)})`).join(", ") + (low.length > 5 ? "…" : ""), href: "/products/?filter=low" });

  /* ---------- Farmers (money to receive) ---------- */
  const parties = new Map((await allRows(db.parties)).map((p) => [p.id, p]));
  const farmerDocs = await openDocsAll("farmer");
  const fOverdue: { id: string; name: string; amt: number; days: number }[] = [];
  const fSoon: { id: string; name: string; amt: number; date: string }[] = [];
  for (const [pid, docs] of farmerDocs) {
    const p = parties.get(pid);
    if (!p || p.deleted) continue;
    let od = 0, oldest = 0, soon = 0, soonDate = "";
    for (const d of docs) {
      if (d.due <= 0) continue;
      if (d.dueDate < td) {
        od += d.due;
        oldest = Math.max(oldest, daysBetween(d.dueDate, td));
      } else if (d.dueDate <= addDays(td, 7)) {
        soon += d.due;
        if (!soonDate || d.dueDate < soonDate) soonDate = d.dueDate;
      }
    }
    if (od > 0.5) fOverdue.push({ id: pid, name: p.name, amt: r2(od), days: oldest });
    if (soon > 0.5) fSoon.push({ id: pid, name: p.name, amt: r2(soon), date: soonDate });
  }
  fOverdue.sort((a, b) => b.amt - a.amt);
  fSoon.sort((a, b) => a.date.localeCompare(b.date));
  for (const f of fOverdue.slice(0, MAX_PER_KIND)) {
    push({ id: `fod:${f.id}`, level: "red", group: "farmers", title: fill(t("alFarmerOverdue"), { name: f.name, amt: money(f.amt) }), detail: fill(t("alOverdueDays"), { days: f.days }), href: `/party/?id=${f.id}` });
  }
  if (fOverdue.length > MAX_PER_KIND) push({ id: "fod:more", level: "red", group: "farmers", title: fill(t("alMore"), { n: fOverdue.length - MAX_PER_KIND }), detail: t("alFarmerOverdueMore"), href: "/dues/" });
  for (const f of fSoon.slice(0, MAX_PER_KIND)) {
    push({ id: `fsoon:${f.id}:${f.date}`, level: "amber", group: "farmers", title: fill(t("alFarmerDueSoon"), { name: f.name, amt: money(f.amt) }), detail: fill(t("alDueOn"), { date: fmtDate(f.date) }), href: `/party/?id=${f.id}` });
  }
  if (fSoon.length > MAX_PER_KIND) push({ id: "fsoon:more", level: "amber", group: "farmers", title: fill(t("alMore"), { n: fSoon.length - MAX_PER_KIND }), detail: t("alFarmerDueSoonMore"), href: "/dues/" });

  // Over credit limit.
  const fb = await balances("farmer");
  for (const [pid, bal] of fb) {
    const p = parties.get(pid);
    if (p && !p.deleted && p.creditLimit > 0 && bal > p.creditLimit) {
      push({ id: `limit:${pid}`, level: "amber", group: "farmers", title: fill(t("alOverLimit"), { name: p.name }), detail: fill(t("alOverLimitDetail"), { bal: money(bal), limit: money(p.creditLimit) }), href: `/party/?id=${pid}` });
    }
  }

  /* ---------- Suppliers (money to pay) ---------- */
  if (opts.owner) {
    const supDocs = await openDocsAll("supplier");
    for (const [pid, docs] of supDocs) {
      const p = parties.get(pid);
      if (!p || p.deleted) continue;
      let od = 0, soon = 0, soonDate = "", oldest = 0;
      for (const d of docs) {
        if (d.due <= 0) continue;
        if (d.dueDate < td) {
          od += d.due;
          oldest = Math.max(oldest, daysBetween(d.dueDate, td));
        } else if (d.dueDate <= addDays(td, 7)) {
          soon += d.due;
          if (!soonDate || d.dueDate < soonDate) soonDate = d.dueDate;
        }
      }
      if (od > 0.5) push({ id: `sod:${pid}`, level: "red", group: "suppliers", title: fill(t("alSupplierOverdue"), { name: p.name, amt: money(r2(od)) }), detail: fill(t("alOverdueDays"), { days: oldest }), href: `/party/?id=${pid}` });
      if (soon > 0.5) push({ id: `ssoon:${pid}:${soonDate}`, level: "amber", group: "suppliers", title: fill(t("alSupplierDueSoon"), { name: p.name, amt: money(r2(soon)) }), detail: fill(t("alDueOn"), { date: fmtDate(soonDate) }), href: `/party/?id=${pid}` });
    }
    // Cheques given to suppliers that will be presented in the next 3 days.
    for (const pay of await db.payments.where("date").aboveOrEqual(addDays(td, -60)).toArray()) {
      if (pay.deleted || pay.mode !== "cheque" || pay.direction !== "out" || !pay.chequeDate) continue;
      if (pay.chequeDate >= td && pay.chequeDate <= addDays(td, 3)) {
        const p = parties.get(pay.partyId);
        push({ id: `chq:${pay.id}`, level: "amber", group: "suppliers", title: fill(t("alCheque"), { amt: money(pay.amount), name: p?.name ?? "" }), detail: fill(t("alChequeDetail"), { no: pay.reference, date: fmtDate(pay.chequeDate) }), href: `/party/?id=${pay.partyId}` });
      }
    }
    // Credit notes still not received from suppliers (purchase returns older than 7 days).
    for (const r of await db.returns.where("kind").equals("purchase").toArray()) {
      if (r.deleted || r.settle !== "credit" || r.creditNoteReceived || r.date > addDays(td, -7)) continue;
      const p = parties.get(r.partyId);
      push({ id: `cn:${r.id}`, level: "amber", group: "suppliers", title: fill(t("alCreditNotePending"), { name: p?.name ?? "", amt: money(r.total) }), detail: fill(t("alSince"), { date: fmtDate(r.date) }), href: "/purchases/" });
    }
  }

  /* ---------- Licences ---------- */
  for (const l of await allRows(db.licences)) {
    if (l.deleted || !l.validTill) continue;
    const days = daysBetween(td, l.validTill);
    if (days < 0) push({ id: `lic:${l.id}:x`, level: "red", group: "compliance", title: fill(t("alLicenceExpired"), { kind: l.kind === "gst" ? "GST" : t(l.kind), no: l.number }), detail: fill(t("alSince"), { date: fmtDate(l.validTill) }), href: "/settings/" });
    else if (days <= 60) push({ id: `lic:${l.id}:${days <= 15 ? "15" : "60"}`, level: days <= 15 ? "red" : "amber", group: "compliance", title: fill(t("alLicenceRenew"), { kind: l.kind === "gst" ? "GST" : t(l.kind), days }), detail: `${l.number} · ${fmtDate(l.validTill)}`, href: "/settings/" });
  }
  const noHsn = [...pmap.values()].filter((p) => p.active && !p.hsn.trim());
  if (opts.owner && noHsn.length) push({ id: `hsn:${noHsn.length}`, level: "blue", group: "compliance", title: fill(t("alNoHsn"), { n: noHsn.length }), detail: noHsn.slice(0, 5).map((p) => p.name).join(", "), href: "/products/?filter=nohsn" });

  /* ---------- Shop routine ---------- */
  const yesterday = addDays(td, -1);
  const hadSales = (await db.sales.where("date").equals(yesterday).count()) > 0;
  const closed = (await db.dayClosings.where("date").equals(yesterday).toArray()).some((c) => !c.deleted);
  if (hadSales && !closed) push({ id: `close:${yesterday}`, level: "amber", group: "shop", title: t("alDayNotClosed"), detail: fmtDate(yesterday), href: "/cashbook/" });
  if (opts.syncError) push({ id: "sync:err", level: "red", group: "shop", title: t("syncError"), detail: t(opts.syncError), href: "/settings/?tab=bill" });
  else if (opts.syncPending > 0 && !navigator.onLine) push({ id: "sync:pending", level: "blue", group: "shop", title: fill(t("alUnsynced"), { n: opts.syncPending }), detail: t("alUnsyncedDetail"), href: "/settings/?tab=bill" });

  const order: Record<AlertLevel, number> = { red: 0, amber: 1, blue: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

/* ---------- Snooze ("hide until tomorrow") ---------- */

const KEY = "alertSnooze";

export async function snoozed(): Promise<Record<string, string>> {
  try {
    const all = JSON.parse((await getSetting(KEY)) || "{}") as Record<string, string>;
    const td = today();
    return Object.fromEntries(Object.entries(all).filter(([, until]) => until > td));
  } catch {
    return {};
  }
}

export async function snooze(ids: string[]): Promise<void> {
  const cur = await snoozed();
  const until = addDays(today(), 1);
  for (const id of ids) cur[id] = until;
  await setSetting(KEY, JSON.stringify(cur));
}
