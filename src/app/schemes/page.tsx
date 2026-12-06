"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select } from "@/components/ui";
import { fmtDate, money, r2 } from "@/lib/calc";
import { audit, db, nowIso, today } from "@/lib/db";
import { saveScheme, schemeProgress, settleScheme, type SchemeProgress } from "@/lib/ops2";
import type { Category, Scheme, SchemeSlab } from "@/lib/types";

const CATS: Category[] = ["seed", "fertilizer", "pesticide", "bio", "other"];
const tone = (s: Scheme["status"]) => (s === "running" ? "blue" : s === "claimed" ? "amber" : s === "settled" ? "green" : "slate");

export default function SchemesPage() {
  const { t, can, ctx } = useApp();
  const [edit, setEdit] = useState<Scheme | "new" | null>(null);
  const [settle, setSettle] = useState<{ s: Scheme; p: SchemeProgress } | null>(null);
  const data = useLiveQuery(async () => {
    const list = (await db.schemes.toArray()).filter((s) => !s.deleted).sort((a, b) => b.to.localeCompare(a.to));
    return Promise.all(list.map(async (s) => ({ s, p: await schemeProgress(s) })));
  }, []);
  if (!can("seeCost")) return <Empty>{t("ownerOnly")}</Empty>;
  const pendingMoney = (data ?? []).filter((x) => x.s.status !== "settled" && x.s.status !== "lost").reduce((a, x) => a + (x.s.status === "claimed" ? x.s.claimAmount : x.p.earned), 0);
  return (
    <>
      <PageTitle action={can("editBills") && <Button onClick={() => setEdit("new")}>+ {t("newScheme")}</Button>}>{t("schemes")}</PageTitle>
      <p className="mb-3 text-sm text-slate-600">{t("schemesHint")}</p>
      {pendingMoney > 0 && <div className="mb-3 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">{t("schemeMoneyPending").replace("{amt}", money(pendingMoney))}</div>}
      {!data ? <p>…</p> : data.length === 0 ? <Empty>{t("noData")}</Empty> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.map(({ s, p }) => {
            const top = Math.max(...s.slabs.map((x) => x.min), 1);
            const pct = Math.min(100, (p.achieved / top) * 100);
            const fmt = (n: number) => (s.basis === "value" ? money(n) : `${r2(n)}`);
            const daysLeft = Math.round((Date.parse(s.to) - Date.parse(today())) / 86400000);
            return (
              <Card key={s.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{s.name}</div>
                    <div className="text-xs text-slate-500">{[s.company, s.category && t(s.category), `${fmtDate(s.from)} – ${fmtDate(s.to)}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <Badge tone={tone(s.status)}>{t("sch_" + s.status)}</Badge>
                </div>
                <div className="mt-3 text-sm">{t(s.basis === "value" ? "purchasedValue" : "purchasedQty")}: <b>{fmt(p.achieved)}</b> · {p.bills} {t("bills")}</div>
                <div className="relative mt-2 h-3 rounded-full bg-slate-100">
                  <div className="h-3 rounded-full bg-[#257de0]" style={{ width: `${pct}%` }} />
                  {s.slabs.map((x, i) => (
                    <div key={i} className="absolute top-[-3px] h-[18px] w-[2px] bg-slate-700" style={{ left: `${Math.min(100, (x.min / top) * 100)}%` }} title={fmt(x.min)} />
                  ))}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600">
                  {[...s.slabs].sort((a, b) => a.min - b.min).map((x, i) => (
                    <span key={i} className={p.slab === x ? "font-semibold text-emerald-700" : ""}>{fmt(x.min)} → {x.kind === "pct" ? `${x.rate}%` : x.kind === "perUnit" ? `₹${x.rate}/${t("unit")}` : money(x.rate)}</span>
                  ))}
                </div>
                <div className="mt-2 text-sm">
                  {t("earnedSoFar")}: <b className="text-emerald-700">{money(p.earned)}</b>
                  {p.next && s.status === "running" && daysLeft >= 0 && <> · {t("buyMoreFor").replace("{gap}", fmt(p.gapToNext)).replace("{days}", String(daysLeft))}</>}
                </div>
                {s.status === "claimed" && <div className="mt-1 text-sm">{t("claimed")}: {money(s.claimAmount)} · {fmtDate(s.claimDate)}</div>}
                {s.status === "settled" && <div className="mt-1 text-sm">{t("received")}: {money(s.settledAmount)} · {s.creditNoteNo}</div>}
                {can("editBills") && s.status !== "settled" && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => setEdit(s)}>{t("edit")}</Button>
                    {s.status === "running" && (
                      <Button variant="secondary" onClick={async () => {
                        await db.schemes.update(s.id, { status: "claimed", claimAmount: p.earned, claimDate: today(), updatedAt: nowIso() });
                        await audit(ctx.shopId, ctx.user, "schemes", s.id, "update", "claimed");
                      }}>{t("markClaimed")}</Button>
                    )}
                    <Button onClick={() => setSettle({ s, p })}>{t("creditNoteReceived")}</Button>
                    {s.status !== "lost" && (
                      <Button variant="ghost" onClick={async () => { if (!confirm(t("markLostQ"))) return; await db.schemes.update(s.id, { status: "lost", updatedAt: nowIso() }); await audit(ctx.shopId, ctx.user, "schemes", s.id, "update", "lost"); }}>{t("markLost")}</Button>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {edit && <SchemeForm scheme={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {settle && <SettleScheme scheme={settle.s} suggested={settle.s.status === "claimed" ? settle.s.claimAmount : settle.p.earned} onClose={() => setSettle(null)} />}
    </>
  );
}

function SchemeForm({ scheme, onClose }: { scheme: Scheme | null; onClose: () => void }) {
  const { t, ctx } = useApp();
  const companies = useLiveQuery(async () => [...new Set((await db.products.toArray()).map((p) => p.company).filter(Boolean))].sort(), []);
  const suppliers = useLiveQuery(() => db.parties.where("type").equals("supplier").sortBy("name"), []);
  const [f, setF] = useState(
    scheme ?? {
      name: "", company: "", supplierId: "", from: today(), to: today(), basis: "value" as const, category: "" as const,
      slabs: [{ min: 0, rate: 1, kind: "pct" as const }] as SchemeSlab[], status: "running" as const, claimDate: "", claimAmount: 0, settledAmount: 0, creditNoteNo: "", note: "",
    },
  );
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const setSlab = (i: number, patch: Partial<SchemeSlab>) => set("slabs", f.slabs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    setErr("");
    try {
      const { id: _i, shopId: _s, createdAt: _c, updatedAt: _u, createdBy: _b, deleted: _d, ...rest } = f as Scheme;
      void _i; void _s; void _c; void _u; void _b; void _d;
      await saveScheme(ctx, { ...rest, slabs: f.slabs.filter((x) => x.rate > 0) }, scheme ?? undefined);
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={scheme ? t("edit") : t("newScheme")} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("schemeName")} className="sm:col-span-2"><Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Kharif booking scheme 2027" /></Field>
        <Field label={t("company")}>
          <Input list="companies" value={f.company} onChange={(e) => set("company", e.target.value)} />
          <datalist id="companies">{(companies ?? []).map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label={t("creditNoteFrom")}>
          <Select value={f.supplierId} onChange={(e) => set("supplierId", e.target.value)}>
            <option value="">—</option>
            {(suppliers ?? []).filter((s) => !s.deleted).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label={t("from")}><Input type="date" value={f.from} onChange={(e) => set("from", e.target.value)} /></Field>
        <Field label={t("to")}><Input type="date" value={f.to} onChange={(e) => set("to", e.target.value)} /></Field>
        <Field label={t("targetOn")}>
          <Select value={f.basis} onChange={(e) => set("basis", e.target.value as "value" | "qty")}>
            <option value="value">{t("purchasedValue")}</option>
            <option value="qty">{t("purchasedQty")}</option>
          </Select>
        </Field>
        <Field label={t("category")}>
          <Select value={f.category} onChange={(e) => set("category", e.target.value as "" | Category)}>
            <option value="">{t("all")}</option>
            {CATS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </Select>
        </Field>
      </div>
      <div className="mt-4 text-sm font-semibold">{t("slabs")}</div>
      {f.slabs.map((x, i) => (
        <div key={i} className="mt-2 grid grid-cols-[1fr_1fr_1fr_32px] items-end gap-2">
          <Field label={f.basis === "value" ? t("targetRupees") : t("targetUnits")}><NumInput value={x.min} onChange={(n) => setSlab(i, { min: n })} /></Field>
          <Field label={t("benefit")}><NumInput value={x.rate} onChange={(n) => setSlab(i, { rate: n })} /></Field>
          <Field label={t("benefitType")}>
            <Select value={x.kind} onChange={(e) => setSlab(i, { kind: e.target.value as SchemeSlab["kind"] })}>
              <option value="pct">% {t("ofPurchase")}</option>
              <option value="perUnit">₹ / {t("unit")}</option>
              <option value="fixed">₹ {t("fixed")}</option>
            </Select>
          </Field>
          <button className="pb-2 text-xl text-slate-400 hover:text-red-600" onClick={() => set("slabs", f.slabs.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <Button variant="ghost" className="mt-2" onClick={() => set("slabs", [...f.slabs, { min: 0, rate: 0, kind: f.slabs[0]?.kind ?? "pct" }])}>+ {t("addSlab")}</Button>
      <p className="mt-2 text-xs text-slate-500">{t("schemeCountHint")}</p>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}

function SettleScheme({ scheme, suggested, onClose }: { scheme: Scheme; suggested: number; onClose: () => void }) {
  const { t, ctx } = useApp();
  const [amount, setAmount] = useState(suggested);
  const [no, setNo] = useState("");
  const [date, setDate] = useState(today());
  return (
    <Modal open onClose={onClose} title={`${t("creditNoteReceived")} — ${scheme.name}`}>
      <div className="grid gap-3">
        <Field label={t("amount")}><NumInput autoFocus value={amount} onChange={setAmount} /></Field>
        <Field label={t("creditNoteNo")}><Input value={no} onChange={(e) => setNo(e.target.value)} /></Field>
        <Field label={t("date")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <p className="text-xs text-slate-500">{scheme.supplierId ? t("schemeSettleHint") : t("schemeNoSupplier")}</p>
        <Button onClick={async () => { await settleScheme(ctx, scheme, amount, no, date); onClose(); }}>{t("save")}</Button>
      </div>
    </Modal>
  );
}
