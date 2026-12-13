"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Empty, PageTitle } from "@/components/ui";
import { addDays, money } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { stockByBatch } from "@/lib/ops";
import { suggestOrder } from "@/lib/reorder";

const RECENT = 60;

/** Kitna maal mangwayein: order quantities worked out from this shop's own sales. */
export default function ReorderPage() {
  const { t, has, can } = useApp();
  const [cover, setCover] = useState(30);
  const rows = useLiveQuery(async () => {
    const td = today();
    const [products, batches, q, sales, orders] = await Promise.all([
      db.products.toArray(),
      db.batches.toArray(),
      stockByBatch(),
      db.sales.where("date").aboveOrEqual(addDays(td, -400)).toArray(),
      db.purchaseOrders.toArray(),
    ]);
    const stock = new Map<string, number>();
    const cost = new Map<string, { at: string; rate: number }>(); // newest batch's purchase rate
    for (const b of batches) {
      if (b.deleted) continue;
      stock.set(b.productId, (stock.get(b.productId) ?? 0) + (q.get(b.id) ?? 0));
      const c = cost.get(b.productId);
      if (b.purchaseRate > 0 && (!c || b.createdAt > c.at)) cost.set(b.productId, { at: b.createdAt, rate: b.purchaseRate });
    }
    const recentFrom = addDays(td, -RECENT);
    const lyFrom = addDays(td, -365);
    const lyTo = addDays(lyFrom, cover);
    const recent = new Map<string, number>();
    const lastYear = new Map<string, number>();
    for (const s of sales) {
      if (s.status !== "active") continue;
      for (const i of s.items) {
        const n = i.qty + (i.freeQty ?? 0);
        if (s.date >= recentFrom) recent.set(i.productId, (recent.get(i.productId) ?? 0) + n);
        if (s.date >= lyFrom && s.date < lyTo) lastYear.set(i.productId, (lastYear.get(i.productId) ?? 0) + n);
      }
    }
    const onOrder = new Map<string, number>();
    for (const o of orders) if (!o.deleted && o.status === "open") for (const l of o.items) onOrder.set(l.productId, (onOrder.get(l.productId) ?? 0) + l.qty);
    return products
      .filter((p) => !p.deleted && p.active !== 0)
      .map((p) => {
        const x = { productId: p.id, soldRecent: recent.get(p.id) ?? 0, soldLastYear: lastYear.get(p.id) ?? 0, stock: stock.get(p.id) ?? 0, onOrder: onOrder.get(p.id) ?? 0 };
        return { p, x, s: suggestOrder(x, RECENT, cover), rate: cost.get(p.id)?.rate ?? 0 };
      })
      .filter((r) => r.s.order > 0)
      .sort((a, b) => b.s.order * b.rate - a.s.order * a.rate || b.s.order - a.s.order);
  }, [cover]);

  if (!has("reorder")) {
    return (
      <>
        <PageTitle>{t("reorder")}</PageTitle>
        <Card><p className="py-4 text-center text-slate-600">{t("inPlan").replace("{plan}", t("plan_promax"))}</p></Card>
      </>
    );
  }
  return (
    <>
      <PageTitle action={can("purchase") && has("orders") ? <Link href="/orders/"><Button variant="secondary">{t("purchaseOrders")}</Button></Link> : undefined}>{t("reorder")}</PageTitle>
      <Card className="mb-4">
        <p className="text-sm text-slate-600">{t("reorderLead").replace("{n}", String(RECENT))}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span>{t("reorderCover")}:</span>
          {[15, 30, 45, 60].map((d) => (
            <button key={d} onClick={() => setCover(d)} className={`rounded-full px-3 py-1.5 font-semibold ${cover === d ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
              {d} {t("days")}
            </button>
          ))}
        </div>
      </Card>
      <Card>
        {!rows ? null : rows.length === 0 ? (
          <Empty>✅ {t("reorderNone")}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="tbl w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left">{t("product")}</th>
                  <th className="ph-hide text-right">{t("soldDays").replace("{n}", String(RECENT))}</th>
                  <th className="ph-hide text-right">{t("soldLastYear")}</th>
                  <th className="text-right">{t("stock")}</th>
                  <th className="ph-hide text-right">{t("onOrder")}</th>
                  <th className="text-right">{t("orderQty")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ p, x, s, rate }) => (
                  <tr key={p.id}>
                    <td>
                      <div className="font-semibold">{p.name}</div>
                      <div className="text-xs text-slate-500">{s.basis === "lastYear" ? t("basisLastYear") : t("basisRecent")}{rate ? ` · ~${money(s.order * rate)} ${t("exGst")}` : ""}</div>
                    </td>
                    <td className="ph-hide text-right">{x.soldRecent}</td>
                    <td className="ph-hide text-right">{x.soldLastYear}</td>
                    <td className="text-right">{Math.max(0, x.stock)}</td>
                    <td className="ph-hide text-right">{x.onOrder}</td>
                    <td className="text-right text-base font-bold">{s.order} <span className="text-xs font-normal text-slate-500">{p.unit}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">{t("reorderFoot")}</p>
      </Card>
    </>
  );
}
