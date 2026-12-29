"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { NoProducts } from "@/components/StartSetup";
import { useApp } from "@/components/AppProvider";
import { ProductPhoto } from "@/components/ProductPhoto";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select, Table } from "@/components/ui";
import { CATALOG, searchCatalog } from "@/lib/catalog";
import { allRows, audit, db, nowIso, stamp } from "@/lib/db";
import { addOpeningStock, batchesWithStock, stockByBatch } from "@/lib/ops";
import { addDays, daysBetween, fmtDate, r2 } from "@/lib/calc";
import { today } from "@/lib/db";
import { matchScore } from "@/lib/search";
import type { Category, Product } from "@/lib/types";

const CATS: Category[] = ["seed", "fertilizer", "pesticide", "bio", "other"];
const UNITS = ["bag", "kg", "g", "ltr", "ml", "btl", "pkt", "nos", "box"];

const blank = (): Omit<Product, "id" | "shopId" | "createdAt" | "updatedAt"> => ({
  name: "",
  nameLocal: "",
  category: "pesticide",
  company: "",
  technical: "",
  code: "",
  hsn: "",
  gstRate: 18,
  mrp: 0,
  saleRate: 0,
  unit: "btl",
  packSize: "",
  reorderLevel: 0,
  batchTracked: 1,
  active: 1,
});

type Filter = "" | "expired" | "near" | "low" | "out" | "nohsn" | "inactive" | "nophoto";
const FILTERS: [Filter, string][] = [
  ["", "filterAll"],
  ["expired", "filterExpired"],
  ["near", "filterNear"],
  ["low", "filterLow"],
  ["out", "filterOut"],
  ["nohsn", "filterNoHsn"],
  ["inactive", "filterInactive"],
];

interface StockInfo {
  qty: number;
  expiredQty: number;
  nearQty: number;
  nearest: string; // nearest expiry among batches in stock
}

/** Per product: stock, expired stock, stock expiring within 90 days, nearest expiry. */
async function stockInfo(): Promise<Map<string, StockInfo>> {
  const td = today();
  const near = addDays(td, 90);
  const [batches, q] = await Promise.all([allRows(db.batches), stockByBatch()]);
  const m = new Map<string, StockInfo>();
  for (const b of batches) {
    if (b.deleted) continue;
    const i = m.get(b.productId) ?? { qty: 0, expiredQty: 0, nearQty: 0, nearest: "" };
    const qty = q.get(b.id) ?? 0;
    i.qty = r2(i.qty + qty);
    if (qty > 0 && b.expiry) {
      if (b.expiry < td) i.expiredQty = r2(i.expiredQty + qty);
      else if (b.expiry <= near) i.nearQty = r2(i.nearQty + qty);
      if (!i.nearest || b.expiry < i.nearest) i.nearest = b.expiry;
    }
    m.set(b.productId, i);
  }
  return m;
}

export default function Page() {
  return (
    <Suspended>
      <ProductsPage />
    </Suspended>
  );
}

