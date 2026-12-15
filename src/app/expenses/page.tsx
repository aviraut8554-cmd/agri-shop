"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Empty, Field, Input, NumInput, PageTitle, Select, Stat, Table } from "@/components/ui";
import { ExportBar } from "@/components/Export";
import { fmtDate, money, r2 } from "@/lib/calc";
import { audit, db, nowIso, stamp, today, uid } from "@/lib/db";
import { isDayLocked } from "@/lib/ops";
import { EXPENSE_HEADS, expensesOfMonth, monthEnd, monthlyStatus } from "@/lib/expenses";
import type { Expense, MonthlyExpense, PayMode } from "@/lib/types";

const MODES: PayMode[] = ["cash", "upi", "bank"];

/** Expenses by month: totals by head, the list, and monthly bills (rent, salaries…) to pay. */
export default function ExpensesPage() {
  const { t, ctx, shop, member } = useApp();
  const owner = member.role === "owner";
  const td = today();
  const [month, setMonth] = useState(td.slice(0, 7));
  const list = useLiveQuery(() => expensesOfMonth(month), [month]);
  const [f, setF] = useState({ date: td, head: EXPENSE_HEADS[0], amount: 0, mode: "cash" as PayMode, note: "" });
  const [err, setErr] = useState("");
  const [pay, setPay] = useState<{ id: string; amount: number; mode: PayMode; date: string } | null>(null);
  const [edit, setEdit] = useState<MonthlyExpense | null>(null);
  const monthly = useMemo(() => shop.monthlyExpenses ?? [], [shop.monthlyExpenses]);

  if (member.role === "staff") return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  if (!list) return <><PageTitle>{t("expensesTab")}</PageTitle><div className="py-10 text-center text-slate-500" role="status">{t("loadingData")}</div></>;

  const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const total = r2(list.reduce((s, e) => s + e.amount, 0));
  const byHead = new Map<string, number>();
  for (const e of list) byHead.set(e.head, r2((byHead.get(e.head) ?? 0) + e.amount));
  const heads = [...byHead.entries()].sort((a, b) => b[1] - a[1]);
  const cash = r2(list.filter((e) => e.mode === "cash").reduce((s, e) => s + e.amount, 0));
  const status = monthlyStatus(monthly, list);
  const thisMonth = month === td.slice(0, 7);
  const dueDate = (m: MonthlyExpense) => `${month}-${String(Math.min(m.day, Number(monthEnd(month).slice(8)))).padStart(2, "0")}`;

  const add = async (x: { date: string; head: string; amount: number; mode: PayMode; note: string; monthlyId?: string }) => {
    setErr("");
    if (!(x.amount > 0)) return setErr(t("errAmount"));
    if (await isDayLocked(x.date)) return setErr(t("errDayClosed"));
    const e = stamp(ctx.shopId, ctx.user, { date: x.date, head: x.head, amount: r2(x.amount), mode: x.mode, note: x.note.trim(), ...(x.monthlyId ? { monthlyId: x.monthlyId } : {}) });
    await db.expenses.add(e);
    await audit(ctx.shopId, ctx.user, "expenses", e.id, "create", `${x.head} ${x.amount}`);
    return true;
  };
  const remove = async (e: Expense) => {
    if (await isDayLocked(e.date)) return setErr(t("errDayClosed"));
    if (!confirm(`${t("deleteExpenseQ")} ${t(e.head)} ${money(e.amount)}`)) return;
    await db.expenses.update(e.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "expenses", e.id, "delete", `${e.head} ${e.amount}`);
  };
  const saveMonthly = async (next: MonthlyExpense[]) => {
    await db.shops.update(shop.id, { monthlyExpenses: next, updatedAt: nowIso() });
  };

  return (
    <>
      <PageTitle
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-44" aria-label={t("month")} />
            <div className="ph-hide">
              <ExportBar targetId="exp-area" fileName={`expenses-${month}`} sheets={() => ({ Expenses: sorted.map((e) => ({ Date: e.date, Head: e.head, Note: e.note, Mode: e.mode, Amount: e.amount })) })} />
            </div>
          </div>
        }
      >
        {t("expensesTab")}
      </PageTitle>
      <div id="exp-area" className="bg-slate-50">
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t("expMonthTotal")} value={money(total)} />
          <Stat label={`${t("cash")}`} value={money(cash)} />
          <Stat label={`${t("upi")} / ${t("bank")}`} value={money(r2(total - cash))} />
          <Stat label={t("expMonthlyDue")} value={status.filter((s) => !s.paid).length} tone={status.some((s) => !s.paid && dueDate(s.item) <= td) ? "amber" : undefined} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card title={t("expMonthly")} action={owner && <Button variant="secondary" onClick={() => setEdit({ id: uid(), head: "Rent", amount: 0, day: 1, mode: "bank", note: "" })}>+ {t("add")}</Button>}>
            <p className="mb-2 text-xs text-slate-500">{t("expMonthlyHint")}</p>
            {status.length === 0 ? (
              <Empty>{t("expMonthlyNone")}</Empty>
            ) : (
              <div className="divide-y divide-slate-100">
                {status.map(({ item: m, paid }) => {
                  const late = !paid && dueDate(m) <= td;
                  return (
                    <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="font-semibold">{t(m.head)}{m.note && <span className="font-normal text-slate-500"> · {m.note}</span>}</div>
                        <div className="text-xs text-slate-500">{money(m.amount)} · {t("expEveryMonthOn").replace("{d}", String(m.day))} · {t(m.mode)}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        {paid ? (
                          <span className="text-sm font-semibold text-emerald-700">✓ {t("expPaidOn").replace("{date}", fmtDate(paid.date)).replace("{amt}", money(paid.amount))}</span>
                        ) : (
                          <>
                            <span className={`text-sm ${late ? "font-semibold text-amber-700" : "text-slate-500"}`}>{late ? t("expDue") : t("expDueOn").replace("{date}", fmtDate(dueDate(m)))}</span>
                            <Button className="min-h-9" onClick={() => setPay({ id: m.id, amount: m.amount, mode: m.mode, date: thisMonth ? td : dueDate(m) })}>{t("tdPayNow")}</Button>
                          </>
                        )}
                        {owner && <button type="button" className="px-1 text-sm text-slate-500 underline" onClick={() => setEdit(m)}>{t("edit")}</button>}
                      </div>
                      {pay?.id === m.id && (
                        <div className="mt-2 grid w-full grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-4">
                          <Field label={t("amount")}><NumInput value={pay.amount} onChange={(n) => setPay({ ...pay, amount: n })} /></Field>
                          <Field label={t("mode")}>
                            <Select value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value as PayMode })}>{MODES.map((x) => <option key={x} value={x}>{t(x)}</option>)}</Select>
                          </Field>
                          <Field label={t("date")}><Input type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
                          <div className="flex items-end gap-2">
                            <Button className="flex-1" onClick={async () => { if (await add({ date: pay.date, head: m.head, amount: pay.amount, mode: pay.mode, note: m.note, monthlyId: m.id })) setPay(null); }}>{t("save")}</Button>
                            <Button variant="secondary" onClick={() => setPay(null)}>{t("cancel")}</Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {edit && owner && (
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3 sm:grid-cols-3">
                <Field label={t("head")}>
                  <Select value={edit.head} onChange={(e) => setEdit({ ...edit, head: e.target.value })}>{EXPENSE_HEADS.map((h) => <option key={h} value={h}>{t(h)}</option>)}</Select>
                </Field>
                <Field label={t("amount")}><NumInput value={edit.amount} onChange={(n) => setEdit({ ...edit, amount: n })} /></Field>
                <Field label={t("expDayOfMonth")}><NumInput value={edit.day} onChange={(n) => setEdit({ ...edit, day: Math.min(28, Math.max(1, Math.round(n) || 1)) })} /></Field>
                <Field label={t("mode")}>
                  <Select value={edit.mode} onChange={(e) => setEdit({ ...edit, mode: e.target.value as PayMode })}>{MODES.map((x) => <option key={x} value={x}>{t(x)}</option>)}</Select>
                </Field>
                <Field label={t("expForWhom")}><Input value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} placeholder={t("expForWhomPh")} /></Field>
                <div className="flex items-end gap-2">
                  <Button className="flex-1" disabled={!(edit.amount > 0)} onClick={async () => { const others = monthly.filter((x) => x.id !== edit.id); await saveMonthly([...others, { ...edit, note: edit.note.trim() }].sort((a, b) => a.day - b.day)); setEdit(null); }}>{t("save")}</Button>
                  {monthly.some((x) => x.id === edit.id) && (
                    <Button variant="secondary" onClick={async () => { if (confirm(`${t("delete")}: ${t(edit.head)}?`)) { await saveMonthly(monthly.filter((x) => x.id !== edit.id)); setEdit(null); } }}>{t("delete")}</Button>
                  )}
                  <Button variant="secondary" onClick={() => setEdit(null)}>{t("cancel")}</Button>
                </div>
              </div>
            )}
          </Card>

          <Card title={t("expByHead")}>
            {heads.length === 0 ? (
              <Empty>{t("expNone")}</Empty>
            ) : (
              heads.map(([h, v]) => (
                <div key={h} className="py-1.5">
                  <div className="flex justify-between text-sm"><span>{t(h)}</span><b>{money(v)}</b></div>
                  <div className="mt-1 h-2 rounded bg-slate-100"><div className="h-2 rounded bg-emerald-600" style={{ width: `${total ? Math.round((v / total) * 100) : 0}%` }} /></div>
                </div>
              ))
            )}
          </Card>
        </div>

        <Card className="mt-4" title={t("expAdd")}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <Field label={t("date")}><Input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label={t("head")}>
              <Select id="exp-head" value={f.head} onChange={(e) => setF({ ...f, head: e.target.value })}>{EXPENSE_HEADS.map((h) => <option key={h} value={h}>{t(h)}</option>)}</Select>
            </Field>
            <Field label={t("amount")}><NumInput value={f.amount} onChange={(n) => setF({ ...f, amount: n })} /></Field>
            <Field label={t("mode")}>
              <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as PayMode })}>{MODES.map((x) => <option key={x} value={x}>{t(x)}</option>)}</Select>
            </Field>
            <Field label={t("notes")}><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <div className="flex items-end"><Button id="exp-add" className="w-full" disabled={!(f.amount > 0)} onClick={async () => { if (await add(f)) setF({ ...f, amount: 0, note: "" }); }}>{t("add")}</Button></div>
          </div>
          {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        </Card>

        <Card className="mt-4" title={`${t("expList")} · ${list.length}`}>
          {sorted.length === 0 ? (
            <Empty>{t("expNone")}</Empty>
          ) : (
            <Table>
              <thead><tr><th>{t("date")}</th><th>{t("head")}</th><th>{t("notes")}</th><th>{t("mode")}</th><th className="text-right">{t("amount")}</th><th /></tr></thead>
              <tbody>
                {sorted.map((e) => (
                  <tr key={e.id}>
                    <td><Link href={`/cashbook/?date=${e.date}`} className="text-emerald-800 underline">{fmtDate(e.date)}</Link></td>
                    <td>{t(e.head)}{e.monthlyId && <span className="ml-1 text-xs text-slate-500">🗓</span>}</td>
                    <td>{e.note}</td>
                    <td>{t(e.mode)}</td>
                    <td className="text-right font-semibold">{money(e.amount)}</td>
                    <td className="w-10 text-right"><button aria-label={t("delete")} title={t("delete")} className="px-2 text-slate-400 hover:text-red-600" onClick={() => remove(e)}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
