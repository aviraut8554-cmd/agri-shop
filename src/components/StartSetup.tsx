"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useApp } from "./AppProvider";
import { cx } from "./ui";

/** Number of products the shop has (not deleted). undefined while loading. */
function useProductCount() {
  return useLiveQuery(async () => (await db.products.toArray()).filter((p) => !p.deleted).length, []);
}

/**
 * Shown where a new shop would otherwise see an empty search or list:
 * says why it is empty and gives the way to add products.
 */
export function NoProducts({ className }: { className?: string }) {
  const { t, can } = useApp();
  const n = useProductCount();
  if (n === undefined || n > 0) return null;
  return (
    <div id="no-products" className={cx("no-print rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900", className)}>
      <p className="font-semibold">{t("noProductsYet")}</p>
      <p className="mt-0.5">{can("prices") ? t("noProductsHow") : t("noProductsAskOwner")}</p>
      {can("prices") && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href="/catalog/" className="rounded-lg bg-emerald-700 px-3 py-2 font-semibold text-white">{t("readyList")}</Link>
          <Link href="/products/" className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold">{t("gsOwnProduct")}</Link>
        </div>
      )}
    </div>
  );
}

/**
 * Today page for a shop that has not made its first bill: the few steps to get going,
 * each ticked from the shop's own data (not from clicks), so it never claims a step is done when it is not.
 */
export function GetStarted() {
  const { t, shop, member, can } = useApp();
  const s = useLiveQuery(async () => {
    const [products, batches, parties, sales] = await Promise.all([db.products.toArray(), db.batches.toArray(), db.parties.toArray(), db.sales.count()]);
    return {
      products: products.some((p) => !p.deleted),
      stock: batches.some((b) => !b.deleted),
      farmers: parties.some((p) => !p.deleted && p.type === "farmer"),
      sales,
    };
  }, []);
  if (!s || s.sales > 0 || member.role === "staff") return null;
  const steps = [
    { done: !!(shop.phone && shop.address), label: t("gsShop"), href: "/settings/", show: member.role === "owner" },
    { done: s.products, label: t("gsProducts"), href: "/catalog/", show: can("prices") },
    { done: s.stock, label: t("gsStock"), href: "/purchase/", show: can("purchase") },
    { done: s.farmers, label: t("gsFarmers"), href: "/farmers/", show: true },
    { done: false, label: t("gsFirstBill"), href: "/billing/", show: true },
  ].filter((x) => x.show);
  const next = steps.findIndex((x) => !x.done);
  return (
    <div id="get-started" className="mt-3 rounded-2xl border border-emerald-200 bg-white p-4">
      <h2 className="text-base font-bold">{t("gsTitle")}</h2>
      <p className="text-sm text-slate-600">{t("gsLead")}</p>
      <ol className="mt-3 flex flex-col gap-2">
        {steps.map((x, i) => (
          <li key={x.href} className="flex items-center gap-3">
            <span className={cx("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold", x.done ? "bg-emerald-600 text-white" : i === next ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500")}>
              {x.done ? "✓" : i + 1}
            </span>
            <span className={cx("min-w-0 flex-1", x.done && "text-slate-400 line-through")}>{x.label}</span>
            {!x.done && (
              <Link href={x.href} className={cx("shrink-0 rounded-lg px-3 py-1.5 text-sm font-semibold", i === next ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white")}>
                {t("gsGo")}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
