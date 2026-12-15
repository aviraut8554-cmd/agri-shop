"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { ExportBar } from "@/components/Export";
import { Input } from "@/components/ui";
import { addDays, fmtDate, money, r2 } from "@/lib/calc";
import { today } from "@/lib/db";
import { computeInsights, fyStart, type Range } from "@/lib/insights";
import { dashboardExtra } from "@/lib/dashboard";

type Period = "today" | "7" | "30" | "month" | "fy" | "custom";
const PERIODS: [Period, string][] = [
  ["today", "pToday"],
  ["7", "p7"],
  ["30", "p30"],
  ["month", "pMonth"],
  ["fy", "pFy"],
  ["custom", "pCustom"],
];

function rangeFor(p: Period, from: string, to: string): Range {
  const td = today();
  switch (p) {
    case "today": return { from: td, to: td };
    case "7": return { from: addDays(td, -6), to: td };
    case "month": return { from: td.slice(0, 8) + "01", to: td };
    case "fy": return { from: fyStart(td), to: td };
    case "custom": return { from: from || addDays(td, -29), to: to || td };
    default: return { from: addDays(td, -29), to: td };
  }
}

/** Short Indian money: ₹18.4 L, ₹1.2 Cr, ₹46,500. */
function short(n: number) {
  const a = Math.abs(n);
  const s = n < 0 ? "−" : "";
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2).replace(/\.?0+$/, "")} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1).replace(/\.0$/, "")} L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
}

export default function Page() {
  return (
    <Suspended>
      <DashboardPage />
    </Suspended>
  );
}

function DashboardPage() {
  const { t } = useApp();
  // Made for the PC; on a phone the page only says so (and does not load the data).
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  if (wide === null) return null;
  if (!wide) {
    return (
      <div className="mx-auto max-w-md rounded-[14px] border border-slate-200 bg-white p-6 text-center">
        <h1 className="text-lg font-bold">{t("dashPage")}</h1>
        <p className="mt-2 text-slate-600">{t("dashPcOnly")}</p>
        <Link href="/" className="mt-4 inline-block font-semibold text-emerald-800 underline">{t("sec_today")}</Link>
      </div>
    );
  }
  return <Dashboard />;
}

