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
import { DAILY_REMIND_LIMIT, ageing, daysBetween, remindList, remindedToday, type RemindRow } from "@/lib/recovery";
import { pushFarmerIds } from "@/lib/kisan";
import { WaApiCard } from "@/components/WaApi";
import type { Party } from "@/lib/types";
import type { OpenDoc } from "@/lib/ops";
import { byVillage } from "@/lib/credit";

/** Udhaar vasuli: who to remind today (Pro), how old the dues are and who promised what (Pro Max). */
export default function RecoveryPage() {
  const { t, has, shop, ctx, member } = useApp();
  const td = today();
  const data = useLiveQuery(async () => {
    const [parties, docs, bal] = await Promise.all([db.parties.where("type").equals("farmer").toArray(), openDocsAll("farmer"), balances("farmer")]);
    return { parties, docs, bal };
  }, []);
  // Farmers whose Kisan app shows the reminder (Pro Max): no WhatsApp needed for them.
  const appIds = useLiveQuery(async () => {
    if (!has("kisanApp") || shop.kisanApp?.notifyDue === false || !navigator.onLine) return new Set<string>();
    try {
      return await pushFarmerIds(ctx.shopId);
    } catch {
      return new Set<string>();
    }
  }, [ctx.shopId]);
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

  const all = remindList(data.parties, data.docs, data.bal, td);
  const viaApp = all.filter((r) => appIds?.has(r.party.id));
  const waiting = all.filter((r) => !appIds?.has(r.party.id));
  const sentToday = remindedToday(data.parties, td);
  const left = Math.max(0, DAILY_REMIND_LIMIT - sentToday);
  const queue = waiting.filter((r) => !skipped.has(r.party.id)).slice(0, left);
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
    const link = payLink(shop, r.ask, `${shop.name} - ${r.party.name}`);
    return reminderText(t, shop.name, shop.phone, r.party, r.ask, r.oldestOverdue, link, r.onPlan ? r.balance : undefined);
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

      {has("recovery") && (
        <WaApiCard
          items={waiting.filter((r) => !skipped.has(r.party.id)).map((r) => ({ partyId: r.party.id, amount: Math.round(r.ask), days: r.daysOverdue }))}
          onSent={async (ids) => {
            for (const id of ids) {
              const p = data.parties.find((x) => x.id === id);
              if (p) await markSent(p);
            }
          }}
        />
      )}

      {has("reminders") && (
        <Card title={`${t("remindToday")} (${queue.length})`} className="mb-4">
          <p className="mb-2 text-sm text-slate-600">{t("remindRule")}</p>
          <p id="remind-limit" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {t("remindLimit").replace("{n}", String(DAILY_REMIND_LIMIT)).replace("{sent}", String(sentToday)).replace("{all}", String(waiting.length))}
          </p>
          {viaApp.length > 0 && <p id="remind-app" className="mb-3 text-sm text-emerald-800">📱 {t("remindViaApp").replace("{n}", String(viaApp.length))}</p>}
          {queue.length === 0 ? (
            <Empty>✅ {waiting.length > 0 && left === 0 ? t("remindDoneToday") : t("remindNone")}</Empty>
          ) : (
            <div className="flex flex-col gap-2">
              {queue.map((r, i) => (
                <div key={r.party.id} className={`rounded-2xl border p-3 ${i === 0 ? "border-emerald-600 bg-emerald-50/40" : "border-slate-200"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link href={`/party/?id=${r.party.id}`} className="font-semibold text-slate-900 underline-offset-2 hover:underline">{r.party.name}</Link>
                      <div className="text-xs text-slate-500">{[r.party.village, r.party.phone].filter(Boolean).join(" · ")}</div>
                      {(r.harvest || r.onPlan) && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {r.harvest && <span className="rounded-full bg-lime-100 px-2 py-0.5 text-xs font-semibold text-lime-800">🌾 {t("harvestTime")}</span>}
                          {r.onPlan && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{t("onPlan")}</span>}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="font-bold">{money(r.ask)}</div>
                      {r.onPlan && <div className="text-xs text-slate-500">{t("ofTotal").replace("{amt}", money(r.balance))}</div>}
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

      {has("recovery") && <VillageCard data={data} />}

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

/** Money owed village by village, for a collection round: open a village, call or take payment, or send the list to staff on WhatsApp. */
function VillageCard({ data }: { data: { parties: Party[]; docs: Map<string, OpenDoc[]>; bal: Map<string, number> } }) {
  const { t, shop } = useApp();
  const td = today();
  const [open, setOpen] = useState<string>("");
  const [showAll, setShowAll] = useState(false);
  const rows = byVillage(data.parties, data.bal, data.docs, td, t("noVillage"));
  const shown = showAll ? rows : rows.slice(0, 12);
  const listText = (v: (typeof rows)[number]) =>
    [
      `${shop.name} · ${t("villageRound")}: ${v.village}`,
      `${t("total")}: ${money(v.total)}`,
      "",
      ...v.farmers.map((f, i) => `${i + 1}. ${f.party.name}${f.party.phone ? ` (${f.party.phone})` : ""} — ${money(f.balance)}${f.lateDays > 0 ? ` · ${t("daysLate").replace("{n}", String(f.lateDays))}` : ""}`),
    ].join("\n");
  return (
    <div id="village-card"><Card title={`${t("byVillageTitle")} (${rows.length})`} className="mt-4">
      <p className="mb-3 text-sm text-slate-600">{t("byVillageLead")}</p>
      {rows.length === 0 ? (
        <Empty>{t("remindNone")}</Empty>
      ) : (
        <div className="flex flex-col divide-y divide-slate-100">
          {shown.map((v) => (
            <div key={v.village} className="py-2">
              <button className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen(open === v.village ? "" : v.village)}>
                <span className="min-w-0">
                  <span className="font-semibold">{v.village}</span>
                  <span className="ml-2 text-xs text-slate-500">{t("nFarmers").replace("{n}", String(v.farmers.length))}</span>
                </span>
                <span className="whitespace-nowrap text-right text-sm">
                  <b>{money(v.total)}</b>
                  {v.overdue > 0.5 && <span className="block text-xs font-semibold text-red-700">{t("overdueAmt").replace("{amt}", money(v.overdue))}</span>}
                </span>
              </button>
              {open === v.village && (
                <div className="mt-2 rounded-xl bg-slate-50 p-2">
                  <div className="mb-2 flex flex-wrap gap-2">
                    <a href={`https://wa.me/?text=${encodeURIComponent(listText(v))}`} target="_blank" rel="noreferrer"><Button variant="secondary">{t("sendListStaff")}</Button></a>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {v.farmers.map((f) => (
                      <div key={f.party.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-2 py-1.5 text-sm">
                        <div className="min-w-0">
                          <Link href={`/party/?id=${f.party.id}`} className="font-medium underline-offset-2 hover:underline">{f.party.name}</Link>
                          <span className="ml-1 text-xs text-slate-500">{f.party.phone}</span>
                          {f.lateDays > 0 && <span className="ml-1 text-xs font-semibold text-red-700">· {t("daysLate").replace("{n}", String(f.lateDays))}</span>}
                        </div>
                        <div className="flex items-center gap-2">
                          <b>{money(f.balance)}</b>
                          {f.party.phone && <a href={`tel:${f.party.phone}`} className="text-xs font-semibold text-emerald-700">{t("call")}</a>}
                          <Link href={`/party/?id=${f.party.id}&pay=1`} className="text-xs font-semibold text-emerald-700">{t("takePayment")}</Link>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {rows.length > 12 && !showAll && <button className="mt-2 text-sm font-semibold text-emerald-700" onClick={() => setShowAll(true)}>{t("showAll")} ({rows.length})</button>}
    </Card></div>
  );
}
