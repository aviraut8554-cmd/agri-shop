"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Empty, Field, Input, Modal, PageTitle, Select, Table } from "@/components/ui";
import { fmtDate } from "@/lib/calc";
import { supa } from "@/lib/cloud";
import { normalPlan } from "@/lib/plans";
import { downloadText } from "@/lib/exports";

interface AdminShop {
  id: string;
  name: string;
  owner_email: string;
  plan: string;
  active: boolean;
  trial_ends_at: string;
  paid_until: string | null;
  support_access: boolean;
  contact_note: string;
  created_at: string;
  records: number;
  last_activity: string | null;
  members: number;
}

function status(s: AdminShop): { label: string; tone: "green" | "amber" | "red" | "slate" } {
  if (!s.active) return { label: "off", tone: "slate" };
  const td = new Date().toISOString().slice(0, 10);
  const end = s.plan === "trial" ? s.trial_ends_at.slice(0, 10) : s.paid_until ?? "";
  if (end && end < td) return { label: "ended", tone: "red" };
  if (end) {
    const days = Math.round((Date.parse(end) - Date.parse(td)) / 86400000);
    if (days <= 7) return { label: `${days}d`, tone: "amber" };
  }
  return { label: "ok", tone: "green" };
}

export default function AdminPage() {
  const { t, isAdmin } = useApp();
  const [list, setList] = useState<AdminShop[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<AdminShop | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => {
    if (!isAdmin) return;
    let live = true;
    supa()
      .rpc("admin_list_shops")
      .then(({ data, error }) => {
        if (!live) return;
        setErr(error ? error.message : "");
        if (!error) setList(data as AdminShop[]);
      });
    return () => {
      live = false;
    };
  }, [isAdmin, tick]);
  if (!isAdmin) return <Empty>{t("ownerOnly")}</Empty>;
  const rows = (list ?? []).filter((s) => !q || `${s.name} ${s.owner_email}`.toLowerCase().includes(q.toLowerCase()));
  const count = (f: (s: AdminShop) => boolean) => (list ?? []).filter(f).length;
  const downloadData = async (s: AdminShop) => {
    const out: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supa().from("records").select("table_name, id, data").eq("shop_id", s.id).range(from, from + 999);
      if (error) return alert(error.message);
      out.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    downloadText(JSON.stringify({ shop: s.name, at: new Date().toISOString(), records: out }), `support-${s.name}-${new Date().toISOString().slice(0, 10)}.json`);
  };
  return (
    <>
      <PageTitle action={<Button variant="secondary" onClick={load}>{t("refresh")}</Button>}>{t("admin")}</PageTitle>
      <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card><div className="text-xs uppercase text-slate-500">{t("shops")}</div><div className="text-2xl font-bold">{list?.length ?? "…"}</div></Card>
        <Card><div className="text-xs uppercase text-slate-500">{t("plan_trial")}</div><div className="text-2xl font-bold">{count((s) => s.plan === "trial")}</div></Card>
        <Card><div className="text-xs uppercase text-slate-500">{t("paidShops")}</div><div className="text-2xl font-bold">{count((s) => s.plan !== "trial")}</div></Card>
        <Card><div className="text-xs uppercase text-slate-500">{t("endingSoon")}</div><div className="text-2xl font-bold text-amber-700">{count((s) => ["amber", "red"].includes(status(s).tone))}</div></Card>
      </div>
      <Card>
        <Input className="mb-3" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
        {err && <p className="mb-2 text-sm text-red-600">{err}</p>}
        {!rows.length ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>{t("shop")}</th><th>{t("plan")}</th><th>{t("validTill")}</th><th className="text-right">{t("records")}</th><th>{t("lastActivity")}</th><th></th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const st = status(s);
                return (
                  <tr key={s.id}>
                    <td>
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-slate-500">{s.owner_email} · {s.members} {t("users")} · {fmtDate(s.created_at.slice(0, 10))}</div>
                    </td>
                    <td>{t("plan_" + normalPlan(s.plan))} <Badge tone={st.tone}>{st.label}</Badge></td>
                    <td>{s.plan === "trial" ? fmtDate(s.trial_ends_at.slice(0, 10)) : s.paid_until ? fmtDate(s.paid_until) : t("noEnd")}</td>
                    <td className="text-right">{s.records}</td>
                    <td>{s.last_activity ? new Date(s.last_activity).toLocaleString("en-IN") : "—"}</td>
                    <td className="whitespace-nowrap text-right">
                      <button className="text-emerald-800 underline" onClick={() => setEdit(s)}>{t("edit")}</button>
                      {s.support_access && <button className="ml-3 text-sky-800 underline" onClick={() => downloadData(s)}>{t("supportData")}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <p className="mt-2 text-xs text-slate-500">{t("adminHint")}</p>
      </Card>
      {edit && <EditShop shop={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function EditShop({ shop, onClose, onSaved }: { shop: AdminShop; onClose: () => void; onSaved: () => void }) {
  const { t } = useApp();
  const [plan, setPlan] = useState(normalPlan(shop.plan));
  const [active, setActive] = useState(shop.active);
  const [trialEnds, setTrialEnds] = useState(shop.trial_ends_at.slice(0, 10));
  const [paidUntil, setPaidUntil] = useState(shop.paid_until ?? "");
  const [note, setNote] = useState(shop.contact_note);
  const [err, setErr] = useState("");
  const addMonths = (n: number) => {
    const base = paidUntil && paidUntil > new Date().toISOString().slice(0, 10) ? new Date(paidUntil) : new Date();
    base.setMonth(base.getMonth() + n);
    setPaidUntil(base.toISOString().slice(0, 10));
    if (plan === "trial") setPlan("starter");
  };
  const save = async () => {
    setErr("");
    const { error } = await supa().rpc("admin_update_shop", {
      p_id: shop.id,
      p_plan: plan,
      p_active: active,
      p_trial_ends_at: new Date(`${trialEnds}T23:59:59+05:30`).toISOString(),
      p_paid_until: paidUntil || null,
      p_note: note,
    });
    if (error) setErr(error.message);
    else onSaved();
  };
  return (
    <Modal open onClose={onClose} title={shop.name}>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("plan")}>
            <Select value={plan} onChange={(e) => setPlan(e.target.value)}>
              <option value="trial">{t("plan_trial")}</option>
              <option value="starter">{t("plan_starter")}</option>
              <option value="pro">{t("plan_pro")}</option>
              <option value="promax">{t("plan_promax")}</option>
            </Select>
          </Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={active} onChange={(e) => setActive(e.target.checked)} />{t("shopActive")}</label>
          <Field label={t("trialEnds")}><Input type="date" value={trialEnds} onChange={(e) => setTrialEnds(e.target.value)} /></Field>
          <Field label={t("paidUntil")}><Input type="date" value={paidUntil} onChange={(e) => setPaidUntil(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          {[1, 3, 6, 12].map((n) => <Button key={n} variant="secondary" onClick={() => addMonths(n)}>+{n} {t("months")}</Button>)}
          <Button variant="ghost" onClick={() => setPaidUntil("")}>{t("noEnd")}</Button>
        </div>
        <Field label={t("noteForShop")}><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Renew: call 98xxxxxxxx" /></Field>
        <p className="text-xs text-slate-500">{t("paidUntilHint")}</p>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}
