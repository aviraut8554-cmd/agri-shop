"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { audit, db, nowIso, stamp } from "@/lib/db";
import { balances } from "@/lib/ops";
import { INDIAN_STATES, money } from "@/lib/calc";
import { matchScore } from "@/lib/search";
import type { Party, PartyType } from "@/lib/types";
import { useApp } from "./AppProvider";
import { Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select, Table, Textarea } from "./ui";

export function PartiesList({ type }: { type: PartyType }) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [village, setVillage] = useState("");
  const [edit, setEdit] = useState<Party | "new" | null>(null);
  const parties = useLiveQuery(() => db.parties.where("type").equals(type).sortBy("name"), [type]);
  const bal = useLiveQuery(() => balances(type), [type]);
  const villages = useMemo(() => [...new Set((parties ?? []).map((p) => p.village).filter(Boolean))].sort(), [parties]);
  const list = useMemo(() => {
    const s = q.toLowerCase();
    return (parties ?? []).filter(
      (p) => !p.deleted && (!village || p.village === village) && (!s || matchScore(s, [p.name, p.nameLocal, p.village], p.phone) > 0),
    );
  }, [parties, q, village]);
  const total = list.reduce((s, p) => s + Math.max(0, bal?.get(p.id) ?? 0), 0);
  return (
    <>
      <PageTitle action={<Button onClick={() => setEdit("new")}>+ {t("add")}</Button>}>{t(type === "farmer" ? "farmers" : "suppliers")}</PageTitle>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_200px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          {type === "farmer" && (
            <Select value={village} onChange={(e) => setVillage(e.target.value)}>
              <option value="">{t("village")}: {t("all")}</option>
              {villages.map((v) => <option key={v}>{v}</option>)}
            </Select>
          )}
        </div>
        <div className="mb-2 text-sm text-slate-600">
          {list.length} · {t("balance")} <b>{bal ? money(total) : "…"}</b>
        </div>
        {list.length === 0 ? (
          <Empty>{t("noData")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{type === "farmer" ? t("village") : t("creditDays")}</th>
                <th className="max-sm:hidden">{t("phone")}</th>
                <th className="text-right">{t("balance")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const b = bal?.get(p.id) ?? 0;
                return (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/party/?id=${p.id}`} className="font-medium text-emerald-800 underline">{p.name}</Link>
                      {p.nameLocal && <span className="text-slate-500"> · {p.nameLocal}</span>}
                    </td>
                    <td>{type === "farmer" ? p.village : p.creditDays}</td>
                    <td className="max-sm:hidden">{p.phone && <a href={`tel:${p.phone}`}>{p.phone}</a>}</td>
                    <td className={`text-right font-semibold ${b > 0 ? "text-red-700" : ""}`}>{bal ? money(b) : "…"}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {edit && <PartyForm type={type} party={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function PartyForm({ type, party, onClose }: { type: PartyType; party: Party | null; onClose: () => void }) {
  const { t, ctx, shop, can, has } = useApp();
  const [f, setF] = useState(
    party ?? {
      type,
      name: "",
      nameLocal: "",
      village: "",
      phone: "",
      gstin: "",
      state: shop.state,
      creditLimit: 0,
      creditDays: type === "supplier" ? 30 : 0,
      openingBalance: 0,
      companies: "",
      notes: "",
      address: "",
      pin: "",
      noInterest: 0 as 0 | 1,
      agristackId: "",
      marketingOk: 0 as 0 | 1,
    } as Omit<Party, keyof import("@/lib/types").SyncFields>,
  );
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const [err, setErr] = useState("");
  const save = async () => {
    if (!f.name.trim()) return;
    setErr("");
    try {
      if (party) {
        await db.parties.update(party.id, { ...f, updatedAt: nowIso() });
        await audit(ctx.shopId, ctx.user, "parties", party.id, "update", f.name);
      } else {
        const p = stamp(ctx.shopId, ctx.user, f);
        await db.parties.add(p);
        await audit(ctx.shopId, ctx.user, "parties", p.id, "create", f.name);
      }
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={party ? t("edit") : t("add")} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")}><Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label={t("localName")}><Input value={f.nameLocal} onChange={(e) => set("nameLocal", e.target.value)} /></Field>
        <Field label={t("phone")}><Input inputMode="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label={t("village")}><Input value={f.village} onChange={(e) => set("village", e.target.value)} /></Field>
        <Field label={t("address")}><Input value={f.address ?? ""} onChange={(e) => set("address", e.target.value)} /></Field>
        <Field label={t("pinCode")}><Input inputMode="numeric" maxLength={6} value={f.pin ?? ""} onChange={(e) => set("pin", e.target.value.replace(/\D/g, ""))} /></Field>
        <Field label={t("gstin")}><Input value={f.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} /></Field>
        <Field label={t("state")}>
          <Select value={f.state} onChange={(e) => set("state", e.target.value)}>
            {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        {type === "farmer" ? (
          <Field label={`${t("creditLimit")} (0 = none)`}><NumInput value={f.creditLimit} onChange={(n) => set("creditLimit", n)} disabled={!can("prices")} /></Field>
        ) : (
          <Field label={t("creditDays")}><NumInput value={f.creditDays} onChange={(n) => set("creditDays", n)} /></Field>
        )}
        <Field label={t("openingBalance")}><NumInput value={f.openingBalance} onChange={(n) => set("openingBalance", n)} disabled={!!party && !can("editBills")} /></Field>
        {type === "supplier" && (
          <Field label={t("principalCompanies")} className="sm:col-span-2"><Input value={f.companies} onChange={(e) => set("companies", e.target.value)} /></Field>
        )}
        {type === "farmer" && has("interest") && (shop.interestPctMonth ?? 0) > 0 && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="h-5 w-5" disabled={!can("prices")} checked={!!f.noInterest} onChange={(e) => set("noInterest", e.target.checked ? 1 : 0)} />
            {t("noInterest")}
          </label>
        )}
        {type === "farmer" && (
          <div className="sm:col-span-2">
            <div className="mb-1 text-sm font-medium text-slate-700">🌾 {t("harvestMonths")}</div>
            <div id="harvest-months" className="flex flex-wrap gap-1.5">
              {["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].map((m, i) => {
                const on = (f.harvestMonths ?? []).includes(i + 1);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => set("harvestMonths", on ? (f.harvestMonths ?? []).filter((x) => x !== i + 1) : [...(f.harvestMonths ?? []), i + 1].sort((a, b) => a - b))}
                    className={`rounded-full px-3 py-1 text-sm ${on ? "bg-lime-600 font-semibold text-white" : "border border-slate-300 bg-white text-slate-700"}`}
                  >
                    {t(`m_${m}`)}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-slate-500">{t("harvestHint")}</p>
          </div>
        )}
        {type === "farmer" && (
          <Field label={t("agristackId")}><Input value={f.agristackId ?? ""} onChange={(e) => set("agristackId", e.target.value.trim())} /></Field>
        )}
        {type === "farmer" && (
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5 h-5 w-5" checked={!!f.marketingOk} onChange={(e) => set("marketingOk", e.target.checked ? 1 : 0)} />
            <span>{t("marketingOk")}<span className="block text-xs text-slate-500">{t("marketingOkHint")}</span></span>
          </label>
        )}
        <Field label={t("notes")} className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}
