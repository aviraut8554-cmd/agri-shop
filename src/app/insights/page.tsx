"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { ExportBar } from "@/components/Export";
import { BarChart, ORDINAL_BLUE, PartsBar, SERIES, ShareBar, shortMoney } from "@/components/charts";
import { Card, Empty, Input, PageTitle, Table } from "@/components/ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { today } from "@/lib/db";
import { computeInsights, fyStart, type Insights, type Range, type Row } from "@/lib/insights";

type Period = "today" | "yesterday" | "7" | "30" | "90" | "fy" | "custom";
const PERIODS: [Period, string][] = [
  ["today", "pToday"],
  ["yesterday", "pYesterday"],
  ["7", "p7"],
  ["30", "p30"],
  ["90", "p90"],
  ["fy", "pFy"],
  ["custom", "pCustom"],
];

function rangeFor(p: Period, from: string, to: string): Range {
  const td = today();
  switch (p) {
    case "today": return { from: td, to: td };
    case "yesterday": return { from: addDays(td, -1), to: addDays(td, -1) };
    case "7": return { from: addDays(td, -6), to: td };
    case "90": return { from: addDays(td, -89), to: td };
    case "fy": return { from: fyStart(td), to: td };
    case "custom": return { from: from || addDays(td, -29), to: to || td };
    default: return { from: addDays(td, -29), to: td };
  }
}

export default function Page() {
  return (
    <Suspended>
      <InsightsPage />
    </Suspended>
  );
}