function Dashboard() {
  const { t, can } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const period = (params.get("p") ?? "30") as Period;
  const [from, setFrom] = useState(params.get("from") ?? "");
  const [to, setTo] = useState(params.get("to") ?? "");
  const range = useMemo(() => rangeFor(period, from, to), [period, from, to]);
  const data = useLiveQuery(async () => ({ ins: await computeInsights(range), x: await dashboardExtra(range) }), [range.from, range.to]);
  const [allDays, setAllDays] = useState(false);
  const setPeriod = (p: Period) => router.replace(`/dashboard/?p=${p}`);
  const seeCost = can("seeCost");

  const head = (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">{t("dashPage")}</h1>
        <p className="text-sm text-slate-500">
          {fmtDate(range.from)}{range.to !== range.from && ` – ${fmtDate(range.to)}`} · {t("dashVsPrev")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PERIODS.map(([p, k]) => (
          <button key={p} type="button" onClick={() => setPeriod(p)} className={`min-h-9 rounded-lg border px-3 text-sm ${period === p ? "border-emerald-700 bg-emerald-50 font-semibold text-emerald-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
            {t(k)}
          </button>
        ))}
        {period === "custom" && (
          <>
            <Input type="date" value={from || range.from} onChange={(e) => setFrom(e.target.value)} className="w-40" aria-label={t("from")} />
            <Input type="date" value={to || range.to} onChange={(e) => setTo(e.target.value)} className="w-40" aria-label={t("to")} />
          </>
        )}
        {data && (
          <ExportBar
            targetId="dash-area"
            fileName={`dashboard-${range.from}-${range.to}`}
            sheets={() => ({
              Summary: [
                { Item: "Sales", Amount: data.ins.kpis.sales },
                { Item: "Money received", Amount: data.ins.kpis.collection },
                { Item: "Udhaar to collect", Amount: data.ins.dues.total },
                ...(seeCost ? [{ Item: "Gross profit", Amount: data.ins.kpis.grossProfit }, { Item: "Expenses", Amount: data.ins.kpis.expenses }, { Item: "Net profit", Amount: data.ins.kpis.netProfit }] : []),
                { Item: "Cash sent to bank", Amount: data.x.toBank },
                { Item: "Taken home by owner", Amount: data.x.toHome },
              ],
              Days: data.x.days.map((d) => ({ Day: d.date, Sales: d.sales, Cash: d.cash, UPI: d.upi, "Udhaar given": d.credit, "Udhaar paid": d.recovered, Expenses: d.expenses, "To bank": d.toBank, "Owner took": d.toHome, Drawer: d.drawer ?? "", Closed: d.closed ? "yes" : "no" })),
            })}
          />
        )}
      </div>
    </div>
  );
  if (!data) {
    return (
      <>
        {head}
        <div className="py-16 text-center text-slate-500" role="status">{t("loadingData")}</div>
      </>
    );
  }
  const { ins, x } = data;
  const k = ins.kpis;
  const days = allDays ? x.days : x.days.slice(0, 14);
  const att = x.attention;
  const attention = [
    att.late90.farmers > 0 && { text: t("dashLate90").replace("{n}", String(att.late90.farmers)).replace("{amt}", short(att.late90.amount)), href: "/recovery/", act: t("view"), red: true },
    att.suppliersWeek.suppliers > 0 && { text: t("dashSupWeek").replace("{n}", String(att.suppliersWeek.suppliers)).replace("{amt}", short(att.suppliersWeek.amount)), href: "/dues/?tab=supplier", act: t("view") },
    att.low > 0 && { text: t("dashLow").replace("{n}", String(att.low)), href: "/products/?filter=low", act: t("view") },
    att.expiring30.batches > 0 && { text: t("dashExp30").replace("{n}", String(att.expiring30.batches)).replace("{amt}", short(att.expiring30.value)), href: "/products/?filter=near", act: t("view") },
  ].filter(Boolean) as { text: string; href: string; act: string; red?: boolean }[];
  const mixTotal = ins.mix.cash + ins.mix.upi + ins.mix.credit;

  return (
    <div id="dash-area" className="bg-slate-50">
      {head}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Kpi label={t("dashSales")} value={short(k.sales)} delta={delta(k.sales, ins.prev.sales, t)} href={`/reports/?from=${range.from}&to=${range.to}`} sub={t("dashBills").replace("{n}", k.bills.toLocaleString("en-IN"))} />
        <Kpi label={t("dashReceived")} value={short(k.collection)} delta={delta(k.collection, ins.prev.collection, t)} href={`/cashbook/?date=${range.to}`} sub={t("dashReceivedSub").replace("{cash}", short(k.cashUpi)).replace("{rec}", short(k.recovered))} />
        <Kpi label={t("dashUdhaar")} value={short(ins.dues.total)} href="/dues/" sub={t("dashFromFarmers").replace("{n}", String(ins.dues.farmers))} tone={ins.dues.overdue > 0 ? "red" : undefined} deltaText={ins.dues.overdue > 0 ? t("dashOverdue").replace("{amt}", short(ins.dues.overdue)) : ""} />
        {seeCost ? (
          <Kpi label={t("dashProfit")} value={short(k.grossProfit)} delta={delta(k.grossProfit, ins.prev.grossProfit, t)} href={`/reports/?from=${range.from}&to=${range.to}`} sub={`${t("dashMargin").replace("{p}", String(k.marginPct))} · ${t("dashAfterExp").replace("{amt}", short(k.netProfit))}`} />
        ) : (
          <Kpi label={t("dashBillsLabel")} value={k.bills.toLocaleString("en-IN")} href="/sales/" sub={t("dashAvgBill").replace("{amt}", short(k.avgBill))} />
        )}
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <section className="rounded-[14px] border border-slate-200 bg-white p-4 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">{t("dashChart")}</h2>
            <div className="flex gap-4 text-xs text-slate-600">
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500 align-middle" />{t("dashSales")}</span>
              <span><span className="mr-1 inline-block h-[3px] w-4 bg-indigo-600 align-middle" />{t("dashReceived")}</span>
            </div>
          </div>
          <DayChart days={[...x.days].reverse()} t={t} />
          <p className="mt-1 text-xs text-slate-500">{t("dashChartHint")}</p>
        </section>
        <section className="rounded-[14px] border border-slate-200 bg-white p-4">
          <h2 className="mb-2 text-base font-bold">{t("dashPaid")}</h2>
          {([["cash", ins.mix.cash, "bg-emerald-500"], ["upi", ins.mix.upi, "bg-indigo-600"], ["credit", ins.mix.credit, "bg-amber-500"]] as const).map(([key, v, c]) => {
            const pct = mixTotal ? Math.round((v / mixTotal) * 100) : 0;
            return (
              <div key={key} className="my-3">
                <div className="flex justify-between text-sm"><span>{t(key === "credit" ? "dashUdhaarWord" : key)}</span><span><b>{short(v)}</b> <span className="text-slate-500">· {pct}%</span></span></div>
                <div className="mt-1.5 h-2 rounded bg-slate-100"><div className={`h-2 rounded ${c}`} style={{ width: `${pct}%` }} /></div>
              </div>
            );
          })}
          <div className="mt-4 space-y-1.5 border-t border-slate-200 pt-3 text-sm">
            <Link href={`/cashbook/?date=${today()}`} className="flex justify-between hover:underline"><span className="text-slate-600">{t("dashDrawerNow")}</span><b>{money(x.drawerNow)}</b></Link>
            <div className="flex justify-between"><span className="text-slate-600">{t("dashToBank")}</span><b>{short(x.toBank)}</b></div>
            <div className="flex justify-between"><span className="text-slate-600">{t("dashToHome")}</span><b>{short(x.toHome)}</b></div>
          </div>
        </section>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <section className="rounded-[14px] border border-slate-200 bg-white p-4">
          <h2 className="mb-1 text-base font-bold">{t("dashAttention")}</h2>
          {attention.length === 0 ? (
            <p className="py-3 text-sm text-slate-500">{t("dashNothing")}</p>
          ) : (
            attention.map((a) => (
              <Link key={a.href} href={a.href} className="flex items-center justify-between gap-3 border-t border-slate-100 py-2.5 text-sm first:border-0 hover:bg-slate-50">
                <span className={a.red ? "text-red-700" : ""}>{a.text}</span>
                <span className="whitespace-nowrap font-semibold text-emerald-800">{a.act} ›</span>
              </Link>
            ))
          )}
        </section>
        <TopList title={t("dashTopProducts")} rows={ins.products.slice(0, 5).map((r) => [r.label, short(r.sales)])} />
        <TopList title={t("dashTopVillages")} rows={ins.villages.slice(0, 5).map((r) => [!r.label || r.label === "—" ? t("walkIn") : r.label, short(r.sales)])} />
      </div>

      <section className="mt-3 rounded-[14px] border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold">{t("dashDays")}</h2>
          <span className="text-xs text-slate-500">{t("dashDaysHint")}</span>
        </div>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm" id="dash-days">
            <thead>
              <tr className="border-b border-slate-200 text-right text-slate-500">
                <th className="py-2 text-left font-medium">{t("dashDay")}</th>
                <th className="font-medium">{t("dashSales")}</th>
                <th className="font-medium">{t("cash")}</th>
                <th className="font-medium">{t("upi")}</th>
                <th className="font-medium">{t("dashUdhaarGiven")}</th>
                <th className="font-medium">{t("dashUdhaarPaid")}</th>
                <th className="font-medium">{t("expenses")}</th>
                <th className="font-medium">{t("dashToBankCol")}</th>
                <th className="font-medium">{t("dashDrawer")}</th>
                <th className="font-medium">{t("dashDayClose")}</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date} className="border-b border-slate-100 text-right">
                  <td className="py-2 text-left"><Link className="font-semibold text-emerald-800 underline" href={`/cashbook/?date=${d.date}`}>{fmtDate(d.date)}</Link></td>
                  <td>{money(d.sales)}</td>
                  <td>{money(d.cash)}</td>
                  <td>{money(d.upi)}</td>
                  <td className={d.credit > 0 ? "text-amber-700" : ""}>{money(d.credit)}</td>
                  <td className={d.recovered > 0 ? "text-emerald-700" : ""}>{money(d.recovered)}</td>
                  <td>{money(d.expenses)}</td>
                  <td>{money(r2(d.toBank + d.toHome))}</td>
                  <td className="font-semibold">{d.drawer === null ? "—" : money(d.drawer)}</td>
                  <td className={d.closed ? "text-emerald-700" : "text-amber-700"}>{d.closed ? `✓ ${t("dashClosed")}` : d.date === today() ? t("dashOpenToday") : t("dashNotClosed")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {x.days.length > 14 && (
          <button type="button" className="mt-3 text-sm font-semibold text-emerald-800 underline" onClick={() => setAllDays(!allDays)}>
            {allDays ? t("dashFewerDays") : t("dashShowAll").replace("{n}", String(x.days.length))}
          </button>
        )}
      </section>
      {seeCost && (
        <p className="mt-3 text-right text-sm">
          <Link href={`/insights/?p=${period === "month" || period === "today" ? "30" : period}`} className="font-semibold text-emerald-800 underline">{t("dashMore")} ›</Link>
        </p>
      )}
    </div>
  );
}

function delta(now: number, before: number, t: (k: string) => string): { text: string; up: boolean } | undefined {
  if (!before) return undefined;
  const p = Math.round(((now - before) / Math.abs(before)) * 100);
  return { text: (p >= 0 ? t("dashUp") : t("dashDown")).replace("{p}", String(Math.abs(p))), up: p >= 0 };
}

function Kpi({ label, value, sub, href, delta: d, tone, deltaText }: { label: string; value: string; sub: string; href: string; delta?: { text: string; up: boolean }; tone?: "red"; deltaText?: string }) {
  return (
    <Link href={href} className="block rounded-[14px] border border-slate-200 bg-white p-4 hover:border-emerald-600">
      <div className="text-sm text-slate-600">{label}</div>
      <div className="mt-1 text-[28px] font-bold leading-tight tracking-tight">{value}</div>
      {d && <div className={`text-sm font-medium ${d.up ? "text-emerald-700" : "text-red-700"}`}>{d.text}</div>}
      {deltaText && <div className={`text-sm font-medium ${tone === "red" ? "text-red-700" : "text-slate-600"}`}>{deltaText}</div>}
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </Link>
  );
}

function TopList({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <section className="rounded-[14px] border border-slate-200 bg-white p-4">
      <h2 className="mb-1 text-base font-bold">{title}</h2>
      {rows.map(([a, b], i) => (
        <div key={i} className="flex justify-between gap-3 border-t border-slate-100 py-2 text-sm first:border-0">
          <span className="truncate">{a}</span>
          <b className="whitespace-nowrap">{b}</b>
        </div>
      ))}
    </section>
  );
}

/** Daily sales bars with a line for money received; each bar opens that day's bills. */
function DayChart({ days, t }: { days: { date: string; sales: number; cash: number; upi: number; recovered: number }[]; t: (k: string) => string }) {
  const W = 760, H = 200;
  const recv = days.map((d) => d.cash + d.upi + d.recovered);
  const max = Math.max(1, ...days.map((d) => d.sales), ...recv);
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const bw = W / Math.max(days.length, 1);
  const y = (v: number) => H - (v / top) * H;
  const every = Math.max(1, Math.ceil(days.length / 8));
  const line = days.map((d, i) => `${(i * bw + bw / 2).toFixed(1)},${y(recv[i]).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 -14 ${W + 52} ${H + 38}`} className="mt-3 block h-auto w-full" role="img" aria-label={t("dashChart")}>
      {[0.5, 1].map((f) => (
        <g key={f}>
          <line x1={0} x2={W} y1={y(top * f)} y2={y(top * f)} stroke="#EEEDE9" />
          <text x={W + 6} y={y(top * f) + 4} fontSize="11" fill="#6B6B6B">{short(top * f)}</text>
        </g>
      ))}
      {days.map((d, i) => (
        <a key={d.date} href={`/sales/?date=${d.date}`} aria-label={`${fmtDate(d.date)}: ${money(d.sales)}`}>
          <title>{`${fmtDate(d.date)} · ${money(d.sales)} · ${t("dashReceived")} ${money(recv[i])}`}</title>
          <rect x={i * bw + Math.min(3, bw * 0.15)} y={y(d.sales)} width={Math.max(1, bw - Math.min(6, bw * 0.3))} height={H - y(d.sales)} rx={Math.min(3, bw / 4)} className="fill-emerald-500 hover:fill-emerald-700" />
        </a>
      ))}
      {days.length > 1 && <polyline points={line} fill="none" stroke="#4F46E5" strokeWidth="2.5" strokeLinejoin="round" />}
      {days.map((d, i) => (i % every === every - 1 || days.length === 1 ? (
        <text key={d.date} x={i * bw + bw / 2} y={H + 16} fontSize="11" fill="#6B6B6B" textAnchor="middle">{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</text>
      ) : null))}
    </svg>
  );
}