function ProductsPage() {
  const { t, can, has, shop } = useApp();
  const router = useRouter();
  // Photos are for the Kisan app: shown only when the shop has it.
  const photos = has("kisanApp") && can("prices");
  const online = useMemo(() => new Set(photos ? (shop.kisanApp?.stockIds ?? []) : []), [photos, shop.kisanApp?.stockIds]);
  const filter = (useSearchParams().get("filter") ?? "") as Filter;
  const setFilter = (f: Filter) => router.replace(f ? `/products/?filter=${f}` : "/products/");
  const [q, setQ] = useState("");
  const [moreFilters, setMoreFilters] = useState(false);
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<Product | "new" | null>(null);
  const [view, setView] = useState<Product | null>(null);
  const products = useLiveQuery(() => db.products.orderBy("name").toArray(), []);
  const info = useLiveQuery(() => stockInfo(), []);
  const td = today();
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of products ?? []) {
      if (p.deleted) continue;
      const i = info?.get(p.id);
      const qty = i?.qty ?? 0;
      if (i?.expiredQty) c.expired = (c.expired ?? 0) + 1;
      if (i?.nearQty) c.near = (c.near ?? 0) + 1;
      if (p.active && qty > 0 && qty <= p.reorderLevel) c.low = (c.low ?? 0) + 1;
      if (p.active && qty <= 0) c.out = (c.out ?? 0) + 1;
      if (p.active && !p.hsn.trim()) c.nohsn = (c.nohsn ?? 0) + 1;
      if (!p.active) c.inactive = (c.inactive ?? 0) + 1;
      if (p.active && !p.photo && online.has(p.id)) c.nophoto = (c.nophoto ?? 0) + 1;
    }
    return c;
  }, [products, info, online]);
  const list = useMemo(() => {
    const s = q.toLowerCase();
    return (products ?? []).filter((p) => {
      if (p.deleted) return false;
      if (cat && p.category !== cat) return false;
      if (s && matchScore(s, [p.name, p.nameLocal, p.company, p.technical, p.code]) === 0) return false;
      const i = info?.get(p.id);
      const qty = i?.qty ?? 0;
      switch (filter) {
        case "expired": return !!i?.expiredQty;
        case "near": return !!i?.nearQty;
        case "low": return p.active && qty > 0 && qty <= p.reorderLevel;
        case "out": return p.active && qty <= 0;
        case "nohsn": return p.active && !p.hsn.trim();
        case "inactive": return !p.active;
        case "nophoto": return !!p.active && !p.photo && online.has(p.id);
        default: return true;
      }
    }).sort((a, b) => (filter === "expired" || filter === "near" ? (info?.get(a.id)?.nearest ?? "9").localeCompare(info?.get(b.id)?.nearest ?? "9") : 0));
  }, [products, q, cat, filter, info, online]);

  return (
    <>
      <PageTitle
        action={
          can("prices") && (
            <div className="flex gap-2">
              <Link href="/catalog/"><Button variant="secondary">{t("readyList")}</Button></Link>
              <Button onClick={() => setEdit("new")}>+ {t("add")}</Button>
            </div>
          )
        }
      >
        {t("products")}
      </PageTitle>
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          {(counts.nophoto || filter === "nophoto" ? [...FILTERS, ["nophoto", "filterNoPhoto"] as [Filter, string]] : FILTERS).map(([f, label]) => (
            <button
              key={f || "all"}
              onClick={() => setFilter(f)}
              // Phone: only the everyday filters, the rest behind "More".
              className={`${!moreFilters && filter !== f && !["", "low", "near", "nophoto"].includes(f) && !(f === "expired" && counts.expired) ? "ph-hide " : ""}rounded-full px-3 py-1.5 text-sm font-medium ${filter === f ? "bg-emerald-700 text-white" : f === "expired" && counts.expired ? "bg-red-50 text-red-700 ring-1 ring-red-200" : "bg-slate-100 text-slate-700"}`}
            >
              {t(label)}
              {f && info && counts[f] ? ` (${counts[f]})` : ""}
            </button>
          ))}
          {!moreFilters && (
            <span className="ph-only">
              <button onClick={() => setMoreFilters(true)} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700">{t("moreFilters")} ▾</button>
            </span>
          )}
        </div>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_200px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={cat} onChange={(e) => setCat(e.target.value)} className={moreFilters || cat ? "" : "ph-hide"}>
            <option value="">{t("all")}</option>
            {CATS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </Select>
        </div>
        <NoProducts className="mb-3" />
        {list.length === 0 ? (
          (products ?? []).some((p) => !p.deleted) && <Empty>{t("noData")}</Empty>
        ) : (
          <>
          <div className="ph-only">
            <div className="divide-y divide-slate-100">
              {list.map((p) => {
                const i = info?.get(p.id);
                const s = i?.qty ?? 0;
                const left = i?.nearest ? daysBetween(td, i.nearest) : null;
                return (
                  <div key={p.id} className={`flex items-center gap-3 py-3 ${p.active ? "" : "opacity-50"}`}>
                    {photos && <ProductPhoto product={p} size={44} />}
                    <button className="min-w-0 flex-1 text-left" onClick={() => setView(p)}>
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="text-xs text-slate-500">
                        <span className={s <= p.reorderLevel ? "font-semibold text-red-700" : ""}>{t("stock")} {s} {p.unit}</span>
                        {left !== null && left < 0 && <> · <span className="text-red-700">{t("expired")}</span></>}
                        {left !== null && left >= 0 && left <= 90 && <> · <span className="text-amber-700">{left} {t("days")}</span></>}
                      </div>
                    </button>
                    <div className="text-right">
                      <div className="font-semibold">₹{p.saleRate}</div>
                      {can("prices") && <button className="text-xs text-emerald-800 underline" onClick={() => setEdit(p)}>{t("edit")}</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="ph-hide">
          <Table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{t("company")}</th>
                <th>{t("category")}</th>
                <th className="text-right">{t("saleRate")}</th>
                <th className="text-right">{t("gst")}</th>
                <th className="text-right">{t("stock")}</th>
                <th>{t("nearestExpiry")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const i = info?.get(p.id);
                const s = i?.qty ?? 0;
                const left = i?.nearest ? daysBetween(td, i.nearest) : null;
                return (
                  <tr key={p.id} className={p.active ? "" : "opacity-50"}>
                    <td>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-slate-500">{[p.nameLocal, p.technical, p.packSize].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td>{p.company}</td>
                    <td>{t(p.category)}</td>
                    <td className="text-right">₹{p.saleRate}</td>
                    <td className="text-right">{p.gstRate}%</td>
                    <td className="text-right">
                      {s <= p.reorderLevel ? <Badge tone="red">{s} {p.unit}</Badge> : `${s} ${p.unit}`}
                    </td>
                    <td className="whitespace-nowrap">
                      {i?.nearest ? (
                        <>
                          {fmtDate(i.nearest)}{" "}
                          {left !== null && left < 0 ? (
                            <Badge tone="red">{t("expired")}{i.expiredQty ? ` · ${i.expiredQty}` : ""}</Badge>
                          ) : left !== null && left <= 90 ? (
                            <Badge tone="amber">{left} {t("days")}</Badge>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <button className="px-2 text-emerald-800 underline" onClick={() => setView(p)}>{t("batch")}</button>
                      {can("prices") && <button className="px-2 text-emerald-800 underline" onClick={() => setEdit(p)}>{t("edit")}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          </div>
          </>
        )}
      </Card>
      {edit && <ProductForm product={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {view && <BatchView product={view} onClose={() => setView(null)} />}
    </>
  );
}

function ProductForm({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const { t, ctx, has } = useApp();
  // The photo is saved on its own as soon as it is taken, so show it live.
  const now = useLiveQuery(() => (product ? db.products.get(product.id) : undefined), [product?.id]);
  const [f, setF] = useState(product ?? blank());
  const [open, setOpen] = useState({ batchNo: "", expiry: "", qty: 0, rate: 0 });
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  // Suggestions from the ready list while typing a new product (hidden once a suggestion is picked).
  const sugg = f.name.trim().length >= 2 && !CATALOG.some((c) => c.name === f.name) ? searchCatalog(f.name, 6) : [];
  const save = async () => {
    if (!f.name.trim()) return setErr(t("enterProductName"));
    if (f.saleRate > f.mrp && f.mrp > 0) return setErr(t("aboveMrp"));
    if (product) {
      const { photo: _photo, ...rest } = f;
      void _photo;
      await db.products.update(product.id, { ...rest, updatedAt: nowIso() });
      await audit(ctx.shopId, ctx.user, "products", product.id, "update", f.name);
    } else {
      const p = stamp(ctx.shopId, ctx.user, { ...f, saleRate: f.saleRate || f.mrp });
      await db.products.add(p);
      await audit(ctx.shopId, ctx.user, "products", p.id, "create", f.name);
      if (open.qty > 0) await addOpeningStock(ctx, p.id, open.batchNo, open.expiry, open.qty, open.rate, f.mrp);
    }
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={product ? t("edit") : `${t("add")} ${t("products")}`} wide>
      {now && has("kisanApp") && <div className="mb-3"><ProductPhoto product={now} size={72} withLinks /></div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")}>
          <Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} />
          {!product && sugg.length > 0 && (
            <div className="mt-1 rounded-lg border border-slate-200 bg-white text-sm shadow-sm">
              <div className="px-3 pt-2 text-xs font-semibold text-slate-500">{t("fromReadyList")}</div>
              {sugg.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className="block w-full px-3 py-2 text-left hover:bg-emerald-50"
                  onClick={() =>
                    setF({ ...f, name: c.name, category: c.category, company: c.company, technical: c.technical, hsn: c.hsn, gstRate: c.gstRate, unit: c.unit, packSize: c.packSize })
                  }
                >
                  <span className="font-semibold">{c.name}</span>
                  <span className="text-slate-500"> · {[c.company, c.technical].filter(Boolean).join(" · ")}</span>
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field label={t("localName")}><Input value={f.nameLocal} onChange={(e) => set("nameLocal", e.target.value)} /></Field>
        <Field label={t("category")}>
          <Select
            value={f.category}
            onChange={(e) => {
              const c = e.target.value as Category;
              const gst = c === "fertilizer" || c === "bio" ? 5 : c === "seed" ? 0 : 18;
              setF({ ...f, category: c, gstRate: gst, unit: c === "fertilizer" ? "bag" : c === "seed" ? "pkt" : f.unit });
            }}
          >
            {CATS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </Select>
        </Field>
        <Field label={t("company")}><Input value={f.company} onChange={(e) => set("company", e.target.value)} /></Field>
        <Field label={t("technical")}><Input value={f.technical} onChange={(e) => set("technical", e.target.value)} /></Field>
        <Field label={t("code")}><Input value={f.code} onChange={(e) => set("code", e.target.value)} /></Field>
        <Field label={t("packSize")}><Input placeholder="250 ml, 50 kg…" value={f.packSize} onChange={(e) => set("packSize", e.target.value)} /></Field>
        <Field label={t("unit")}>
          <Select value={f.unit} onChange={(e) => set("unit", e.target.value)}>
            {UNITS.map((u) => <option key={u}>{u}</option>)}
          </Select>
        </Field>
        <Field label={t("hsn")}><Input value={f.hsn} onChange={(e) => set("hsn", e.target.value)} /></Field>
        <Field label={t("gst")}>
          <Select value={f.gstRate} onChange={(e) => set("gstRate", Number(e.target.value))}>
            {[0, 5, 12, 18, 28].map((g) => <option key={g} value={g}>{g}%</option>)}
          </Select>
        </Field>
        <Field label={t("mrp")}><NumInput value={f.mrp} onChange={(n) => set("mrp", n)} /></Field>
        <Field label={t("saleRate")}><NumInput value={f.saleRate} onChange={(n) => set("saleRate", n)} /></Field>
        <Field label={t("reorderLevel")}><NumInput value={f.reorderLevel} onChange={(n) => set("reorderLevel", n)} /></Field>
        <Field label={t("batch")}>
          <Select value={f.batchTracked} onChange={(e) => set("batchTracked", Number(e.target.value) as 0 | 1)}>
            <option value={1}>{t("batchExpiry")}</option>
            <option value={0}>{t("noBatch")}</option>
          </Select>
        </Field>
        {product && (
          <Field label={t("status")}>
            <Select value={f.active} onChange={(e) => set("active", Number(e.target.value) as 0 | 1)}>
              <option value={1}>{t("active")}</option>
              <option value={0}>{t("inactive")}</option>
            </Select>
          </Field>
        )}
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input id="scarce-tick" type="checkbox" className="mt-0.5 h-5 w-5" checked={!!f.scarce} onChange={(e) => set("scarce", e.target.checked ? 1 : 0)} />
          <span>{t("scarceTick")}<span className="block text-xs text-slate-500">{t("scarceHint")}</span></span>
        </label>
      </div>
      {!product && (
        <div className="mt-4 rounded-lg bg-slate-50 p-3">
          <div className="mb-2 text-sm font-semibold">{t("openingStock")}</div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={t("batch")}><Input value={open.batchNo} onChange={(e) => setOpen({ ...open, batchNo: e.target.value })} /></Field>
            <Field label={t("expiry")}><Input type="date" value={open.expiry} onChange={(e) => setOpen({ ...open, expiry: e.target.value })} /></Field>
            <Field label={t("qty")}><NumInput value={open.qty} onChange={(n) => setOpen({ ...open, qty: n })} /></Field>
            <Field label={t("purchaseRate")}><NumInput value={open.rate} onChange={(n) => setOpen({ ...open, rate: n })} /></Field>
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t("gstNote")}</p>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}

function BatchView({ product, onClose }: { product: Product; onClose: () => void }) {
  const { t, ctx, can } = useApp();
  const batches = useLiveQuery(() => batchesWithStock(product.id), [product.id]);
  const [add, setAdd] = useState({ batchNo: "", expiry: "", qty: 0, rate: 0 });
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Modal open onClose={onClose} title={`${product.name} — ${t("batch")}`} wide>
      {(batches ?? []).length === 0 ? (
        <Empty>{t("noData")}</Empty>
      ) : (
        <Table>
          <thead>
            <tr>
              <th>{t("batch")}</th>
              <th>{t("expiry")}</th>
              {can("seeCost") && <th className="text-right">{t("purchaseRate")}</th>}
              <th className="text-right">{t("qty")}</th>
            </tr>
          </thead>
          <tbody>
            {batches!.map((b) => (
              <tr key={b.id}>
                <td>{b.batchNo}</td>
                <td>
                  {fmtDate(b.expiry)} {b.expiry && b.expiry < today && <Badge tone="red">{t("expired")}</Badge>}
                </td>
                {can("seeCost") && <td className="text-right">₹{b.purchaseRate}</td>}
                <td className="text-right">{b.qty}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {can("prices") && (
        <div className="mt-4 rounded-lg bg-slate-50 p-3">
          <div className="mb-2 text-sm font-semibold">{t("openingStock")}</div>
          <div className="grid gap-3 sm:grid-cols-5">
            <Field label={t("batch")}><Input value={add.batchNo} onChange={(e) => setAdd({ ...add, batchNo: e.target.value })} /></Field>
            <Field label={t("expiry")}><Input type="date" value={add.expiry} onChange={(e) => setAdd({ ...add, expiry: e.target.value })} /></Field>
            <Field label={t("qty")}><NumInput value={add.qty} onChange={(n) => setAdd({ ...add, qty: n })} /></Field>
            <Field label={t("purchaseRate")}><NumInput value={add.rate} onChange={(n) => setAdd({ ...add, rate: n })} /></Field>
            <div className="flex items-end">
              <Button
                className="w-full"
                disabled={add.qty <= 0}
                onClick={async () => {
                  await addOpeningStock(ctx, product.id, add.batchNo, add.expiry, add.qty, add.rate, product.mrp);
                  setAdd({ batchNo: "", expiry: "", qty: 0, rate: 0 });
                }}
              >
                {t("add")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
