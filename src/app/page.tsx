"use client";

import { Icon, type IconName } from "@/components/icons";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, cx } from "@/components/ui";
import { GetStarted } from "@/components/StartSetup";
import { KisanRequests, useKisanRequests } from "@/components/KisanRequests";
import { fmtDate, money } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { loadToday } from "@/lib/today";

const DOT = {
  red: "bg-orange-700",
  amber: "bg-amber-800",
  blue: "bg-slate-600",
};

export default function Dashboard() {
  const { t, can, has, member } = useApp();
  const owner = member.role === "owner";
  const staff = member.role === "staff";
  const canPurchase = can("purchase");
  const d = useLiveQuery(() => loadToday({ owner, staff, has, canPurchase }), [owner, staff, canPurchase, has]);
  // A shop with no bills yet sees the setup steps instead of "All good".
  const fresh = useLiveQuery(async () => (await db.sales.count()) === 0, []);
  // What farmers sent from the Kisan app sits at the top of the to-do list (needs internet).
  const kisan = useKisanRequests();
  const fromApp = kisan.list?.length ?? 0;
  const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => (k === "amt" ? money(Number(p[k])) : String(p[k] ?? "")));
  const actions: { href: string; icon: IconName; label: string; show: boolean }[] = [
    { href: "/billing/", icon: "plus", label: t("newBill"), show: true },
    { href: "/farmers/", icon: "rupee", label: t("takePayment"), show: true },
    { href: "/purchase/", icon: "down", label: t("stockIn"), show: canPurchase },
  ].filter((a) => a.show);
  return (
    <>
      {/* On phones the header already shows the shop and today's date. */}
      <div className="mb-3 flex items-end justify-between gap-2 max-sm:hidden">
        <div>
          <h1 className="text-xl font-bold">{t("tdTitle")}</h1>
          <div className="text-sm text-slate-500">{fmtDate(today())}</div>
        </div>
        {!staff && d && (
          <Link href="/close/" className="hidden sm:block">
            <Button variant="secondary">{d.closedToday && <Icon name="lock" size={16} />}{d.closedToday ? t("dayClosed") : t("closeDay")}</Button>
          </Link>
        )}
      </div>

      {d && (
        <>
          {/* Money of the day in one card: the numbers an owner checks first. */}
          <div className="rounded-[18px] bg-emerald-700 p-[18px] text-white sm:p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="text-sm opacity-85">{t("todaySales")} · {d.bills} {t("bills")}</div>
                <div className="text-[30px] font-bold leading-tight">{money(d.sales)}</div>
              </div>
              {!staff && (
                <Link href="/close/" className="text-right">
                  <div className="text-sm opacity-85">{t("tdCash")}</div>
                  <div className="text-lg font-bold">{money(d.cashInDrawer)}</div>
                </Link>
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-[12px] bg-white/[0.14] px-2.5 py-2">
                <div className="text-xs opacity-85">{t("tdReceived")}</div>
                <div className="text-base font-bold">{money(d.received)}</div>
              </div>
              <div className="rounded-[12px] bg-white/[0.14] px-2.5 py-2">
                <div className="text-xs opacity-85">{t("tdCreditGiven")}</div>
                <div className="text-base font-bold">{money(d.creditGiven)}</div>
              </div>
            </div>
          </div>

          {/* The three jobs of the counter, big enough for a thumb. */}
          <div className={cx("mt-3 grid gap-2", actions.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
            {actions.map((a) => (
              <Link key={a.href} href={a.href} className="flex min-h-[44px] flex-col items-center gap-1.5 rounded-[14px] border border-slate-200 bg-white px-2 py-3 text-center text-sm font-semibold text-slate-900 hover:border-emerald-500 sm:flex-row sm:justify-center sm:text-base">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><Icon name={a.icon} size={20} /></span>
                {a.label}
              </Link>
            ))}
          </div>

          <GetStarted />

          {!(fresh && !staff && d.tasks.length === 0 && !fromApp) && (
            <div className="mb-2 mt-5 flex items-center justify-between gap-2">
              <h2 className="text-base font-bold">{t("tdTasks")}</h2>
              {fromApp > 0 && <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">{t("kcFromApp").replace("{n}", String(fromApp))}</span>}
            </div>
          )}
          {fromApp > 0 && kisan.list && (
            <div id="kisan-today" className="mb-2.5">
              <KisanRequests list={kisan.list} reload={kisan.reload} />
            </div>
          )}
          {fresh && !staff && d.tasks.length === 0 ? null : d.tasks.length === 0 ? (
            fromApp > 0 ? null : (
            <Card><p className="flex items-center justify-center gap-2 py-4 text-slate-600"><Icon name="check" className="text-emerald-700" /> {t("tdAllGood")}</p></Card>
            )
          ) : (
            <div className="flex flex-col gap-2">
              {d.tasks.map((task) => (
                <div key={task.id} className="flex items-center gap-3 rounded-[14px] border border-slate-200 bg-white p-3 sm:p-4">
                  <span className={cx("h-2.5 w-2.5 shrink-0 rounded-full", DOT[task.level])} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900">{fill(t(task.title), task.params)}</div>
                    {task.detail && <div className="truncate text-sm text-slate-500">{task.detail}</div>}
                  </div>
                  <Link href={task.href} className="shrink-0">
                    <Button variant={task.level === "red" ? "primary" : "secondary"}>{t(task.action)}</Button>
                  </Link>
                </div>
              ))}
            </div>
          )}

          {!staff && (
            <Link href="/close/" className="mt-4 flex items-center justify-between rounded-[14px] border border-slate-200 bg-white p-4 sm:hidden">
              <span className="flex items-center gap-2 font-semibold"><Icon name="lock" size={18} className="text-emerald-700" />{d.closedToday ? t("dayClosed") : t("closeDay")}</span>
              <span className="text-sm text-slate-500">{d.closedToday ? t("tdClosedSee") : t("tdCloseHint")} ›</span>
            </Link>
          )}
          <p className="mt-3 text-xs text-slate-500 max-sm:hidden">{t("tdBellHint")}</p>
        </>
      )}
    </>
  );
}
