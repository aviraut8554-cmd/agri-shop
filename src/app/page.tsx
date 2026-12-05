"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Empty, Stat, Table } from "@/components/ui";
import { addDays, daysBetween, fmtDate, money, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { balances, openDocs, stockByBatch } from "@/lib/ops";

async function load() {
  const td = today();
  const week = addDays(td, 7);
  const sales = (await db.sales.where("date").equals(td).toArray()).filter((s) => s.status === "active");
  const pays = (await db.payments.where("date").equals(td).toArray()).filter((p) => !p.deleted && p.direction === "in");
  const fb = await balances("farmer");
  const sb = await balances("supplier");
  const purchases = (await db.purchases.where("dueDate").belowOrEqual(week).toArray()).filter((p) => p.status === "active");
  const q = await stockByBatch();
  const batches = await db.batches.toArray();
  const products = new Map((await db.products.toArray()).map((p) => [p.id, p]));
  let value = 0;
  const expiring: { name: string; batch: string; expiry: string; qty: number }[] = [];
  const perProduct = new Map<string, number>();
  for (const b of batches) {
    const qty = q.get(b.id) ?? 0;
    const p = products.get(b.productId);
    if (!p || p.deleted) continue;
    perProduct.set(p.id, (perProduct.get(p.id) ?? 0) + qty);
    if (qty <= 0) continue;
    value += qty * b.purchaseRate;
    if (b.expiry && b.expiry <= addDays(td, 60)) expiring.push({ name: p.name, batch: b.batchNo, expiry: b.expiry, qty });
  }
  const low = [...products.values()].filter((p) => p.active && !p.deleted && (perProduct.get(p.id) ?? 0) <= p.reorderLevel);
  const licences = (await db.licences.toArray()).filter((l) => !l.deleted && l.validTill && l.validTill <= addDays(td, 60));
  // Supplier bills due by next week (overdue included), after payments and returns.
  let dueWeek = 0;
  const suppliers = new Set([...purchases.map((p) => p.supplierId), ...[...sb.entries()].filter(([, v]) => v > 0).map(([k]) => k)]);
  for (const id of suppliers) {
    const sup = await db.parties.get(id);
    if (!sup) continue;
    for (const d of await openDocs(sup)) if (d.due > 0 && d.dueDate <= week) dueWeek += d.due;
  }
  return {
    todaySales: r2(sales.reduce((s, x) => s + x.total, 0)),
    bills: sales.length,
    todayCredit: r2(sales.reduce((s, x) => s + x.credit, 0)),
    collection: r2(pays.reduce((s, p) => s + p.amount, 0) + sales.reduce((s, x) => s + x.paidCash + x.paidUpi, 0)),
    farmerDues: r2([...fb.values()].reduce((s, v) => s + Math.max(0, v), 0)),
    supplierDues: r2([...sb.values()].reduce((s, v) => s + Math.max(0, v), 0)),
    dueWeek: r2(dueWeek),
    value: r2(value),
    expiring: expiring.sort((a, b) => a.expiry.localeCompare(b.expiry)),
    low,
    licences,
  };
}

export default function Dashboard() {
  const { t, can } = useApp();
  const d = useLiveQuery(load, []);
  const td = today();
  if (!d) return null;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t("dashboard")}</h1>
        <div className="flex gap-2">
          <Link href="/billing/"><Button>+ {t("billing")}</Button></Link>
          <Link href="/purchase/"><Button variant="secondary">+ {t("purchase")}</Button></Link>
        </div>
      </div>
      {d.licences.length > 0 && (
        <Card className="mb-4 border-red-300 bg-red-50" title={t("licenceAlerts")}>
          {d.licences.map((l) => (
            <div key={l.id} className="text-sm">
              {l.kind} · {l.number} · {t("validTill")} {fmtDate(l.validTill)} ({daysBetween(td, l.validTill)} {t("days")})
            </div>
          ))}
        </Card>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={`${t("todaySales")} (${d.bills})`} value={money(d.todaySales)} tone="green" />
        <Stat label={t("todayCollection")} value={money(d.collection)} />
        <Stat label={t("farmerDues")} value={money(d.farmerDues)} tone="red" />
        <Stat label={`${t("supplierDues")} · ${t("dueThisWeek")}`} value={<>{money(d.supplierDues)}<div className="text-sm font-semibold text-amber-700">{money(d.dueWeek)}</div></>} />
        {can("seeCost") && <Stat label={t("stockValue")} value={money(d.value)} />}
        <Stat label={`${t("credit")} — ${t("todaySales")}`} value={money(d.todayCredit)} tone="amber" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={`${t("expiringSoon")} (60 ${t("days")})`} action={<Link className="text-sm text-emerald-800 underline" href="/stock/">{t("view")}</Link>}>
          {d.expiring.length === 0 ? <Empty>{t("noData")}</Empty> : (
            <Table>
              <tbody>
                {d.expiring.slice(0, 10).map((e, i) => (
                  <tr key={i}>
                    <td>{e.name}</td>
                    <td>{e.batch}</td>
                    <td>{fmtDate(e.expiry)} {e.expiry < td && <Badge tone="red">{t("expired")}</Badge>}</td>
                    <td className="text-right">{e.qty}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <Card title={t("lowStock")} action={<Link className="text-sm text-emerald-800 underline" href="/stock/">{t("view")}</Link>}>
          {d.low.length === 0 ? <Empty>{t("noData")}</Empty> : (
            <ul className="text-sm">
              {d.low.slice(0, 10).map((p) => <li key={p.id} className="border-b border-slate-100 py-1.5">{p.name} <span className="text-slate-500">· {p.company}</span></li>)}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
