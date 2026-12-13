"use client";

import Link from "next/link";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { reminderText } from "@/components/Reminder";
import { Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle } from "@/components/ui";
import { fmtDate, money } from "@/lib/calc";
import { audit, db, nowIso, today } from "@/lib/db";
import { balances, openDocsAll } from "@/lib/ops";
import { payLink, whatsappLink } from "@/lib/ops2";
import { ageing, daysBetween, remindList, type RemindRow } from "@/lib/recovery";
import type { Party } from "@/lib/types";

/** Udhaar vasuli: who to remind today (Pro), how old the dues are and who promised what (Pro Max). */
export default function RecoveryPage() {
  const { t, has, shop, ctx, member } = useApp();
  const td = today();
  const data = useLiveQuery(async () => {
    const [parties, docs, bal] = await Promise.all([db.parties.where("type").equals("farmer").toArray(), openDocsAll("farmer"), balances("farmer")]);
    return { parties, docs, bal };
  }, []);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [promiseFor, setPromiseFor] = useState<Party | null>(null);
  const [err, setErr] = useState("");

  if (member.role === "staff") return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  if (!has("reminders") && !has("recovery")) {
    return (
      <>
        <PageTitle>{t("recovery")}</PageTitle>
        <Card><p className="py-4 text-center text-slate-600">{t("inPlan").replace("{plan}", t("plan_pro"))}</p></Card>
      </>
    );
  }
  if (!data) return null;

  const queue = remindList(data.parties, data.docs, data.bal, td).filter((r) => !skipped.has(r.party.id));
  const followUps = data.parties
    .filter((p) => !p.deleted && p.followUpDate && p.followUpDate <= td && (data.bal.get(p.id) ?? 0) > 0.5)
    .sort((a, b) => (a.followUpDate ?? "").localeCompare(b.followUpDate ?? ""));
  const ages = ageing(data.docs, td);
  const maxAge = Math.max(1, ...ages.map((a) => a.amount));
  const totalDue = ages.reduce((s, a) => s + a.amount, 0);

  const markSent = async (p: Party) => {
    setErr("");
    try {
      await db.parties.update(p.id, { lastRemindedAt: nowIso(), updatedAt: nowIso() });
      await audit(ctx.shopId, ctx.user, "parties", p.id, "update", "udhaar reminder sent");
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  const textFor = (r: RemindRow) => {
    const link = payLink(shop, r.balance, `${shop.name} - ${r.party.name}`);
    return reminderText(t, shop.name, shop.phone, r.party, r.balance, r.oldestOverdue, link);
  };

  return (
    <>
      <PageTitle>{t("recovery")}</PageTitle>
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}

      {has("recovery") && (
        <Card title={t("ageTitle")} className="mb-4">
          <p className="mb-3 text-sm text-slate-600">{t("ageLead").replace("{amt}", money(totalDue))}</p>
          <div className="flex flex-col gap-2">
            {ages.map((a, i) => (
              <div key={a.key} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-2 text-sm">
                <span className="text-slate-600">{t(a.key)}</span>
                <div className="h-3 overflow-hidden rounded bg-slate-100">
                  <div className={i === 0 ? "h-full bg-emerald-500" : i < 3 ? "h-full bg-amber-500" : "h-full bg-red-600"} style={{ width: `${(a.amount / maxAge) * 100}%` }} />
                </div>
                <span className="whitespace-nowrap text-right"><b>{money(a.amount)}</b> <span className="text-xs text-slate-500">· {a.farmers}</span></span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">{t("ageFoot")}</p>
        </Card>
      )}

      {has("reminders") && (
        <Card title={`${t("remindToday")} (${queue.length})`} className="mb-4">
          <p className="mb-3 text-sm text-slate-600">{t("remindRule")}</p>
          {queue.length === 0 ? (
            <Empty>✅ {t("remindNone")}</Empty>
          ) : (
            <div className="flex flex-col gap-2">
              {queue.map((r, i) => (
                <div key={r.party.id} className={`rounded-2xl border p-3 ${i === 0 ? "border-emerald-600 bg-emerald-50/40" : "border-slate-200"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/party/?id=${r.party.id}`} className="font-semibold text-slate-900 underline-offset-2 hover:underline">{r.party.name}</Link>
                      <div className="text-xs text-slate-500">{[r.party.village, r.party.phone].filter(Boolean).join(" · ")}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold">{money(r.balance)}</div>
                      <div className={`text-xs ${r.daysOverdue > 0 ? "font-semibold text-red-700" : "text-amber-700"}`}>
                        {r.daysOverdue > 0 ? t("daysLate").replace("{n}", String(r.daysOverdue)) : t("dueOn").replace("{date}", fmtDate(r.nextDue))}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a href={whatsappLink(r.party.phone, textFor(r))} target="_blank" rel="noreferrer" onClick={() => markSent(r.party)}>
                      <Button>{t("sendReminder")}</Button>
                    </a>
                    <a href={`tel:${r.party.phone}`}><Button variant="secondary">{t("call")}</Button></a>
                    {has("recovery") && <Button variant="secondary" onClick={() => setPromiseFor(r.party)}>{t("notePromise")}</Button>}
                    <Button variant="ghost" onClick={() => setSkipped((s) => new Set(s).add(r.party.id))}>{t("skipToday")}</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {has("recovery") && (
        <Card title={`${t("followUpToday")} (${followUps.length})`}>
          {followUps.length === 0 ? (
            <Empty>{t("followUpNone")}</Empty>
          ) : (
            <div className="flex flex-col gap-2">
              {followUps.map((p) => (
                <div key={p.id} className="rounded-2xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <Link href={`/party/?id=${p.id}`} className="font-semibold underline-offset-2 hover:underline">{p.name}</Link>
                      <div className="text-xs text-slate-500">
                        {t("promisedOn").replace("{date}", fmtDate(p.followUpDate ?? ""))}
                        {p.promiseAmount ? ` · ${money(p.promiseAmount)}` : ""}
                        {daysBetween(p.followUpDate ?? td, td) > 0 ? ` · ${t("daysLate").replace("{n}", String(daysBetween(p.followUpDate ?? td, td)))}` : ""}
                      </div>
                      {p.followUpNote && <div className="mt-1 text-sm text-slate-700">“{p.followUpNote}”</div>}
                    </div>
                    <div className="font-bold">{money(data.bal.get(p.id) ?? 0)}</div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {p.phone && <a href={`tel:${p.phone}`}><Button variant="secondary">{t("call")}</Button></a>}
                    <Link href={`/party/?id=${p.id}`}><Button>{t("takePayment")}</Button></Link>
                    <Button variant="secondary" onClick={() => setPromiseFor(p)}>{t("notePromise")}</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {promiseFor && <PromiseModal party={promiseFor} onClose={() => setPromiseFor(null)} />}
    </>
  );
}

/** What the farmer said: pay by a date, how much, and a note. No reminders before that date. */
function PromiseModal({ party, onClose }: { party: Party; onClose: () => void }) {
  const { t, ctx } = useApp();
  const [date, setDate] = useState(party.followUpDate && party.followUpDate >= today() ? party.followUpDate : "");
  const [amount, setAmount] = useState(party.promiseAmount ?? 0);
  const [note, setNote] = useState(party.followUpNote ?? "");
  const [err, setErr] = useState("");
  const save = async (clear = false) => {
    setErr("");
    if (!clear && !date) return setErr(t("promiseNeedDate"));
    try {
      await db.parties.update(party.id, {
        followUpDate: clear ? "" : date,
        promiseAmount: clear ? 0 : amount,
        followUpNote: clear ? "" : note.trim(),
        updatedAt: nowIso(),
      });
      await audit(ctx.shopId, ctx.user, "parties", party.id, "update", clear ? "promise cleared" : `promise ${date} ${amount}`);
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={`${t("notePromise")} · ${party.name}`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("promiseDate")}><Input type="date" value={date} min={today()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label={t("promiseAmount")}><NumInput value={amount} onChange={setAmount} /></Field>
        <Field label={t("promiseNote")} className="sm:col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("promiseNotePh")} /></Field>
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("promiseHint")}</p>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => save()}>{t("save")}</Button>
        {party.followUpDate && <Button variant="secondary" onClick={() => save(true)}>{t("promiseClear")}</Button>}
        <Button variant="ghost" onClick={onClose}>{t("cancel")}</Button>
      </div>
    </Modal>
  );
}
