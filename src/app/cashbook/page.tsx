"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Field, Input, NumInput, PageTitle, Select, Stat, Table } from "@/components/ui";
import { money } from "@/lib/calc";
import { audit, db, nowIso, stamp, today } from "@/lib/db";
import { cashBook, deleteCashMove, saveCashMove } from "@/lib/ops";
import { ExportBar } from "@/components/Export";
import { EXPENSE_HEADS } from "@/lib/expenses";
import type { Expense, PayMode } from "@/lib/types";

const HEADS = EXPENSE_HEADS;

export default function Page() {
  return (
    <Suspended>
      <CashbookPage />
    </Suspended>
  );
}

function CashbookPage() {
  const { t, ctx, can } = useApp();
  const [date, setDate] = useState(useSearchParams().get("date") || today());
  const cb = useLiveQuery(() => cashBook(date), [date]);
  const [exp, setExp] = useState({ head: HEADS[0], amount: 0, mode: "cash" as PayMode, note: "" });
  const [mv, setMv] = useState({ kind: "bank" as "bank" | "home" | "add", amount: 0, note: "" });
  if (!cb) return null;
  const locked = !!cb.closed;

  const addExpense = async () => {
    if (exp.amount <= 0 || locked) return;
    const e = stamp(ctx.shopId, ctx.user, { date, ...exp });
    await db.expenses.add(e);
    await audit(ctx.shopId, ctx.user, "expenses", e.id, "create", `${exp.head} ${exp.amount}`);
    setExp({ ...exp, amount: 0, note: "" });
  };

  const removeExpense = async (e: Expense) => {
    if (locked || !confirm(`${t("deleteExpenseQ")} ${t(e.head)} ${money(e.amount)}`)) return;
    await db.expenses.update(e.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "expenses", e.id, "delete", `${e.head} ${e.amount}`);
  };

  const addMove = async () => {
    if (!(mv.amount > 0) || locked) return;
    await saveCashMove(ctx, date, mv.kind, mv.amount, mv.note);
    setMv({ ...mv, amount: 0, note: "" });
  };
  const moveLabel = (k: string) => (k === "bank" ? t("toBank") : k === "home" ? t("toHome") : t("cashAdded"));

  const reopen = async () => {
    if (!cb.closed) return;
    await db.dayClosings.update(cb.closed.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "dayClosings", cb.closed.id, "delete", `reopen ${date}`);
  };

  return (
    <>
      <PageTitle
        action={
          <div className="flex flex-wrap gap-2">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
            <div className="ph-hide"><ExportBar
              targetId="cashbook-area"
              fileName={`cashbook-${date}`}
              sheets={() => ({
                Cashbook: [
                  { Item: "Opening cash", Amount: cb.opening },
                  { Item: "Cash sales", Amount: cb.cashSales },
                  { Item: "UPI sales", Amount: cb.upiSales },
                  { Item: "Credit sales", Amount: cb.creditSales },
                  { Item: "Cash received from farmers", Amount: cb.cashIn },
                  { Item: "Bank/UPI received", Amount: cb.bankIn },
                  { Item: "Cash paid to suppliers", Amount: -cb.cashOut },
                  { Item: "Bank/UPI paid", Amount: -cb.bankOut },
                  { Item: "Expenses (cash)", Amount: -cb.expCash },
                  { Item: "Expenses (bank)", Amount: -cb.expBank },
                  { Item: "Cash refunds", Amount: -cb.refundCash },
                  { Item: "Purchase return cash in", Amount: cb.refundIn },
                  { Item: "Cash put into the drawer", Amount: cb.added },
                  { Item: "Sent to bank", Amount: -cb.toBank },
                  { Item: "Owner took home", Amount: -cb.toHome },
                  { Item: "Closing cash", Amount: cb.closing },
                ],
                Bills: cb.sales.map((x) => ({ Bill: x.billNo, Party: x.partyName, Total: x.total, Cash: x.paidCash, UPI: x.paidUpi, Credit: x.credit })),
                Payments: cb.pays.map((x) => ({ Direction: x.direction, Amount: x.amount, Mode: x.mode, Reference: x.reference })),
                Expenses: cb.exps.map((x) => ({ Head: x.head, Amount: x.amount, Mode: x.mode, Note: x.note })),
              })}
            /></div>
          </div>
        }
      >
        {t("cashbook")} {locked && <Badge tone="green">{t("dayClosed")}</Badge>}
      </PageTitle>
      <div id="cashbook-area" className="bg-slate-50">
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("openingCash")} value={money(cb.opening)} />
        <Stat label={t("closingCash")} value={money(cb.closing)} tone="green" />
        <Stat label={`${t("upi")} / ${t("bank")} in`} value={money(cb.upiSales + cb.bankIn)} />
        <Stat label={t("credit")} value={money(cb.creditSales)} tone="amber" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card title={t("cash")}>
          <Table>
            <tbody>
              <Line label={t("openingCash")} v={cb.opening} />
              <Line label={`${t("sales")} — ${t("cash")}`} v={cb.cashSales} plus />
              <Line label={`${t("farmers")} — ${t("paid")} (${t("cash")})`} v={cb.cashIn} plus />
              {cb.refundIn > 0 && <Line label={t("purchaseReturn")} v={cb.refundIn} plus />}
              <Line label={`${t("suppliers")} — ${t("paid")} (${t("cash")})`} v={cb.cashOut} minus />
              <Line label={`${t("expenses")} (${t("cash")})`} v={cb.expCash} minus />
              {cb.refundCash > 0 && <Line label={t("refundCash")} v={cb.refundCash} minus />}
              {cb.added > 0 && <Line label={t("cashAdded")} v={cb.added} plus />}
              {cb.toBank > 0 && <Line label={t("toBank")} v={cb.toBank} minus />}
              {cb.toHome > 0 && <Line label={t("toHome")} v={cb.toHome} minus />}
              <tr className="font-bold"><td>{t("closingCash")}</td><td className="text-right">{money(cb.closing)}</td></tr>
            </tbody>
          </Table>
          <div className="mt-3 text-sm text-slate-600">
            {t("upi")} {t("sales")}: {money(cb.upiSales)} · {t("bank")}/{t("upi")} in: {money(cb.bankIn)} · out: {money(cb.bankOut + cb.expBank)}
          </div>
        </Card>
        <Card title={t("cashMovesTitle")}>
          <p className="mb-2 text-xs text-slate-500">{t("cashMovesHint")}</p>
          {!locked && (
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label={t("moveWhat")}>
                <Select id="move-kind" value={mv.kind} onChange={(e) => setMv({ ...mv, kind: e.target.value as "bank" | "home" | "add" })}>
                  {(["bank", "home", "add"] as const).map((k) => <option key={k} value={k}>{moveLabel(k)}</option>)}
                </Select>
              </Field>
              <Field label={t("amount")}><NumInput value={mv.amount} onChange={(n) => setMv({ ...mv, amount: n })} /></Field>
              <Input className="self-end" placeholder={t("notes")} value={mv.note} onChange={(e) => setMv({ ...mv, note: e.target.value })} />
              <div className="flex items-end"><Button id="move-add" className="w-full" disabled={!(mv.amount > 0)} onClick={addMove}>{t("add")}</Button></div>
            </div>
          )}
          <Table>
            <tbody>
              {cb.moves.length === 0 && <tr><td className="text-sm text-slate-500">{t("noCashMoves")}</td></tr>}
              {cb.moves.map((m) => (
                <tr key={m.id}>
                  <td>{moveLabel(m.kind)}</td><td>{m.note}</td><td className="text-right">{m.kind === "add" ? "+ " : "− "}{money(m.amount)}</td>
                  <td className="w-10 text-right">
                    {!locked && <button aria-label={t("delete")} title={t("delete")} className="px-2 text-slate-400 hover:text-red-600" onClick={() => { if (confirm(`${t("delete")}: ${moveLabel(m.kind)} ${money(m.amount)}?`)) void deleteCashMove(ctx, m.id); }}>×</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card title={t("expenses")}>
          {!locked && (
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Field label={t("head")}>
                <Select value={exp.head} onChange={(e) => setExp({ ...exp, head: e.target.value })}>
                  {HEADS.map((h) => <option key={h} value={h}>{t(h)}</option>)}
                </Select>
              </Field>
              <Field label={t("amount")}><NumInput value={exp.amount} onChange={(n) => setExp({ ...exp, amount: n })} /></Field>
              <Field label={t("mode")}>
                <Select value={exp.mode} onChange={(e) => setExp({ ...exp, mode: e.target.value as PayMode })}>
                  {(["cash", "upi", "bank"] as PayMode[]).map((m) => <option key={m} value={m}>{t(m)}</option>)}
                </Select>
              </Field>
              <div className="flex items-end"><Button className="w-full" disabled={!(exp.amount > 0)} onClick={addExpense}>{t("add")}</Button></div>
              <Input className="col-span-2 sm:col-span-4" placeholder={t("notes")} value={exp.note} onChange={(e) => setExp({ ...exp, note: e.target.value })} />
            </div>
          )}
          <Table>
            <tbody>
              {cb.exps.map((e) => (
                <tr key={e.id}>
                  <td>{t(e.head)}</td><td>{e.note}</td><td>{t(e.mode)}</td><td className="text-right">{money(e.amount)}</td>
                  <td className="w-10 text-right">
                    {!locked && (
                      <button aria-label={t("delete")} title={t("delete")} className="px-2 text-slate-400 hover:text-red-600" onClick={() => removeExpense(e)}>×</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
      </div>
      <Card className="mt-4" title={t("closeDay")}>
        {locked ? (
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span>{t("closingCash")}: <b>{money(cb.closed!.expectedCash)}</b></span>
            <span>{t("countedCash")}: <b>{money(cb.closed!.countedCash)}</b></span>
            <span>{t("difference")}: <b className={cb.closed!.countedCash - cb.closed!.expectedCash !== 0 ? "text-red-700" : ""}>{money(cb.closed!.countedCash - cb.closed!.expectedCash)}</b></span>
            <span>{cb.closed!.note}</span>
            {can("editBills") && <Button variant="secondary" onClick={reopen}>{t("reopen")}</Button>}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>{t("closeExpected")}: <b>{money(cb.closing)}</b></span>
            <Link href={`/close/?date=${date}`}><Button>🔒 {t("closeDay")}</Button></Link>
          </div>
        )}
      </Card>
    </>
  );
}

function Line({ label, v, plus, minus }: { label: string; v: number; plus?: boolean; minus?: boolean }) {
  return (
    <tr>
      <td>{plus ? "+ " : minus ? "− " : ""}{label}</td>
      <td className="text-right">{money(v)}</td>
    </tr>
  );
}
