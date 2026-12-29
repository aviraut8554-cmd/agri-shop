"use client";

// Online shop products (PC): what farmers see and buy in the Kisan app, with photo, rate and stock.
// Every change here is saved at once.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { ProductPhoto } from "@/components/ProductPhoto";
import { Button, Card, Empty, Input, Modal, PageTitle, Table } from "@/components/ui";
import { money } from "@/lib/calc";
import { audit, db, nowIso, today } from "@/lib/db";
import { batchesWithStock } from "@/lib/ops";
import { matchScore } from "@/lib/search";
import type { Product } from "@/lib/types";

type Filter = "all" | "norate" | "nophoto" | "stock";
const rateOf = (p: Product) => p.saleRate || p.mrp;

export default function OnlineProducts() {
  const { t, has, member, shop, ctx } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const app = shop.kisanApp;
  const idKey = (app?.stockIds ?? []).join(",");
  const rows = useLiveQuery(async () => {
    const td = today();
    const out: { p: Product; qty: number }[] = [];
    for (const p of await db.products.bulkGet(idKey ? idKey.split(",") : [])) {
      if (!p || p.deleted || p.active === 0) continue;
      const stock = await batchesWithStock(p.id);
      out.push({ p, qty: stock.filter((b) => b.qty > 0 && (!b.expiry || b.expiry >= td)).reduce((s, b) => s + b.qty, 0) });
    }
    return out.sort((a, b) => Number(b.qty > 0) - Number(a.qty > 0) || a.p.name.localeCompare(b.p.name));
  }, [idKey]);

  if (member.role === "staff" || !has("kisanApp")) return <Card><p className="py-4 text-center text-slate-600">{t(member.role === "staff" ? "ownerOnly" : "kcPlanOnly")}</p></Card>;
  const owner = member.role === "owner";
  const setIds = async (ids: string[]) => {
    const now = (await db.shops.get(shop.id))?.kisanApp ?? {};
    await db.shops.update(shop.id, { kisanApp: { ...now, stockIds: ids }, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "shops", shop.id, "update", "Online shop products");
  };
  const is: Record<Filter, (r: { p: Product; qty: number }) => boolean> = {
    all: () => true,
    norate: (r) => !rateOf(r.p),
    nophoto: (r) => !r.p.photo,
    stock: (r) => r.qty > 0,
  };
  const list = (rows ?? []).filter((r) => is[filter](r) && (!q.trim() || matchScore(q, [r.p.name, r.p.nameLocal, r.p.company, r.p.technical]) > 0));
  const chip = (f: Filter, label: string, warn = false) => {
    const n = (rows ?? []).filter(is[f]).length;
    return (
      <button key={f} id={`os-${f}`} onClick={() => setFilter(f)} className={`min-h-[40px] rounded-full px-4 text-sm font-semibold ${filter === f ? "bg-emerald-700 text-white" : warn && n ? "border border-orange-600 bg-orange-50 text-orange-900" : "border border-slate-300 bg-white"}`}>
        {t(label)} {n}
      </button>
    );
  };
  return (
    <>
      <PageTitle action={owner ? <Button id="os-add" onClick={() => setAdding(true)}>{t("osAdd")}</Button> : undefined}>{t("osTitle")}</PageTitle>
      <p className="-mt-3 mb-4 text-sm text-slate-500">{t("osLead")}</p>
      {!app?.takeOrders && <p className="mb-3 rounded-[12px] bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">{t("osOff")} <Link className="font-semibold underline" href="/kisan/">{t("kisanApp")}</Link></p>}
      {!owner && <p className="mb-3 text-sm text-slate-600">{t("kcOnlyOwner")}</p>}
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {chip("all", "osAll")}
          {chip("norate", "osNoRate", true)}
          {chip("nophoto", "osNoPhoto")}
          {chip("stock", "osInStock")}
          <div className="ml-auto w-full max-w-[260px]"><Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        {rows && list.length === 0 ? (
          <Empty>{t(rows.length ? "noData" : "osNone")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("osPhoto")}</th>
                <th>{t("name")}</th>
                <th className="text-right">{t("mrp")}</th>
                <th>{t("osRate")}</th>
                <th>{t("stock")}</th>
                <th>{t("osState")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ p, qty }) => (
                <tr key={p.id} id={`os-row-${p.id}`}>
                  <td><ProductPhoto product={p} withLinks={!!p.photo} /></td>
                  <td><div className="font-semibold">{p.name}</div><div className="text-xs text-slate-500">{[p.company, p.nameLocal].filter(Boolean).join(" · ")}</div></td>
                  <td className="whitespace-nowrap text-right">{p.mrp ? money(p.mrp) : "—"}</td>
                  <td><RateCell key={`${p.id}:${p.saleRate}`} p={p} disabled={!owner} /></td>
                  <td className="whitespace-nowrap">{qty > 0 ? `${qty} ${p.unit}` : <span className="font-semibold text-orange-800">{t("filterOut")}</span>}</td>
                  <td className="text-sm">
                    {qty <= 0 ? <span className="text-slate-600">{t("osShowsOut")}</span> : !rateOf(p) ? <span className="text-orange-900">{t("osAskRate")}</span> : <span className="font-semibold text-emerald-800">{t(app?.takeOrders ? "osCanBuy" : "osCanSee")}</span>}
                  </td>
                  <td className="text-right">{owner && <Button variant="ghost" aria-label={`${t("osTake")}: ${p.name}`} onClick={() => setIds((app?.stockIds ?? []).filter((x) => x !== p.id))}>{t("osTake")}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <p className="mt-3 text-sm text-slate-500">{t("osFoot")}</p>
      </Card>
      {adding && <AddProducts have={new Set(app?.stockIds ?? [])} onClose={() => setAdding(false)} onAdd={async (ids) => { await setIds([...(app?.stockIds ?? []), ...ids]); setAdding(false); }} />}
    </>
  );
}

/** The product's own sale rate (the same one the bill uses), saved when leaving the box or pressing Enter. */
function RateCell({ p, disabled }: { p: Product; disabled: boolean }) {
  const { t, ctx } = useApp();
  const [v, setV] = useState(p.saleRate ? String(p.saleRate) : "");
  const [err, setErr] = useState("");
  const save = async () => {
    const n = Math.round(Number(v || 0) * 100) / 100;
    if (n === p.saleRate) return setErr("");
    if (!(n >= 0)) return;
    if (p.mrp > 0 && n > p.mrp) return setErr(t("aboveMrp"));
    setErr("");
    await db.products.update(p.id, { saleRate: n, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "products", p.id, "update", `${p.name}: rate ${p.saleRate} → ${n}`);
  };
  return (
    <div className="w-[130px]">
      <Input
        inputMode="decimal"
        aria-label={`${t("osRate")}: ${p.name}`}
        placeholder={t("osSetRate")}
        value={v}
        disabled={disabled}
        onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ""))}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={rateOf(p) ? "text-right font-semibold" : "border-orange-600 bg-orange-50"}
      />
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

function AddProducts({ have, onClose, onAdd }: { have: Set<string>; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const all = useLiveQuery(async () => (await db.products.orderBy("name").toArray()).filter((p) => !p.deleted && p.active !== 0), []);
  const list = useMemo(() => (all ?? []).filter((p) => !have.has(p.id) && (!q.trim() || matchScore(q, [p.name, p.nameLocal, p.company, p.technical]) > 0)), [all, have, q]);
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  return (
    <Modal open onClose={onClose} title={t("osAdd")}>
      <Input autoFocus id="os-search" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-2 max-h-[46vh] overflow-y-auto rounded-[10px] border border-slate-200">
        {list.map((p) => (
          <label key={p.id} className="flex min-h-[44px] items-center gap-3 border-b border-slate-100 px-3 py-1.5 text-[15px] last:border-0">
            <input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
            <span className="min-w-0 flex-1">{p.name}<span className="text-xs text-slate-500"> {p.company}</span></span>
            <span className="text-sm text-slate-600">{rateOf(p) ? money(rateOf(p)) : t("osNoRate")}</span>
          </label>
        ))}
        {list.length === 0 && <Empty>{t("noData")}</Empty>}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        <Button id="os-add-save" disabled={!picked.size} onClick={() => onAdd([...picked])}>{t("osAddN").replace("{n}", String(picked.size))}</Button>
      </div>
    </Modal>
  );
}
