"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select, Table } from "@/components/ui";
import { audit, db, nowIso, stamp } from "@/lib/db";
import { addOpeningStock, batchesWithStock, stockByProduct } from "@/lib/ops";
import { fmtDate } from "@/lib/calc";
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

export default function ProductsPage() {
  const { t, can } = useApp();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [edit, setEdit] = useState<Product | "new" | null>(null);
  const [view, setView] = useState<Product | null>(null);
  const products = useLiveQuery(() => db.products.orderBy("name").toArray(), []);
  const stock = useLiveQuery(() => stockByProduct(), []);
  const list = useMemo(() => {
    const s = q.toLowerCase();
    return (products ?? []).filter(
      (p) =>
        !p.deleted &&
        (!cat || p.category === cat) &&
        (!s || [p.name, p.nameLocal, p.company, p.technical, p.code].some((f) => f.toLowerCase().includes(s))),
    );
  }, [products, q, cat]);

  return (
    <>
      <PageTitle action={can("prices") && <Button onClick={() => setEdit("new")}>+ {t("add")}</Button>}>{t("products")}</PageTitle>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_200px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">{t("all")}</option>
            {CATS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
          </Select>
        </div>
        {list.length === 0 ? (
          <Empty>{t("noData")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{t("company")}</th>
                <th>{t("category")}</th>
                <th className="text-right">{t("saleRate")}</th>
                <th className="text-right">{t("gst")}</th>
                <th className="text-right">{t("stock")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const s = stock?.get(p.id) ?? 0;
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
                    <td className="whitespace-nowrap text-right">
                      <button className="px-2 text-emerald-800 underline" onClick={() => setView(p)}>{t("batch")}</button>
                      {can("prices") && <button className="px-2 text-emerald-800 underline" onClick={() => setEdit(p)}>{t("edit")}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {edit && <ProductForm product={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {view && <BatchView product={view} onClose={() => setView(null)} />}
    </>
  );
}

function ProductForm({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const { t, ctx } = useApp();
  const [f, setF] = useState(product ?? blank());
  const [open, setOpen] = useState({ batchNo: "", expiry: "", qty: 0, rate: 0 });
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const save = async () => {
    if (!f.name.trim()) return setErr(t("name"));
    if (f.saleRate > f.mrp && f.mrp > 0) return setErr(t("aboveMrp"));
    if (product) {
      await db.products.update(product.id, { ...f, updatedAt: nowIso() });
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
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")}><Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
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
            <option value={1}>Batch + expiry</option>
            <option value={0}>No batch</option>
          </Select>
        </Field>
        {product && (
          <Field label="Status">
            <Select value={f.active} onChange={(e) => set("active", Number(e.target.value) as 0 | 1)}>
              <option value={1}>Active</option>
              <option value={0}>Inactive</option>
            </Select>
          </Field>
        )}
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
      <p className="mt-3 text-xs text-slate-500">GST rates change; confirm each product&apos;s rate with your CA.</p>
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
