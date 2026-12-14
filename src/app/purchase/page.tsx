"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useApp } from "@/components/AppProvider";
import { PartySearch, ProductSearch } from "@/components/pickers";
import { NoProducts } from "@/components/StartSetup";
import { useScreen } from "@/components/Screen";
import { Button, Card, Field, Input, NumInput, PageTitle, Select } from "@/components/ui";
import { addDays, calcPurchaseLine, fmtDate, money, totals } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { savePurchase, type PurchaseLineInput } from "@/lib/ops";
import { markOrderReceived } from "@/lib/ops2";
import type { Party, Product, Purchase } from "@/lib/types";

interface Row {
  key: string;
  product: Product;
  line: PurchaseLineInput;
}

/** Batch number is needed for batch-tracked items; expiry is required by law
 * for seeds, pesticides and bio products, optional for fertilizers. */
const needsBatch = (r: Row) => !!r.product.batchTracked;
const needsExpiry = (r: Row) => !!r.product.batchTracked && ["seed", "pesticide", "bio"].includes(r.product.category);

export default function Page() {
  return (
    <Suspended>
      <PurchasePage />
    </Suspended>
  );
}

function PurchasePage() {
  const { t, ctx, shop, can } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const editId = params.get("edit");
  const poId = params.get("po");
  const [poRef, setPoRef] = useState<string>("");
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [supplier, setSupplier] = useState<Party | null>(null);
  const [billNo, setBillNo] = useState("");
  const [date, setDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [paperTotal, setPaperTotal] = useState(0);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [moreFields, setMoreFields] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const [changeSupplier, setChangeSupplier] = useState(false);

  useEffect(() => {
    if (!editId) return;
    (async () => {
      const p = await db.purchases.get(editId);
      if (!p) return;
      const sup = (await db.parties.get(p.supplierId)) ?? null;
      const loaded: Row[] = [];
      for (const li of p.items) {
        const product = await db.products.get(li.productId);
        if (!product) continue;
        const b = await db.batches.get(li.batchId);
        loaded.push({ key: crypto.randomUUID(), product, line: { ...li, mrp: b?.mrp || product.mrp, mfgDate: b?.mfgDate ?? "" } });
      }
      setEditing(p);
      setSupplier(sup);
      setBillNo(p.billNo);
      setDate(p.date);
      setDueDate(p.dueDate);
      setRows(loaded);
      setPaperTotal(p.total);
    })();
  }, [editId]);

  // Receive a purchase order: supplier and items come from the order.
  useEffect(() => {
    if (!poId) return;
    (async () => {
      const po = await db.purchaseOrders.get(poId);
      if (!po || po.status !== "open") return;
      const sup = (await db.parties.get(po.supplierId)) ?? null;
      const loaded: Row[] = [];
      for (const li of po.items) {
        const product = await db.products.get(li.productId);
        if (!product) continue;
        const line = calcPurchaseLine({
          productId: product.id, batchId: "", name: product.name, hsn: product.hsn, batchNo: "", expiry: "", unit: product.unit,
          qty: li.qty, freeQty: 0, rate: li.rate, discountPct: 0, gstRate: product.gstRate, taxable: 0, tax: 0, amount: 0,
        });
        loaded.push({ key: crypto.randomUUID(), product, line: { ...line, mrp: product.mrp, mfgDate: "" } });
      }
      setPoRef(po.id);
      if (sup) {
        setSupplier(sup);
        setDueDate(addDays(today(), sup.creditDays || 0));
      }
      setRows(loaded);
    })();
  }, [poId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F9") {
        e.preventDefault();
        document.getElementById("save-purchase")?.click();
      } else if (e.key === "F3") {
        e.preventDefault();
        document.getElementById("item-search")?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        document.getElementById("party-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pickSupplier = (s: Party | null) => {
    setSupplier(s);
    if (s) setDueDate(addDays(date, s.creditDays || 0));
  };

  const addProduct = async (p: Product) => {
    const last = (await db.batches.where("productId").equals(p.id).toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const line = calcPurchaseLine({
      productId: p.id,
      batchId: "",
      name: p.name,
      hsn: p.hsn,
      batchNo: "",
      expiry: "",
      unit: p.unit,
      qty: 1,
      freeQty: 0,
      rate: last?.purchaseRate ?? 0,
      discountPct: 0,
      gstRate: p.gstRate,
      taxable: 0,
      tax: 0,
      amount: 0,
    });
    setRows((rs) => [...rs, { key: crypto.randomUUID(), product: p, line: { ...line, mrp: p.mrp, mfgDate: "" } }]);
  };

  const update = (key: string, patch: Partial<PurchaseLineInput>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, line: { ...calcPurchaseLine({ ...r.line, ...patch }), mrp: patch.mrp ?? r.line.mrp, mfgDate: patch.mfgDate ?? r.line.mfgDate } } : r)));

  const tot = useMemo(() => totals(rows.map((r) => r.line)), [rows]);
  const mismatch = paperTotal > 0 && Math.abs(paperTotal - tot.total) > 1;

  const save = async () => {
    setErr("");
    if (!supplier) return setErr(t("errSelectSupplier"));
    if (!billNo.trim()) return setErr(t("enterSupplierBillNo"));
    if (!rows.length) return;
    setTried(true);
    for (const r of rows) {
      const name = r.line.name;
      if (!(r.line.qty > 0)) return setErr(t("errQtyZero").replace("{name}", name));
      if (r.line.rate < 0) return setErr(t("errRateNegative").replace("{name}", name));
      if (r.line.discountPct < 0 || r.line.discountPct > 100) return setErr(t("errDiscountRange").replace("{name}", name));
    }
    const noBatch = rows.find((r) => needsBatch(r) && !r.line.batchNo.trim());
    if (noBatch) return setErr(t("needBatch").replace("{name}", noBatch.line.name));
    const noExpiry = rows.find((r) => needsExpiry(r) && !r.line.expiry);
    if (noExpiry) return setErr(t("needExpiry").replace("{name}", noExpiry.line.name));
    const softMissing = rows.filter((r) => r.product.batchTracked && !r.line.expiry && !needsExpiry(r));
    if (softMissing.length && !confirm(t("noExpiryConfirm").replace("{names}", softMissing.map((r) => r.line.name).join(", ")))) return;
    if (mismatch && !confirm(t("totalMismatch"))) return;
    setBusy(true);
    try {
      if (editing && !can("editBills")) throw new Error("ownerOnly");
      const saved = await savePurchase(ctx, supplier, billNo, date, dueDate, shop.state, rows.map((r) => r.line), editing ?? undefined);
      if (poRef) await markOrderReceived(ctx, poRef, saved.id);
      router.push("/purchases/");
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  if (!can("purchase")) {
    return (
      <>
        <PageTitle>{t("purchase")}</PageTitle>
        <p className="text-sm text-slate-500">{t("purchaseOffForStaff")}</p>
      </>
    );
  }

  const phoneCard = !!supplier && !changeSupplier;
  return (
    <>
      <StockInHead title={editing ? `${t("edit")} — ${editing.billNo}` : t("stockIn")} />
      <PageTitle>{editing ? `${t("edit")} — ${editing.supplierName} · ${editing.billNo}` : t("purchase")}</PageTitle>
      <Card>
        {phoneCard && (
          <div className="ph-only mb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs text-slate-500">{t("supplier")}</div>
                <div className="truncate text-base font-bold">{supplier.name}</div>
              </div>
              <button className="text-sm font-semibold text-emerald-700" onClick={() => setChangeSupplier(true)}>{t("changeLine")}</button>
            </div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className={`col-span-2 ${phoneCard ? "ph-hide" : ""}`}>
            <PartySearch type="supplier" value={supplier} onPick={(s) => { pickSupplier(s); setChangeSupplier(false); }} />
          </div>
          <Field label={t("theirBillNo")}><Input value={billNo} onChange={(e) => setBillNo(e.target.value)} /></Field>
          <Field label={t("date")} className={moreFields ? "" : "ph-hide"}><Input type="date" value={date} onChange={(e) => { setDate(e.target.value); if (supplier) setDueDate(addDays(e.target.value, supplier.creditDays || 0)); }} /></Field>
          <Field label={t("payBy")}><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          <Field label={t("paperTotal")} className={moreFields ? "" : "ph-hide"}><NumInput value={paperTotal} onChange={setPaperTotal} /></Field>
        </div>
      </Card>
      {poRef && !editing && (
        <div className="mt-3 rounded-[12px] border border-emerald-200 bg-emerald-100 px-4 py-3 text-[13px] text-emerald-800">✓ {t("filledFromOrder")}</div>
      )}
      <Card className="mt-4 max-sm:border-0 max-sm:bg-transparent max-sm:p-0">
        <NoProducts className="mb-2" />
        <ProductSearch onPick={async (p) => { await addProduct(p); }} />
        <div className="ph-only">
          <button className="mt-2 text-sm font-semibold text-emerald-800 underline" onClick={() => setMoreFields((m) => !m)}>
            {moreFields ? t("fewerFields") : t("moreFields")}
          </button>
        </div>
        <div className="mt-3 flex flex-col divide-y divide-slate-100 max-sm:gap-2.5 max-sm:divide-y-0">
          {rows.map((r, i) => {
            // Phone: a short card (as in the design); its boxes open on "Change" or while batch / expiry are missing.
            const open = openRows.has(r.key) || (needsBatch(r) && !r.line.batchNo.trim()) || (needsExpiry(r) && !r.line.expiry);
            return (
            <div key={r.key} className="py-3 max-sm:rounded-[14px] max-sm:border max-sm:border-slate-200 max-sm:bg-white max-sm:px-3.5">
              <div className="ph-only">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 text-[15px] font-bold">{r.line.name}</div>
                  <div className="whitespace-nowrap text-[15px] font-bold">{r.line.qty} {r.line.unit}</div>
                </div>
                <div className="text-xs text-slate-500">{[r.line.batchNo && `${t("batch")} ${r.line.batchNo}`, `${t("expShort")} ${r.line.expiry ? fmtDate(r.line.expiry) : "—"}`, `${money(r.line.rate)} / ${r.line.unit}`].filter(Boolean).join(" · ")}</div>
                <div className="mt-1 flex gap-4 text-xs">
                  <button className="font-semibold text-emerald-700" onClick={() => setOpenRows((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })}>{openRows.has(r.key) ? t("close") : t("changeLine")}</button>
                  <button className="text-slate-500" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>{t("remove")}</button>
                </div>
              </div>
              <div className="ph-hide flex justify-between text-sm">
                <span className="font-semibold">{i + 1}. {r.line.name} <span className="font-normal text-slate-500">· {r.product.packSize}</span></span>
                <button className="px-2 text-xl text-slate-400 hover:text-red-600" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>×</button>
              </div>
              <div className={`mt-2 grid grid-cols-2 gap-2 sm:grid-cols-9 ${open ? "" : "ph-hide"}`}>
                <Field label={needsBatch(r) ? `${t("batch")} *` : t("batch")}>
                  <Input
                    value={r.line.batchNo}
                    onChange={(e) => update(r.key, { batchNo: e.target.value })}
                    className={tried && needsBatch(r) && !r.line.batchNo.trim() ? "border-red-500 ring-2 ring-red-100" : ""}
                  />
                </Field>
                <Field label={needsExpiry(r) ? `${t("expiry")} *` : t("expiry")} className="sm:col-span-2">
                  <Input
                    type="date"
                    value={r.line.expiry}
                    onChange={(e) => update(r.key, { expiry: e.target.value })}
                    className={tried && needsExpiry(r) && !r.line.expiry ? "border-red-500 ring-2 ring-red-100" : ""}
                  />
                </Field>
                <Field label={t("qty")}><NumInput value={r.line.qty} onChange={(n) => update(r.key, { qty: n })} /></Field>
                <Field label={t("freeQty")} className={moreFields ? "" : "ph-hide"}><NumInput value={r.line.freeQty ?? 0} onChange={(n) => update(r.key, { freeQty: n })} /></Field>
                <Field label={t("rate")}><NumInput value={r.line.rate} onChange={(n) => update(r.key, { rate: n })} /></Field>
                <Field label={t("discount")} className={moreFields ? "" : "ph-hide"}><NumInput value={r.line.discountPct} onChange={(n) => update(r.key, { discountPct: n })} /></Field>
                <Field label={t("gst")} className={moreFields ? "" : "ph-hide"}>
                  <Select value={r.line.gstRate} onChange={(e) => update(r.key, { gstRate: Number(e.target.value) })}>
                    {[0, 5, 12, 18, 28].map((g) => <option key={g} value={g}>{g}%</option>)}
                  </Select>
                </Field>
                <Field label={t("mrp")} className={moreFields ? "" : "ph-hide"}><NumInput value={r.line.mrp ?? 0} onChange={(n) => update(r.key, { mrp: n })} /></Field>
              </div>
              {r.line.expiry && r.line.expiry < today() ? (
                <div className="mt-1 text-sm font-semibold text-red-700">⚠ {t("expiredBatch")}</div>
              ) : r.line.expiry && r.line.expiry < addDays(today(), 182) ? (
                <div className="mt-1 text-sm font-semibold text-amber-700">⚠ {t("shortExpiryWarn")}</div>
              ) : null}
              <div className={`mt-1 text-right text-sm text-slate-600 ${open ? "" : "ph-hide"}`}>{t("amount")}: <b>{money(r.line.amount)}</b></div>
            </div>
            );
          })}
        </div>
        <div className="ph-only">
          <button
            className="mt-2.5 w-full rounded-[14px] border-2 border-dashed border-slate-300 py-3.5 text-[15px] font-semibold text-emerald-700"
            onClick={() => { const el = document.getElementById("item-search"); el?.scrollIntoView({ block: "center" }); el?.focus(); }}
          >
            + {t("addItem")}
          </button>
        </div>
      </Card>
      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-600">
            {t("taxable")} {money(tot.taxable)} · {t("tax")} {money(tot.tax)} · {t("roundOff")} {money(tot.roundOff)}
            {mismatch && <span className="ml-2 font-semibold text-red-600">≠ {money(paperTotal)}</span>}
          </div>
          <div className="text-xl font-bold">{money(tot.total)}</div>
        </div>
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        <Button id="save-purchase" className="mt-3 w-full" disabled={busy || !rows.length} onClick={save}>
          {t("savePurchase")} <span className="hidden text-xs font-normal opacity-80 lg:inline">(F9)</span>
        </Button>
      </Card>
      {rows.length > 0 && (
        <div className="ph-only no-print">
          {/* Phone: save stays in reach above the bottom menu. */}
          <div className="h-28" />
          <div className="fixed inset-x-0 bottom-[64px] z-30 border-t border-slate-200 bg-white px-4 pb-3 pt-2">
            <div className="mb-2 flex justify-between text-[13px] text-slate-500">
              <span>{t("goodsPlusGst").replace("{amt}", money(tot.taxable))}</span>
              <span>{t("addedToSupplierKhata")}</span>
            </div>
            {err && <p className="mb-1 text-sm text-red-600">{err}</p>}
            <button
              className="flex h-14 w-full items-center justify-between rounded-[14px] bg-emerald-700 px-[18px] text-lg font-bold text-white disabled:bg-emerald-300"
              disabled={busy}
              onClick={() => document.getElementById("save-purchase")?.click()}
            >
              <span>{t("saveStockIn")}</span>
              <span>{money(tot.total).replace(/\.00$/, "")}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Phone header: "← Stock in". */
function StockInHead({ title }: { title: string }) {
  useScreen({ title, back: "/products/" });
  return null;
}
