"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, PageTitle } from "@/components/ui";
import { fmtDate, money, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { stockByBatch } from "@/lib/ops";
import type { Category } from "@/lib/types";

const ORDER: Category[] = ["fertilizer", "pesticide", "seed", "bio", "other"];

/**
 * Daily stock and price board. Dealers must display the stock they hold and their
 * prices (Fertiliser Control Order and Insecticides Order); print this and put it up.
 */
export default function BoardPage() {
  const { t, shop } = useApp();
  const [withZero, setWithZero] = useState(false);
  const data = useLiveQuery(async () => {
    const [products, batches, q] = await Promise.all([db.products.toArray(), db.batches.toArray(), stockByBatch()]);
    const stock = new Map<string, number>();
    for (const b of batches) if (!b.deleted) stock.set(b.productId, r2((stock.get(b.productId) ?? 0) + Math.max(0, q.get(b.id) ?? 0)));
    return products
      .filter((p) => !p.deleted && p.active !== 0)
      .map((p) => ({ p, qty: stock.get(p.id) ?? 0 }))
      .sort((a, b) => ORDER.indexOf(a.p.category) - ORDER.indexOf(b.p.category) || a.p.name.localeCompare(b.p.name));
  }, []);
  if (!data) return null;
  const rows = data.filter((r) => withZero || r.qty > 0);
  return (
    <>
      <PageTitle action={<Button onClick={() => window.print()}>{t("print")}</Button>}>{t("board")}</PageTitle>
      <Card className="no-print mb-4">
        <p className="text-sm text-slate-600">{t("boardLead")}</p>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5" checked={withZero} onChange={(e) => setWithZero(e.target.checked)} />
          {t("boardWithZero")}
        </label>
      </Card>
      <div className="rounded-2xl border border-slate-200 bg-white p-4 print:border-0 print:p-0">
        <div className="mb-3 text-center">
          <div className="text-xl font-bold">{shop.name}</div>
          <div className="text-sm">{t("boardTitle")} · {fmtDate(today())}</div>
        </div>
        {data.length === 0 && (
          <div className="no-print py-6 text-center text-sm text-slate-600">
            <p>{t("boardNoProducts")}</p>
            <Link href="/catalog/" className="mt-3 inline-block rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white">{t("readyList")}</Link>
          </div>
        )}
        {data.length > 0 && rows.length === 0 && (
          <div className="no-print py-6 text-center text-sm text-slate-600">
            <p>{t("boardNoStock")}</p>
            <Link href="/purchase/" className="mt-3 inline-block rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white">{t("stockIn")}</Link>
          </div>
        )}
        {ORDER.map((c) => {
          const list = rows.filter((r) => r.p.category === c);
          if (!list.length) return null;
          return (
            <div key={c} className="mb-4 break-inside-avoid">
              <div className="mb-1 font-bold">{t(c)}</div>
              <table className="tbl w-full text-sm">
                <thead>
                  <tr>
                    <th className="text-left">{t("product")}</th>
                    <th className="text-left">{t("company")}</th>
                    <th className="text-right">{t("stock")}</th>
                    <th className="text-right">{t("mrp")}</th>
                    <th className="text-right">{t("ourRate")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map(({ p, qty }) => (
                    <tr key={p.id}>
                      <td>{p.name}{p.packSize ? ` ${p.packSize}` : ""}</td>
                      <td>{p.company}</td>
                      <td className="text-right">{qty} {p.unit}</td>
                      <td className="text-right">{p.mrp ? money(p.mrp) : "—"}</td>
                      <td className="text-right font-semibold">{money(p.saleRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </>
  );
}
