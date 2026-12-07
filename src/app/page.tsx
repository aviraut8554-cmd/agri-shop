"use client";

import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, cx } from "@/components/ui";
import { fmtDate, money } from "@/lib/calc";
import { today } from "@/lib/db";
import { loadToday } from "@/lib/today";

const TONE = {
  red: "border-l-red-500",
  amber: "border-l-amber-500",
  blue: "border-l-sky-500",
};

export default function Dashboard() {
  const { t, can, has, member } = useApp();
  const owner = member.role === "owner";
  const staff = member.role === "staff";
  const canPurchase = can("purchase");
  const d = useLiveQuery(() => loadToday({ owner, staff, has, canPurchase }), [owner, staff, canPurchase, has]);
  const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => (k === "amt" ? money(Number(p[k])) : String(p[k] ?? "")));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">{t("tdTitle")}</h1>
          <div className="text-sm text-slate-500">{fmtDate(today())}</div>
        </div>
        <div className="hidden gap-2 sm:flex">
          <Link href="/billing/"><Button>+ {t("billing")}</Button></Link>
          <Link href="/farmers/"><Button variant="secondary">{t("takePayment")}</Button></Link>
          {canPurchase && <Link href="/purchase/"><Button variant="secondary">+ {t("purchase")}</Button></Link>}
        </div>
      </div>

      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label={`${t("todaySales")} · ${d.bills} ${t("bills")}`} value={money(d.sales)} tone="text-emerald-700" />
            <Tile label={t("tdReceived")} value={money(d.received)} />
            <Tile label={t("tdCreditGiven")} value={money(d.creditGiven)} tone={d.creditGiven > 0 ? "text-amber-700" : undefined} />
            {!staff && <Tile label={t("tdCash")} value={money(d.cashInDrawer)} href="/cashbook/" />}
          </div>

          <h2 className="mb-2 mt-6 text-base font-bold">{t("tdTasks")}</h2>
          {d.tasks.length === 0 ? (
            <Card><p className="py-4 text-center text-slate-600">✅ {t("tdAllGood")}</p></Card>
          ) : (
            <div className="flex flex-col gap-2">
              {d.tasks.map((task) => (
                <div key={task.id} className={cx("flex items-center gap-3 rounded-xl border border-l-4 border-slate-200 bg-white p-3 sm:p-4", TONE[task.level])}>
                  <span className="text-2xl">{task.icon}</span>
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
          <p className="mt-3 text-xs text-slate-500">{t("tdBellHint")}</p>
        </>
      )}
    </>
  );
}

function Tile({ label, value, tone, href }: { label: string; value: string; tone?: string; href?: string }) {
  const body = (
    <div className="h-full rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cx("mt-1 text-xl font-bold", tone ?? "text-slate-900")}>{value}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
