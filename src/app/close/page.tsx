"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { Button, Card, Input } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useScreen } from "@/components/Screen";
import { fmtDate, money, r2 } from "@/lib/calc";
import { audit, db, nowIso, stamp, today } from "@/lib/db";
import { cashBook, saveCashMove } from "@/lib/ops";

export default function Page() {
  return (
    <Suspended>
      <ClosePage />
    </Suspended>
  );
}

/** Close the day: what should be in the drawer, what was counted, the difference, then lock. */
function ClosePage() {
  const { t, ctx, can, member } = useApp();
  const date = useSearchParams().get("date") || today();
  const cb = useLiveQuery(() => cashBook(date), [date]);
  const [counted, setCounted] = useState<number | null>(null);
  const [out, setOut] = useState({ bank: "", home: "" });
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useScreen({ title: t("closeDayTitle"), sub: new Date(date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }), back: "/" });
  if (member.role === "staff") return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  if (!cb) return null;
  const outBank = Math.max(Number(out.bank) || 0, 0);
  const outHome = Math.max(Number(out.home) || 0, 0);
  // What should stay in the drawer after the cash taken out now.
  const expected = r2(cb.closing - outBank - outHome);
  const diff = counted === null ? 0 : r2(counted - expected);
  const closed = cb.closed;

  const close = async () => {
    setErr("");
    if (counted === null) return setErr(t("closeNeedCount"));
    if (diff !== 0 && !note.trim()) return setErr(t("closeNeedNote"));
    if (expected < 0) return setErr(t("closeOutTooMuch"));
    setBusy(true);
    try {
      await saveCashMove(ctx, date, "bank", outBank);
      await saveCashMove(ctx, date, "home", outHome);
      setOut({ bank: "", home: "" });
      const now = await cashBook(date);
      const d = stamp(ctx.shopId, ctx.user, { date, expectedCash: now.closing, countedCash: counted, note: note.trim() });
      await db.dayClosings.add(d);
      await audit(ctx.shopId, ctx.user, "dayClosings", d.id, "create", `${date} diff ${diff}`);
    } finally {
      setBusy(false);
    }
  };
  const reopen = async () => {
    if (!closed || !confirm(t("reopenConfirm"))) return;
    await db.dayClosings.update(closed.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "dayClosings", closed.id, "delete", `reopen ${date}`);
  };

  type L = { label: string; v: number; sign: "" | "+" | "−" };
  const lines = ([
    { label: t("openingCash"), v: cb.opening, sign: "" },
    { label: t("closeCashSales"), v: cb.cashSales, sign: "+" },
    { label: t("closeCashIn"), v: cb.cashIn, sign: "+" },
    { label: t("purchaseReturn"), v: cb.refundIn, sign: "+" },
    { label: t("closeCashOut"), v: cb.cashOut, sign: "−" },
    { label: t("closeExpenses"), v: cb.expCash, sign: "−" },
    { label: t("refundCash"), v: cb.refundCash, sign: "−" },
    { label: t("cashAdded"), v: cb.added, sign: "+" },
  ] as L[]).filter((l) => l.sign === "" || l.v !== 0);
  const doneOut = ([
    { label: t("toBank"), v: cb.toBank },
    { label: t("toHome"), v: cb.toHome },
  ]).filter((l) => l.v !== 0);
  const notInDrawer = r2(cb.upiSales + cb.bankIn);

  return (
    <div className="mx-auto max-w-lg">
      <div className="mb-3 flex items-end justify-between gap-2 max-sm:hidden">
        <div>
          <h1 className="text-xl font-bold">{t("closeDay")}</h1>
          <div className="text-sm text-slate-500">{fmtDate(date)}</div>
        </div>
        <Link href={`/cashbook/`} className="text-sm font-semibold text-emerald-800 underline">{t("cashbook")}</Link>
      </div>

      <Card title={t("closeShouldBe")}>
        <div className="divide-y divide-slate-100">
          {lines.map((l) => (
            <div key={l.label} className="flex justify-between py-2 text-[15px]">
              <span className="text-slate-600">{l.label}</span>
              <span className={l.sign === "+" ? "font-semibold text-emerald-700" : l.sign === "−" ? "font-semibold text-orange-700" : "font-semibold"}>
                {l.sign ? `${l.sign} ` : ""}{money(l.v)}
              </span>
            </div>
          ))}
          <div className="flex justify-between pt-3 text-lg font-bold">
            <span>{t("closeBeforeOut")}</span>
            <span id="close-before-out">{money(cb.beforeOut)}</span>
          </div>
        </div>
        {notInDrawer > 0 && <p className="mt-2 text-xs text-slate-500">{t("closeUpiNote").replace("{amt}", money(notInDrawer))}</p>}
      </Card>

      <Card className="mt-3 border-2 border-emerald-600" title={t("closeTakeOut")}>
        {doneOut.length > 0 && (
          <div className="mb-3 divide-y divide-slate-100 rounded-lg bg-slate-50 px-3 text-[15px]">
            {doneOut.map((l) => (
              <div key={l.label} className="flex justify-between py-2"><span className="text-slate-600">{l.label} · {t("alreadyToday")}</span><span className="font-semibold text-orange-700">− {money(l.v)}</span></div>
            ))}
          </div>
        )}
        {!closed && (
          <div className="grid gap-3">
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">{t("toBank")}</span>
              <input id="out-bank" type="number" inputMode="decimal" min="0" step="any" value={out.bank} onChange={(e) => setOut({ ...out, bank: e.target.value })} className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg" placeholder="0" />
              <span className="mt-1 block text-xs text-slate-500">{t("toBankHint")}</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">{t("toHome")}</span>
              <input id="out-home" type="number" inputMode="decimal" min="0" step="any" value={out.home} onChange={(e) => setOut({ ...out, home: e.target.value })} className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg" placeholder="0" />
              <span className="mt-1 block text-xs text-slate-500">{t("toHomeHint")}</span>
            </label>
          </div>
        )}
        <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-lg font-bold">
          <span>{t("closeExpected")}</span>
          <span id="close-expected" className={expected < 0 ? "text-red-700" : ""}>{money(closed ? closed.expectedCash : expected)}</span>
        </div>
      </Card>

      {closed ? (
        <Card className="mt-3">
          <div className="flex items-center gap-2 text-lg font-bold"><Icon name="lock" size={20} className="text-emerald-700" /> {t("dayClosed")}</div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <span>{t("countedCash")}</span><b className="text-right">{money(closed.countedCash)}</b>
            <span>{t("difference")}</span>
            <b className={`text-right ${closed.countedCash - closed.expectedCash !== 0 ? "text-red-700" : ""}`}>{money(r2(closed.countedCash - closed.expectedCash))}</b>
          </div>
          {closed.note && <p className="mt-2 text-sm text-slate-600">{closed.note}</p>}
          <p className="mt-3 text-xs text-slate-500">{t("closeLockedHint")}</p>
          {can("editBills") && <Button variant="secondary" className="mt-3" onClick={reopen}>{t("reopen")}</Button>}
        </Card>
      ) : (
        <>
          <label className="mt-4 block">
            <span className="mb-1 block text-base font-bold">{t("closeCounted")}</span>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              id="counted-cash"
              value={counted ?? ""}
              onChange={(e) => setCounted(e.target.value === "" ? null : Number(e.target.value))}
              className="h-14 w-full rounded-[14px] border-2 border-emerald-700 bg-white px-4 text-2xl font-bold"
              aria-label={t("countedCash")}
            />
          </label>
          {counted !== null && (
            <div className={`mt-3 rounded-[14px] border p-3.5 ${diff === 0 ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
              <div className={`text-base font-bold ${diff === 0 ? "text-emerald-800" : "text-amber-900"}`}>
                {diff === 0 ? `✓ ${t("closeMatches")}` : (diff < 0 ? t("closeShort") : t("closeExtra")).replace("{amt}", money(Math.abs(diff)))}
              </div>
              {diff !== 0 && (
                <>
                  <p className="mt-1 text-sm text-amber-900">{t("closeWhy")}</p>
                  <Input className="mt-2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("closeNotePh")} />
                </>
              )}
            </div>
          )}
          {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
          <Button className="mt-4 h-14 w-full rounded-[14px] text-lg" disabled={busy} onClick={close}><Icon name="lock" size={20} /> {t("closeAndLock")}</Button>
          <p className="mt-2 text-center text-xs text-slate-500">
            {t("closeLockedHint")}
            {counted !== null && ` ${t("closeTomorrow").replace("{amt}", money(counted))}`}
          </p>
        </>
      )}
    </div>
  );
}
