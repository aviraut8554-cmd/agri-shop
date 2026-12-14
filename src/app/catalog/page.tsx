"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Input, PageTitle, Select } from "@/components/ui";
import { CATALOG, KINDS, type CatalogItem, type Kind } from "@/lib/catalog";
import { audit, db, stamp } from "@/lib/db";

/** Pick products from the ready list: search, filter, tick packs, add in one go. */
export default function CatalogPage() {
  const { t, ctx, can } = useApp();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"" | Kind>("");
  const [company, setCompany] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const have = useLiveQuery(async () => new Set((await db.products.toArray()).filter((p) => !p.deleted).map((p) => p.name.trim().toLowerCase())), []);
  const companies = useMemo(() => [...new Set(CATALOG.map((c) => c.company).filter(Boolean))].sort(), []);

  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = CATALOG.filter(
      (c) =>
        (!kind || c.kind === kind) &&
        (!company || c.company === company) &&
        words.every((w) => `${c.name} ${c.technical} ${c.company}`.toLowerCase().includes(w)),
    );
    const m = new Map<string, CatalogItem[]>();
    for (const c of list) m.set(c.brand, [...(m.get(c.brand) ?? []), c]);
    return [...m.values()];
  }, [q, kind, company]);

  if (!can("prices")) return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  const isHave = (c: CatalogItem) => !!have?.has(c.name.toLowerCase());
  const toggle = (key: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const pickAllShown = () => setPicked((s) => new Set([...s, ...groups.flat().filter((c) => !isHave(c)).map((c) => c.key)]));

  const add = async () => {
    setBusy(true);
    setMsg("");
    try {
      let n = 0;
      for (const c of CATALOG) {
        if (!picked.has(c.key) || isHave(c)) continue;
        await db.products.add(
          stamp(ctx.shopId, ctx.user, {
            name: c.name, nameLocal: "", category: c.category, company: c.company, technical: c.technical, code: "", hsn: c.hsn, gstRate: c.gstRate,
            mrp: 0, saleRate: 0, unit: c.unit, packSize: c.packSize, reorderLevel: 0, batchTracked: 1 as const, active: 1 as const,
          }),
        );
        n++;
      }
      await audit(ctx.shopId, ctx.user, "products", "", "create", `ready list: ${n} products`);
      setPicked(new Set());
      setMsg(t("catalogAdded").replace("{n}", String(n)));
    } catch (e) {
      setMsg(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle action={<Link href="/products/"><Button variant="secondary">{t("products")}</Button></Link>}>{t("readyList")}</PageTitle>
      <Card className="mb-3">
        <p className="text-sm text-slate-600">{t("readyLead").replace("{n}", String(CATALOG.length))}</p>
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">⚠ {t("catalogGstWarn")}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_14rem]">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("readySearch")} aria-label={t("readySearch")} />
          <Select value={company} onChange={(e) => setCompany(e.target.value)} aria-label={t("company")}>
            <option value="">{t("allCompanies")}</option>
            {companies.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(["", ...KINDS] as ("" | Kind)[]).map((k) => (
            <button
              key={k || "all"}
              onClick={() => setKind(k)}
              className={`min-h-[36px] rounded-full px-3 text-sm font-semibold ${kind === k ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white"}`}
            >
              {k ? t("kind_" + k) : t("all")}
            </button>
          ))}
        </div>
      </Card>

      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="text-slate-600">{t("readyShown").replace("{n}", String(groups.flat().length))}</span>
        {groups.length > 0 && <button className="font-semibold text-emerald-800 underline" onClick={pickAllShown}>{t("pickAllShown")}</button>}
      </div>
      <div className="flex flex-col gap-2">
        {groups.map((g) => (
          <div key={g[0].brand} className="rounded-2xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <div className="font-semibold">{g[0].brand}</div>
              <div className="text-xs text-slate-500">{[g[0].company, t("kind_" + g[0].kind), `GST ${g[0].gstRate}%`].filter(Boolean).join(" · ")}</div>
            </div>
            {g[0].technical !== g[0].brand && <div className="text-sm text-slate-600">{g[0].technical}</div>}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {g.map((c) =>
                isHave(c) ? (
                  <span key={c.key} className="flex min-h-[36px] items-center rounded-lg bg-slate-100 px-3 text-sm text-slate-500">✓ {c.packSize}</span>
                ) : (
                  <label key={c.key} className={`flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${picked.has(c.key) ? "border-emerald-600 bg-emerald-50 font-semibold" : "border-slate-300"}`}>
                    <input type="checkbox" className="h-4 w-4" checked={picked.has(c.key)} onChange={() => toggle(c.key)} />
                    {c.packSize}
                  </label>
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="h-24" />
      <div className="fixed inset-x-0 bottom-[60px] z-30 border-t border-slate-200 bg-white px-3 py-2 lg:bottom-0 lg:left-52">
        {msg && (
          <p className="mb-1 text-sm">
            {msg} <Link href="/products/" className="font-semibold text-emerald-800 underline">{t("fillPrices")}</Link>
          </p>
        )}
        <Button className="w-full sm:w-auto" disabled={busy || picked.size === 0} onClick={add}>
          {picked.size ? t("addSelected").replace("{n}", String(picked.size)) : t("addSelectedNone")}
        </Button>
      </div>
    </>
  );
}
