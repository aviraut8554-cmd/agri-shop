"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useApp } from "@/components/AppProvider";
import { PartySearch, ProductSearch } from "@/components/pickers";
import { NoProducts } from "@/components/StartSetup";
import { Badge, Button, Card, Field, Input, NumInput, PageTitle, Select } from "@/components/ui";
import { addDays, calcSaleLine, fmtDate, money, totals } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { balances, batchesWithStock, isDayLocked, openDocs, saveSale, updateSale } from "@/lib/ops";
import type { Batch, Estimate, LineItem, Party, Product, Sale } from "@/lib/types";
import { saveEstimate, setEstimateStatus } from "@/lib/ops2";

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
  const params = useSearchParams();
  const editId = params.get("edit");
  const estimateId = params.get("estimate"); // edit an estimate
  const fromEstimate = params.get("from"); // turn an estimate into a bill
  const partyParam = params.get("party"); // start a bill for this farmer
  const copyId = params.get("copy"); // start again from a bill that was undone
  const [openLines, setOpenLines] = useState<Set<string>>(new Set());
  const isEstimate = params.get("mode") === "estimate" || !!estimateId;
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [showDate, setShowDate] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const [validTill, setValidTill] = useState(addDays(today(), 15));
  const [estNote, setEstNote] = useState("");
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

  const partyOverdue =
    useLiveQuery(async () => {
      if (!party) return 0;
      const td0 = today();
      return (await openDocs(party)).filter((d) => d.due > 0 && d.dueDate < td0 && d.docId !== editing?.id).reduce((s, d) => s + d.due, 0);
    }, [party, editing]) ?? 0;

  // Start a bill for a farmer opened from the khata.
  useEffect(() => {
    if (!partyParam) return;
    db.parties.get(partyParam).then((p) => {
      if (p && !p.deleted) setParty(p);
    });
  }, [partyParam]);

  // After "Undo": the cancelled bill's farmer and items, ready to fix and save again.
  useEffect(() => {
    if (!copyId) return;
    (async () => {
      const sale = await db.sales.get(copyId);
      if (!sale) return;
      const loaded: Row[] = [];
      for (const li of sale.items) {
        const product = await db.products.get(li.productId);
        if (!product) continue;
        loaded.push({ key: crypto.randomUUID(), product, batches: await batchesFor(li.productId, null), line: li });
      }
      setParty(sale.partyId ? ((await db.parties.get(sale.partyId)) ?? null) : null);
      setRows(loaded);
      setPayMode(sale.credit > 0 && sale.paidCash + sale.paidUpi > 0 ? "mix" : sale.credit > 0 ? "credit" : sale.paidUpi > 0 && sale.paidCash > 0 ? "mix" : sale.paidUpi > 0 ? "upi" : "cash");
      setCash(sale.paidCash);
      setUpi(sale.paidUpi);
      if (sale.dueDate) setDueDate(sale.dueDate);
      setSeason(sale.season);
    })();
  }, [copyId]);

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

  // Load an estimate to edit it, or to make a bill from it (current stock and batches).
  useEffect(() => {
    const id = estimateId || fromEstimate;
    if (!id) return;
    (async () => {
      const e = await db.estimates.get(id);
      if (!e) return;
      setEstimate(e);
      setParty(e.partyId ? ((await db.parties.get(e.partyId)) ?? null) : null);
      setValidTill(e.validTill);
      setEstNote(e.note);
      const loaded: Row[] = [];
      const missing: string[] = [];
      for (const li of e.items) {
        const product = await db.products.get(li.productId);
        if (!product) continue;
        const batches = await batchesFor(li.productId, null);
        if (estimateId) {
          loaded.push({ key: crypto.randomUUID(), product, batches, line: li });
          continue;
        }
        const b = batches.find((x) => x.qty > 0 && (!x.expiry || x.expiry >= today()));
        if (!b) {
          missing.push(li.name);
          continue;
        }
        loaded.push({ key: crypto.randomUUID(), product, batches, line: calcSaleLine({ ...li, batchId: b.id, batchNo: b.batchNo, expiry: b.expiry }) });
      }
      setRows(loaded);
      if (missing.length) setErr(t("errNoStock").replace("{name}", missing.join(", ")));
    })();
  }, [estimateId, fromEstimate, t]);

  const items = rows.map((r) => r.line);
  const tot = useMemo(() => totals(items), [items]);
  const paidCash = payMode === "cash" ? tot.total : payMode === "mix" ? cash : 0;
  const paidUpi = payMode === "upi" ? tot.total : payMode === "mix" ? upi : 0;
  const credit = Math.max(0, Math.round((tot.total - paidCash - paidUpi) * 100) / 100);
  const td = today();

  /** Add a product (or more of it) to the bill: earliest-expiring usable batch, current rate. */
  const addProduct = async (p: Product, qty = 1): Promise<boolean> => {
    const batches = await batchesFor(p.id, editing);
    const usable = batches.filter((b) => b.qty > 0 && (!b.expiry || b.expiry >= td));
    const b = usable[0] ?? batches.find((x) => !x.expiry || x.expiry >= td);
    if (!b && !isEstimate) {
      setErr(t("errNoStock").replace("{name}", p.name));
      return false;
    }
    const line = calcSaleLine({
      productId: p.id,
      batchId: b?.id ?? "",
      name: p.name,
      hsn: p.hsn,
      batchNo: b?.batchNo ?? "",
      expiry: b?.expiry ?? "",
      unit: p.unit,
      qty,
      rate: p.saleRate || p.mrp,
      discountPct: 0,
      gstRate: p.gstRate,
      taxable: 0,
      tax: 0,
      amount: 0,
    });
    setRows((rs) => {
      const existing = rs.find((r) => r.line.productId === p.id && r.line.batchId === (b?.id ?? ""));
      if (existing) {
        return rs.map((r) => (r === existing ? { ...r, line: calcSaleLine({ ...r.line, qty: r.line.qty + qty }) } : r));
      }
      return [...rs, { key: crypto.randomUUID(), product: p, batches, line }];
    });
    setErr("");
    return true;
  };

  /** Most sold products of the last 90 days, for one-tap adding. */
  const topProducts = useLiveQuery(async () => {
    const since = addDays(today(), -90);
    const qty = new Map<string, number>();
    for (const sale of await db.sales.where("date").aboveOrEqual(since).toArray()) {
      if (sale.status !== "active") continue;
      for (const i of sale.items) qty.set(i.productId, (qty.get(i.productId) ?? 0) + 1);
    }
    const ids = [...qty.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const products = (await db.products.bulkGet(ids)).filter((p): p is Product => !!p && !!p.active && !p.deleted);
    return products.slice(0, 10);
  }, []);

  /** What this farmer buys most often (last 365 days), for one-tap adding. */
  const partyProducts = useLiveQuery(async () => {
    if (!party) return [] as Product[];
    const since = addDays(today(), -365);
    const n = new Map<string, number>();
    for (const sale of await db.sales.where("partyId").equals(party.id).toArray()) {
      if (sale.status !== "active" || sale.date < since) continue;
      for (const id of new Set(sale.items.map((i) => i.productId))) n.set(id, (n.get(id) ?? 0) + 1);
    }
    const ids = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return (await db.products.bulkGet(ids)).filter((p): p is Product => !!p && !!p.active && !p.deleted).slice(0, 6);
  }, [party]);
  const chips = party && (partyProducts ?? []).length > 0 ? partyProducts! : (topProducts ?? []);

  /** The selected farmer's last bill, to repeat it. */
  const lastSale = useLiveQuery(async () => {
    if (!party) return null;
    const list = (await db.sales.where("partyId").equals(party.id).toArray()).filter((x) => x.status === "active" && x.id !== editing?.id);
    list.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    return list[0] ?? null;
  }, [party, editing]);

  const repeatLast = async () => {
    if (!lastSale) return;
    const missing: string[] = [];
    for (const li of lastSale.items) {
      const p = await db.products.get(li.productId);
      if (!p || !p.active || p.deleted || !(await addProduct(p, li.qty))) missing.push(li.name);
    }
    setErr(missing.length ? t("errNoStock").replace("{name}", missing.join(", ")) : "");
  };

  const resetBill = () => {
    setRows([]);
    setParty(null);
    setCash(0);
    setUpi(0);
    setPayMode("cash");
    setSeason("");
    setErr("");
    setDate(today());
    setTimeout(() => document.getElementById("item-search")?.focus(), 50);
  };

  // Keyboard shortcuts: F3 item search, F4 farmer, F9 save; F2 (from the header) new bill.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (e.key === "F9") {
        e.preventDefault();
        document.getElementById("save-bill")?.click();
      } else if (e.key === "F3" || (e.key === "/" && !typing)) {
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

  useEffect(() => {
    const onNew = () => {
      if (editing) return;
      if (rows.length && !confirm(t("discardBill"))) return;
      resetBill();
    };
    window.addEventListener("new-bill", onNew);
    return () => window.removeEventListener("new-bill", onNew);
  });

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
    if (b && usedSameBatch > b.qty && !isEstimate) w.push(t("stockShort"));
    if (b?.expiry && b.expiry < td) w.push(t("expiredBatch"));
    if (r.product.mrp > 0 && r.line.rate > r.product.mrp) w.push(t("aboveMrp"));
    return w;
  };

  const overLimit = !!party && party.creditLimit > 0 && partyBal + credit > party.creditLimit;

  /** Rate checks for one line: no 0 or negative rate, discount 0–100%, and the
   * total cut from the product's set rate (lower rate + discount %) within the
   * user's discount limit, so typing a lower rate cannot get round the limit. */
  const lineRateError = (r: Row): string => {
    const name = r.line.name;
    const fill = (k: string, p: Record<string, string | number>) => Object.entries(p).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), t(k).replace("{name}", name));
    if (r.line.rate < 0) return fill("errRateNegative", {});
    if (r.line.rate === 0) return fill("errRateZero", {});
    if (r.line.discountPct < 0 || r.line.discountPct > 100) return fill("errDiscountRange", {});
    const limit = user.role === "owner" ? 100 : user.discountLimitPct;
    const base = r.product.saleRate || r.product.mrp;
    const net = r.line.rate * (1 - r.line.discountPct / 100);
    const cut = base > 0 ? (1 - net / base) * 100 : 0;
    if (cut > limit + 0.01) {
      if (r.line.rate < base) return fill("errRateDiscountLimit", { rate: money(r.line.rate), base: money(base), pct: Math.round(cut * 10) / 10, n: limit });
      return fill("errDiscountLimit", { n: limit });
    }
    return "";
  };

  const saveEst = async () => {
    setErr("");
    if (!rows.length) return;
    for (const r of rows) {
      if (r.line.qty <= 0) return setErr(t("errQtyZero").replace("{name}", r.line.name));
      if (r.product.mrp > 0 && r.line.rate > r.product.mrp) return setErr(t("errAboveMrpLine").replace("{name}", r.line.name).replace("{mrp}", String(r.product.mrp)));
      const bad = lineRateError(r);
      if (bad) return setErr(bad);
    }
    setBusy(true);
    try {
      const e = await saveEstimate(
        ctx,
        { date, validTill, party, partyState: party?.state || shop.state, interState: (party?.state || shop.state) !== shop.state, items, note: estNote },
        estimate ?? undefined,
      );
      router.push(`/estimates/?id=${e.id}`);
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  const save = async () => {
    setErr("");
    if (isEstimate) return saveEst();
    if (rows.length === 0) return;
    for (const r of rows) {
      const b = r.batches.find((x) => x.id === r.line.batchId);
      const name = r.line.name;
      if (r.line.qty <= 0) return setErr(t("errQtyZero").replace("{name}", name));
      if (b?.expiry && b.expiry < td) return setErr(t("errExpiredBatchLine").replace("{name}", name));
      if (r.product.mrp > 0 && r.line.rate > r.product.mrp) return setErr(t("errAboveMrpLine").replace("{name}", name).replace("{mrp}", String(r.product.mrp)));
      const bad = lineRateError(r);
      if (bad) return setErr(bad);
    }
    if (payMode === "mix" && (cash < 0 || upi < 0)) return setErr(t("errPaidMore"));
    if (payMode === "mix" && cash + upi > tot.total + 0.005) return setErr(t("errPaidMore"));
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
        if (fromEstimate && estimate) await setEstimateStatus(ctx, estimate.id, "converted", sale.id);
        // PC: the printer is at the counter, print straight away. Phone: the saved screen offers WhatsApp, PDF and print.
        const pc = typeof window !== "undefined" && window.innerWidth >= 1024;
        router.push(`/sales/?id=${sale.id}&done=1${pc ? "&print=1" : ""}`);
      }
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle action={<span className="hidden text-xs text-slate-500 lg:inline">{t("billShortcuts")}</span>}>
        {isEstimate ? (estimate ? `${t("edit")} — ${estimate.no}` : t("newEstimate")) : editing ? `${t("edit")} — ${editing.billNo}` : fromEstimate && estimate ? `${t("billing")} ← ${estimate.no}` : t("billing")}
      </PageTitle>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <Card>
            <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
              <PartySearch type="farmer" value={party} onPick={setParty} allowNone />
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={date === today() && !showDate ? "ph-hide" : ""} />
            </div>
            {date === today() && !showDate && (
              <div className="ph-only">
                <button className="mt-2 text-sm text-emerald-800 underline" onClick={() => setShowDate(true)}>
                  📅 {t("today")} ({fmtDate(date)}) · {t("changeDate")}
                </button>
              </div>
            )}
            {party && (
              <div className="mt-2 text-sm text-slate-600">
                {t("balance")}: <b className={partyBal > 0 ? "text-red-700" : ""}>{money(partyBal)}</b>
                {partyOverdue > 0.5 && <> · <b className="text-red-700">{t("overdueAmt").replace("{amt}", money(partyOverdue))}</b></>}
                {party.creditLimit > 0 && <> · {t("creditLimit")}: {money(party.creditLimit)}</>}
              </div>
            )}
            {party && lastSale && !editing && (
              <button
                onClick={repeatLast}
                className="mt-2 w-full rounded-lg border border-dashed border-emerald-400 bg-emerald-50 px-3 py-2 text-left text-sm text-emerald-900 hover:bg-emerald-100"
              >
                ↻ {t("repeatLast")} · {fmtDate(lastSale.date)} · {lastSale.items.map((i) => `${i.name} × ${i.qty}`).join(", ")} · {money(lastSale.total)}
              </button>
            )}
          </Card>
          <Card>
            <NoProducts className="mb-2" />
            <ProductSearch onPick={(p) => addProduct(p)} autoFocus />
            {chips.length > 0 && (
              <div className="mt-3">
                <div className="mb-1 text-xs font-medium text-slate-500">
                  {party && (partyProducts ?? []).length > 0 ? t("usuallyBuys").replace("{name}", party.name) : t("topProducts")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {chips.map((p, n) => (
                    <button
                      key={p.id}
                      onClick={() => addProduct(p)}
                      className={`${n >= 6 ? "ph-hide " : ""}min-h-[36px] rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-900 hover:border-emerald-500`}
                    >
                      + {p.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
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
                    <div className="ph-only">
                      {/* Phone: quantity with big − / + buttons; batch, rate and discount behind "Change". */}
                      <div className="mt-2 flex items-center gap-2">
                        <div className="flex items-center overflow-hidden rounded-xl border border-slate-300">
                          <button className="h-11 w-11 bg-slate-50 text-xl" aria-label={t("less")} onClick={() => updateLine(r.key, { qty: Math.max(1, r.line.qty - 1) })}>−</button>
                          <span className="w-12 text-center text-base font-semibold">{r.line.qty}</span>
                          <button className="h-11 w-11 bg-slate-50 text-xl" aria-label={t("more")} onClick={() => updateLine(r.key, { qty: r.line.qty + 1 })}>+</button>
                        </div>
                        <button
                          className="text-sm font-semibold text-emerald-800 underline"
                          onClick={() => setOpenLines((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })}
                        >
                          {openLines.has(r.key) ? t("close") : t("changeLine")}
                        </button>
                        <div className="flex-1 text-right text-base font-bold">{money(r.line.amount)}</div>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{[r.line.batchNo && `${t("batch")} ${r.line.batchNo}`, `₹${r.line.rate} / ${r.line.unit}`, r.line.discountPct ? `${r.line.discountPct}% ${t("discount")}` : ""].filter(Boolean).join(" · ")}</div>
                    </div>
                    <div className={`${openLines.has(r.key) ? "" : "ph-hide "}mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_1fr]`}>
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
            <div className={showTax ? "space-y-1" : "ph-hide space-y-1"}>
              <Row label={t("taxable")} value={money(tot.taxable)} />
              <Row label={t("tax")} value={money(tot.tax)} />
              <Row label={t("roundOff")} value={money(tot.roundOff)} />
            </div>
            <div className="flex justify-between border-t pt-2 text-xl font-bold">
              <span>{t("netTotal")}</span>
              <span>{money(tot.total)}</span>
            </div>
            {!showTax && (
              <div className="ph-only">
                <button className="text-xs text-slate-500 underline" onClick={() => setShowTax(true)}>{t("gstDetails")} ▾</button>
              </div>
            )}
          </div>
          {isEstimate ? (
            <div className="mt-4 grid gap-2">
              <Field label={t("validTill")}><Input type="date" value={validTill} onChange={(e) => setValidTill(e.target.value)} /></Field>
              <Field label={t("notes")}><Input value={estNote} onChange={(e) => setEstNote(e.target.value)} /></Field>
            </div>
          ) : (<>
          <div className="mt-4 grid grid-cols-4 gap-1">
            {(["cash", "upi", "credit", "mix"] as const).map((m) => (
              <button key={m} onClick={() => setPayMode(m)} className={`rounded-lg px-2 py-2 text-sm font-semibold ${payMode === m ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
                {m === "mix" ? t("mix") : m === "credit" ? t("creditShort") : t(m)}
              </button>
            ))}
          </div>
          {payMode === "mix" && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Field label={t("cash")}><NumInput value={cash} onChange={setCash} /></Field>
              <Field label={t("upi")}><NumInput value={upi} onChange={setUpi} /></Field>
              <Field label={t("creditShort")}>
                {/* Udhaar is whatever Cash + UPI leave unpaid, so the three always add up to the bill. */}
                <div id="mix-credit" className={`flex min-h-[44px] items-center justify-end rounded-lg border px-3 text-base font-semibold ${credit > 0 ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                  {money(credit)}
                </div>
              </Field>
              {cash + upi > tot.total + 0.005 && <p className="col-span-3 text-sm text-red-600">{t("errPaidMore")}</p>}
              {cash + upi <= tot.total + 0.005 && <p className="col-span-3 text-xs text-slate-500">{t("mixHint")}</p>}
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
          </>)}
          {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
          <Button id="save-bill" className="mt-4 w-full text-base" disabled={busy || rows.length === 0} onClick={save}>
            {t(isEstimate ? "saveEstimate" : "saveBill")} · {money(tot.total)} <span className="hidden text-xs font-normal opacity-80 lg:inline">(F9)</span>
          </Button>
        </Card>
      </div>
      {rows.length > 0 && (
        <div className="ph-only no-print">
          {/* Phone: the save button stays above the bottom menu while adding items. */}
          <div className="h-28" />
          <div className="fixed inset-x-0 bottom-[60px] z-30 border-t border-slate-200 bg-white px-3 py-2">
            {!isEstimate && (
              <div className="mb-2 grid grid-cols-4 gap-1">
                {(["cash", "upi", "credit", "mix"] as const).map((m) => (
                  <button key={m} onClick={() => setPayMode(m)} className={`h-10 rounded-lg text-sm font-semibold ${payMode === m ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white"}`}>
                    {m === "mix" ? t("mix") : m === "credit" ? t("creditShort") : t(m)}
                  </button>
                ))}
              </div>
            )}
            {err && <p className="mb-1 text-sm text-red-600">{err}</p>}
            <Button className="w-full text-base" disabled={busy} onClick={() => document.getElementById("save-bill")?.click()}>
              {t(isEstimate ? "saveEstimate" : "saveBill")} · {money(tot.total)}
            </Button>
          </div>
        </div>
      )}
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

