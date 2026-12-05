"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useApp } from "@/components/AppProvider";
import { PartySearch, ProductSearch } from "@/components/pickers";
import { Badge, Button, Card, Field, Input, NumInput, PageTitle, Select } from "@/components/ui";
import { addDays, calcSaleLine, money, totals } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { balances, batchesWithStock, isDayLocked, saveSale, updateSale } from "@/lib/ops";
import type { Batch, LineItem, Party, Product, Sale } from "@/lib/types";

type BatchQ = Batch & { qty: number };
interface Row {
  key: string;
  product: Product;
  batches: BatchQ[];
  line: LineItem;
}

export default function Page() {
  return (
    <Suspended>
      <BillingPage />
    </Suspended>
  );
}

/** Stock of batches, with this bill's own quantities added back while editing. */
async function batchesFor(productId: string, editing: Sale | null): Promise<BatchQ[]> {
  const list = await batchesWithStock(productId);
  if (!editing) return list;
  return list.map((b) => ({
    ...b,
    qty: b.qty + editing.items.filter((i) => i.batchId === b.id).reduce((s, i) => s + i.qty, 0),
  }));
}

function BillingPage() {
  const { t, ctx, shop, user, can } = useApp();
  const router = useRouter();
  const editId = useSearchParams().get("edit");
  const [editing, setEditing] = useState<Sale | null>(null);
  const [party, setParty] = useState<Party | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [cash, setCash] = useState(0);
  const [upi, setUpi] = useState(0);
  const [payMode, setPayMode] = useState<"cash" | "upi" | "credit" | "mix">("cash");
  const [dueDate, setDueDate] = useState(addDays(today(), 120));
  const [season, setSeason] = useState("");
  const [date, setDate] = useState(today());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const partyBal =
    useLiveQuery(
      async () => (party ? ((await balances("farmer")).get(party.id) ?? 0) - (editing?.partyId === party.id ? editing.credit : 0) : 0),
      [party, editing],
    ) ?? 0;

  // Load a saved bill for editing (owner only).
  useEffect(() => {
    if (!editId) return;
    (async () => {
      const sale = await db.sales.get(editId);
      if (!sale) return;
      const loaded: Row[] = [];
      for (const li of sale.items) {
        const product = await db.products.get(li.productId);
        if (!product) continue;
        loaded.push({ key: crypto.randomUUID(), product, batches: await batchesFor(li.productId, sale), line: li });
      }
      const p = sale.partyId ? ((await db.parties.get(sale.partyId)) ?? null) : null;
      setEditing(sale);
      setParty(p);
      setRows(loaded);
      setDate(sale.date);
      setCash(sale.paidCash);
      setUpi(sale.paidUpi);
      setPayMode(sale.credit > 0 && sale.paidCash + sale.paidUpi > 0 ? "mix" : sale.credit > 0 ? "credit" : sale.paidUpi > 0 && sale.paidCash > 0 ? "mix" : sale.paidUpi > 0 ? "upi" : "cash");
      if (sale.dueDate) setDueDate(sale.dueDate);
      setSeason(sale.season);
    })();
  }, [editId]);

  const items = rows.map((r) => r.line);
  const tot = useMemo(() => totals(items), [items]);
  const paidCash = payMode === "cash" ? tot.total : payMode === "mix" ? cash : 0;
  const paidUpi = payMode === "upi" ? tot.total : payMode === "mix" ? upi : 0;
  const credit = Math.max(0, Math.round((tot.total - paidCash - paidUpi) * 100) / 100);
  const td = today();

  const addProduct = async (p: Product) => {
    const batches = await batchesFor(p.id, editing);
    const usable = batches.filter((b) => b.qty > 0 && (!b.expiry || b.expiry >= td));
    const b = usable[0] ?? batches[0];
    if (!b) {
      setErr(t("errNoStock").replace("{name}", p.name));
      return;
    }
    const existing = rows.find((r) => r.line.productId === p.id && r.line.batchId === b.id);
    if (existing) {
      updateLine(existing.key, { qty: existing.line.qty + 1 });
      return;
    }
    const line = calcSaleLine({
      productId: p.id,
      batchId: b.id,
      name: p.name,
      hsn: p.hsn,
      batchNo: b.batchNo,
      expiry: b.expiry,
      unit: p.unit,
      qty: 1,
      rate: p.saleRate || p.mrp,
      discountPct: 0,
      gstRate: p.gstRate,
      taxable: 0,
      tax: 0,
      amount: 0,
    });
    setRows((rs) => [...rs, { key: crypto.randomUUID(), product: p, batches, line }]);
    setErr("");
  };

  const updateLine = (key: string, patch: Partial<LineItem>) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key) return r;
        let line = { ...r.line, ...patch };
        if (patch.batchId) {
          const b = r.batches.find((x) => x.id === patch.batchId)!;
          line = { ...line, batchNo: b.batchNo, expiry: b.expiry };
        }
        return { ...r, line: calcSaleLine(line) };
      }),
    );

  const warnings = (r: Row): string[] => {
    const w: string[] = [];
    const b = r.batches.find((x) => x.id === r.line.batchId);
    const usedSameBatch = rows.filter((x) => x.line.batchId === r.line.batchId).reduce((s, x) => s + x.line.qty, 0);
    if (b && usedSameBatch > b.qty) w.push(t("stockShort"));
    if (b?.expiry && b.expiry < td) w.push(t("expiredBatch"));
    if (r.product.mrp > 0 && r.line.rate > r.product.mrp) w.push(t("aboveMrp"));
    return w;
  };

  const overLimit = !!party && party.creditLimit > 0 && partyBal + credit > party.creditLimit;

  const save = async () => {
    setErr("");
    if (rows.length === 0) return;
    for (const r of rows) {
      const b = r.batches.find((x) => x.id === r.line.batchId);
      const name = r.line.name;
      if (r.line.qty <= 0) return setErr(t("errQtyZero").replace("{name}", name));
      if (b?.expiry && b.expiry < td) return setErr(t("errExpiredBatchLine").replace("{name}", name));
      if (r.product.mrp > 0 && r.line.rate > r.product.mrp) return setErr(t("errAboveMrpLine").replace("{name}", name).replace("{mrp}", String(r.product.mrp)));
      if (r.line.discountPct > user.discountLimitPct) return setErr(t("errDiscountLimit").replace("{name}", name).replace("{n}", String(user.discountLimitPct)));
    }
    if (credit > 0 && !party) return setErr(t("errCreditNeedsFarmer"));
    if (await isDayLocked(date)) return setErr(t("errDayClosed"));
    const short = rows.find((r) => warnings(r).includes(t("stockShort")));
    if (short && user.role !== "owner") return setErr(t("errStockShortLine").replace("{name}", short.line.name));
    if (short && !confirm(`${short.line.name}: ${t("stockShort")}. ${t("continueQ")}`)) return;
    if (overLimit && user.role !== "owner") return setErr(t("errOverLimitStaff"));
    if (overLimit && !confirm(`${t("overLimit")}. ${t("continueQ")}`)) return;
    setBusy(true);
    try {
      const input = {
        date,
        party,
        partyState: party?.state || shop.state,
        shopState: shop.state,
        items,
        paidCash,
        paidUpi,
        dueDate,
        season,
      };
      if (editing) {
        if (!can("editBills")) throw new Error("ownerOnly");
        await updateSale(ctx, editing, input);
        router.push(`/sales/?id=${editing.id}`);
      } else {
        const sale = await saveSale(ctx, input);
        router.push(`/sales/?id=${sale.id}&print=1`);
      }
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle>{editing ? `${t("edit")} — ${editing.billNo}` : t("billing")}</PageTitle>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <Card>
            <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
              <PartySearch type="farmer" value={party} onPick={setParty} allowNone />
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            {party && (
              <div className="mt-2 text-sm text-slate-600">
                {t("balance")}: <b className={partyBal > 0 ? "text-red-700" : ""}>{money(partyBal)}</b>
                {party.creditLimit > 0 && <> · {t("creditLimit")}: {money(party.creditLimit)}</>}
              </div>
            )}
          </Card>
          <Card>
            <ProductSearch onPick={addProduct} autoFocus />
            <div className="mt-3 flex flex-col divide-y divide-slate-100">
              {rows.map((r, i) => {
                const w = warnings(r);
                return (
                  <div key={r.key} className="py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-sm">
                        <span className="font-semibold">{i + 1}. {r.line.name}</span>
                        <span className="text-slate-500"> · {[r.product.packSize, `MRP ₹${r.product.mrp}`, `GST ${r.line.gstRate}%`].filter(Boolean).join(" · ")}</span>
                        <div className="mt-1 flex flex-wrap gap-1">{w.map((x) => <Badge key={x} tone="red">{x}</Badge>)}</div>
                      </div>
                      <button className="px-2 text-xl text-slate-400 hover:text-red-600" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="Remove">
                        ×
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
                      <Field label={t("batch")}>
                        <Select value={r.line.batchId} onChange={(e) => updateLine(r.key, { batchId: e.target.value })}>
                          {r.batches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batchNo} · {b.expiry || "-"} · {b.qty}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={`${t("qty")} (${r.line.unit})`}><NumInput value={r.line.qty} onChange={(n) => updateLine(r.key, { qty: n })} /></Field>
                      <Field label={t("rate")}><NumInput value={r.line.rate} onChange={(n) => updateLine(r.key, { rate: n })} /></Field>
                      <Field label={t("discount")}><NumInput value={r.line.discountPct} onChange={(n) => updateLine(r.key, { discountPct: n })} /></Field>
                      <Field label={t("amount")}><div className="flex min-h-[44px] items-center justify-end font-semibold">{money(r.line.amount)}</div></Field>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
        <Card className="h-fit lg:sticky lg:top-20">
          <div className="space-y-1 text-sm">
            <Row label={t("taxable")} value={money(tot.taxable)} />
            <Row label={t("tax")} value={money(tot.tax)} />
            <Row label={t("roundOff")} value={money(tot.roundOff)} />
            <div className="flex justify-between border-t pt-2 text-xl font-bold">
              <span>{t("netTotal")}</span>
              <span>{money(tot.total)}</span>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-4 gap-1">
            {(["cash", "upi", "credit", "mix"] as const).map((m) => (
              <button key={m} onClick={() => setPayMode(m)} className={`rounded-lg px-2 py-2 text-sm font-semibold ${payMode === m ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
                {m === "mix" ? t("mix") : m === "credit" ? t("creditShort") : t(m)}
              </button>
            ))}
          </div>
          {payMode === "mix" && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Field label={t("cash")}><NumInput value={cash} onChange={setCash} /></Field>
              <Field label={t("upi")}><NumInput value={upi} onChange={setUpi} /></Field>
            </div>
          )}
          {credit > 0 && (
            <div className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3">
              <div className="flex justify-between text-sm font-semibold text-amber-900">
                <span>{t("credit")}</span>
                <span>{money(credit)}</span>
              </div>
              <Field label={t("dueDate")}><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
              <Field label={t("season")}><Input placeholder="Kharif 2027 harvest" value={season} onChange={(e) => setSeason(e.target.value)} /></Field>
              {overLimit && <Badge tone="red">{t("overLimit")}</Badge>}
            </div>
          )}
          {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
          <Button className="mt-4 w-full text-base" disabled={busy || rows.length === 0} onClick={save}>
            {t("saveBill")} · {money(tot.total)}
          </Button>
        </Card>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-slate-600">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