function InsightsPage() {
  const { t, can } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const period = (params.get("p") ?? "30") as Period;
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");
  const range = useMemo(() => rangeFor(period, from, to), [period, from, to]);
  const data = useLiveQuery(() => computeInsights(range), [range.from, range.to]);
  const setPeriod = (p: Period) => router.replace(`/insights/?p=${p}`);

  if (!can("seeCost")) {
    return (
      <>
        <PageTitle>{t("insights")}</PageTitle>
        <Empty>{t("ownerOnly")}</Empty>
      </>
    );
  }

  return (
    <>
      <PageTitle
        action={
          data && (
            <ExportBar
              targetId="insights-area"
              fileName={`insights-${range.from}-${range.to}`}
              sheets={() => ({
                KPIs: Object.entries(data.kpis).map(([k, v]) => ({ Measure: k, Value: v, Previous: data.prev[k as keyof typeof data.prev] })),
                Trend: data.trend.map((x) => ({ Period: x.label, Sales: x.sales, Profit: x.profit, CreditGiven: x.credit, Recovered: x.recovered })),
                Products: data.products.map((r) => ({ Product: r.label, Qty: r.qty, Sales: r.sales, Profit: r.profit })),
                Companies: data.companies.map((r) => ({ Company: r.label, Sales: r.sales, Profit: r.profit })),
                Farmers: data.farmers.map((r) => ({ Farmer: r.label, Bills: r.bills, Sales: r.sales, Profit: r.profit })),
                Villages: data.villages.map((r) => ({ Village: r.label, Bills: r.bills, Sales: r.sales, Profit: r.profit })),
                Staff: data.staff.map((r) => ({ Staff: r.label, Bills: r.bills, Sales: r.sales, Profit: r.profit })),
                Suppliers: data.suppliers.map((r) => ({ Supplier: r.label, Bills: r.bills, Purchases: r.sales })),
              })}
            />
          )
        }
      >
        {t("insights")}
      </PageTitle>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {PERIODS.map(([p, label]) => (
          <button
            key={p}
            onClick={() => setPeriod(p)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${period === p ? "bg-emerald-700 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200"}`}
          >
            {t(label)}
          </button>
        ))}
        {period === "custom" && (
          <div className="flex gap-2">
            <Input type="date" value={from || range.from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input type="date" value={to || range.to} onChange={(e) => setTo(e.target.value)} className="w-40" />
          </div>
        )}
      </div>
      {!data ? (
        <p className="text-slate-500">…</p>
      ) : (
        <div id="insights-area" className="bg-slate-50">
          <Body data={data} />
        </div>
      )}
    </>
  );
}

function pct(cur: number, prev: number) {
  if (!prev) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 100);
}

function Tile({ label, value, sub, change, goodWhenUp = true, hidePhone }: { label: string; value: string; sub?: string; change?: number | null; goodWhenUp?: boolean; hidePhone?: boolean }) {
  const { t } = useApp();
  const good = change == null ? null : change === 0 ? null : (change > 0) === goodWhenUp;
  return (
    <div className={`${hidePhone ? "ph-hide " : ""}rounded-xl border border-slate-200 bg-white p-4`}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-bold text-slate-900">{value}</div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
        {change != null && (
          <span className={good === null ? "text-slate-500" : good ? "text-emerald-700" : "text-red-700"}>
            {change > 0 ? "▲" : change < 0 ? "▼" : "•"} {Math.abs(change)}% <span className="text-slate-500">{t("vsPrev")}</span>
          </span>
        )}
        {sub && <span className="text-slate-500">{sub}</span>}
      </div>
    </div>
  );
}

function highlights(d: Insights, t: (k: string) => string): string[] {
  const out: string[] = [];
  const k = d.kpis;
  const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, x) => String(p[x] ?? ""));
  const salesCh = pct(k.sales, d.prev.sales);
  if (salesCh != null && Math.abs(salesCh) >= 10) out.push(fill(t(salesCh > 0 ? "hlSalesUp" : "hlSalesDown"), { n: Math.abs(salesCh) }));
  const creditShare = k.sales > 0 ? Math.round((k.credit / (k.sales + k.returns)) * 100) : 0;
  if (creditShare >= 40) out.push(fill(t("hlCreditHigh"), { n: creditShare }));
  if (k.credit > 0 && k.recovered < k.credit) out.push(fill(t("hlRecoveryLow"), { given: money(k.credit), got: money(k.recovered) }));
  if (d.prev.marginPct > 0 && k.marginPct < d.prev.marginPct - 2) out.push(fill(t("hlMarginDown"), { now: k.marginPct, before: d.prev.marginPct }));
  if (d.products[0]) out.push(fill(t("hlTopProduct"), { name: d.products[0].label, amt: money(d.products[0].sales) }));
  const best = [...d.products].sort((a, b) => b.profit - a.profit)[0];
  if (best && best.key !== d.products[0]?.key) out.push(fill(t("hlTopProfit"), { name: best.label, amt: money(best.profit) }));
  if (d.stock.deadValue > 0) out.push(fill(t("hlDeadStock"), { amt: money(d.stock.deadValue), n: d.stock.deadCount }));
  if (d.stock.expiringValue + d.stock.expiredValue > 0) out.push(fill(t("hlExpiryRisk"), { amt: money(d.stock.expiringValue + d.stock.expiredValue) }));
  if (d.dues.total > 0 && d.dues.overdue / d.dues.total >= 0.3) out.push(fill(t("hlOverdueHigh"), { n: Math.round((d.dues.overdue / d.dues.total) * 100) }));
  return out.slice(0, 6);
}

function Body({ data: d }: { data: Insights }) {
  const { t } = useApp();
  const k = d.kpis;
  const p = d.prev;
  const [prodSort, setProdSort] = useState<"sales" | "profit">("sales");
  const products = useMemo(() => [...d.products].sort((a, b) => b[prodSort] - a[prodSort]).slice(0, 10), [d.products, prodSort]);
  const hl = highlights(d, t);
  const recoveryRate = k.credit > 0 ? Math.round((k.recovered / k.credit) * 100) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-xs text-slate-500">
        {fmtDate(d.range.from)} – {fmtDate(d.range.to)} · {t("comparedWith")} {fmtDate(d.prevRange.from)} – {fmtDate(d.prevRange.to)}
      </p>

      {hl.length > 0 && (
        <Card title={t("highlights")}>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {hl.map((h) => <li key={h}>{h}</li>)}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t("netSales")} value={money(k.sales)} change={pct(k.sales, p.sales)} sub={k.returns ? `${t("returns")} ${money(k.returns)}` : undefined} />
        <Tile label={t("grossProfit")} value={money(k.grossProfit)} change={pct(k.grossProfit, p.grossProfit)} sub={`${t("margin")} ${k.marginPct}%`} />
        <Tile label={t("netProfit")} value={money(k.netProfit)} change={pct(k.netProfit, p.netProfit)} sub={`${t("expenses")} ${money(k.expenses)}`} />
        <Tile label={t("bills")} value={String(k.bills)} change={pct(k.bills, p.bills)} sub={`${t("avgBill")} ${money(k.avgBill)}`} />
        <Tile label={t("collection")} value={money(k.collection)} change={pct(k.collection, p.collection)} sub={`${t("atCounter")} ${money(k.cashUpi)}`} />
        <Tile label={t("creditGiven")} value={money(k.credit)} change={pct(k.credit, p.credit)} goodWhenUp={false} />
        <Tile hidePhone label={t("creditRecovered")} value={money(k.recovered)} change={pct(k.recovered, p.recovered)} sub={recoveryRate != null ? `${recoveryRate}% ${t("ofCreditGiven")}` : undefined} />
        <Tile hidePhone label={t("purchases")} value={money(k.purchases)} change={pct(k.purchases, p.purchases)} goodWhenUp={false} />
        <Tile hidePhone label={t("discountGiven")} value={money(k.discount)} change={pct(k.discount, p.discount)} goodWhenUp={false} />
        <Tile hidePhone label={t("activeFarmers")} value={String(k.activeFarmers)} change={pct(k.activeFarmers, p.activeFarmers)} sub={`${t("newFarmers")} ${k.newFarmers}`} />
        <Tile hidePhone label={t("itemsPerBill")} value={String(k.itemsPerBill)} change={pct(k.itemsPerBill, p.itemsPerBill)} />
        <Tile hidePhone label={t("expenses")} value={money(k.expenses)} change={pct(k.expenses, p.expenses)} goodWhenUp={false} />
      </div>

      <div className="ph-hide flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title={`${t("netSales")} — ${t(d.trendUnit === "hour" ? "byHour" : d.trendUnit === "day" ? "byDay" : "byWeek")}`}>
          <BarChart data={d.trend.map((x) => ({ label: x.label, values: [x.sales] }))} series={[{ name: t("netSales"), color: SERIES[0] }]} format={shortMoney} />
        </Card>
        <Card title={t("creditVsRecovered")}>
          <BarChart
            data={d.trend.map((x) => ({ label: x.label, values: [x.credit, x.recovered] }))}
            series={[{ name: t("creditGiven"), color: SERIES[1] }, { name: t("creditRecovered"), color: SERIES[0] }]}
            format={shortMoney}
          />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title={t("paymentMix")}>
          <PartsBar
            parts={[
              { name: t("cash"), value: d.mix.cash, color: SERIES[0] },
              { name: t("upi"), value: d.mix.upi, color: SERIES[2] },
              { name: t("creditShort"), value: d.mix.credit, color: SERIES[1] },
            ]}
            format={money}
          />
        </Card>
        <Card title={t("categoryMix")}>
          <RowTable rows={d.categories} labelOf={(r) => t(r.label)} />
        </Card>
      </div>

      <Card
        title={t("topProducts10")}
        action={
          <div className="flex gap-1">
            {(["sales", "profit"] as const).map((s) => (
              <button key={s} onClick={() => setProdSort(s)} className={`rounded-full px-3 py-1 text-xs font-medium ${prodSort === s ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
                {t(s === "sales" ? "bySales" : "byProfit")}
              </button>
            ))}
          </div>
        }
      >
        <RowTable rows={products} showQty sortKey={prodSort} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title={t("byCompany")}>
          <RowTable rows={d.companies.slice(0, 10)} />
        </Card>
        <Card title={t("topFarmers")}>
          <RowTable rows={d.farmers.slice(0, 10)} link={(r) => `/party/?id=${r.key}`} showBills />
        </Card>
        <Card title={t("byVillage")}>
          <RowTable rows={d.villages.slice(0, 10)} showBills />
        </Card>
        <Card title={t("byStaff")}>
          <RowTable rows={d.staff} showBills />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title={t("duesHealth")} action={<Link href="/dues/" className="text-sm text-emerald-800 underline">{t("view")}</Link>}>
          <div className="mb-3 grid grid-cols-3 gap-2 text-sm">
            <div>{t("farmerDues")}<div className="text-lg font-bold">{money(d.dues.total)}</div></div>
            <div>{t("overdue")}<div className="text-lg font-bold text-red-700">{money(d.dues.overdue)}</div></div>
            <div>{t("farmers")}<div className="text-lg font-bold">{d.dues.farmers}</div></div>
          </div>
          <div className="mb-1 text-xs text-slate-500">{t("ageing")} ({t("days")})</div>
          <PartsBar
            parts={["0–30", "31–90", "91–180", "180+"].map((name, i) => ({ name, value: d.dues.buckets[i], color: ORDINAL_BLUE[i] }))}
            format={money}
          />
        </Card>
        <Card title={t("stockHealth")} action={<Link href="/products/" className="text-sm text-emerald-800 underline">{t("view")}</Link>}>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>{t("stockValue")}<div className="text-lg font-bold">{money(d.stock.value)}</div></div>
            <div>{t("stockCover")}<div className="text-lg font-bold">{d.stock.coverDays != null ? `${d.stock.coverDays} ${t("days")}` : "—"}</div></div>
            <div>{t("deadStock")}<div className="text-lg font-bold text-amber-700">{money(d.stock.deadValue)}</div><div className="text-xs text-slate-500">{d.stock.deadCount} {t("products")}</div></div>
            <div>{t("expiryRisk")}<div className="text-lg font-bold text-red-700">{money(d.stock.expiringValue + d.stock.expiredValue)}</div><div className="text-xs text-slate-500">{t("expired")} {money(d.stock.expiredValue)}</div></div>
          </div>
        </Card>
      </div>

      <Card title={t("purchasesBySupplier")}>
        {d.suppliers.length === 0 ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>{t("suppliers")}</th><th className="text-right">{t("bills")}</th><th className="text-right">{t("amount")}</th><th className="w-1/3"></th></tr></thead>
            <tbody>
              {d.suppliers.map((r) => (
                <tr key={r.key}>
                  <td><Link className="text-emerald-800 underline" href={`/party/?id=${r.key}`}>{r.label}</Link></td>
                  <td className="text-right">{r.bills}</td>
                  <td className="text-right">{money(r.sales)}</td>
                  <td><ShareBar value={r.sales} max={d.suppliers[0].sales} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      </div>
      <p className="ph-only text-xs text-slate-500">{t("insightsPhoneNote")}</p>
      <p className="text-xs text-slate-500">{t("insightsNote")}</p>
    </div>
  );
}

function RowTable({ rows, labelOf, link, showQty, showBills, sortKey = "sales" }: { rows: Row[]; labelOf?: (r: Row) => string; link?: (r: Row) => string; showQty?: boolean; showBills?: boolean; sortKey?: "sales" | "profit" }) {
  const { t } = useApp();
  if (!rows.length) return <Empty>{t("noData")}</Empty>;
  const total = rows.reduce((s, r) => s + r.sales, 0);
  const max = Math.max(...rows.map((r) => r[sortKey]));
  return (
    <Table>
      <thead>
        <tr>
          <th></th>
          {showQty && <th className="text-right">{t("qty")}</th>}
          {showBills && <th className="text-right">{t("bills")}</th>}
          <th className="text-right">{t("amount")}</th>
          <th className="text-right">{t("profit")}</th>
          <th className="text-right">{t("margin")}</th>
          <th className="w-1/5"></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const label = labelOf ? labelOf(r) : r.label;
          return (
            <tr key={r.key}>
              <td>{link ? <Link className="text-emerald-800 underline" href={link(r)}>{label}</Link> : label}</td>
              {showQty && <td className="text-right">{r.qty}</td>}
              {showBills && <td className="text-right">{r.bills}</td>}
              <td className="text-right">
                {money(r.sales)}
                <div className="text-[11px] text-slate-500">{total > 0 ? Math.round((r.sales / total) * 100) : 0}%</div>
              </td>
              <td className={`text-right ${r.profit < 0 ? "text-red-700" : ""}`}>{money(r.profit)}</td>
              <td className="text-right">{r.taxable ? `${Math.round((r.profit / r.taxable) * 100)}%` : "—"}</td>
              <td><ShareBar value={Math.max(0, r[sortKey])} max={max} /></td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
