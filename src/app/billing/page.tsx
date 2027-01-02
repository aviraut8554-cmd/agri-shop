"use client";

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useApp } from "@/components/AppProvider";
import { PartySearch, ProductSearch } from "@/components/pickers";
import { NoProducts } from "@/components/StartSetup";
import { Icon } from "@/components/icons";
import { useScreen } from "@/components/Screen";
import { Badge, Button, Card, Field, Input, Modal, NumInput, PageTitle, Select } from "@/components/ui";
import { addDays, calcSaleLine, fmtDate, money, totals } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { balances, batchesWithStock, isDayLocked, openDocs, saveSale, updateSale } from "@/lib/ops";
import type { Batch, Estimate, LineItem, Party, Product, Sale } from "@/lib/types";
import { farmerRating, lateAmount, lateDays, type Rating } from "@/lib/credit";
import Link from "next/link";
import { saveEstimate, setEstimateStatus } from "@/lib/ops2";
import { getRequest, notifyFarmerSoon, orderBilled, orderLines, orderPaid, saleForOrder } from "@/lib/kisan";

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
  const { t, ctx, shop, user, can, has } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const editId = params.get("edit");
  const estimateId = params.get("estimate"); // edit an estimate
  const fromEstimate = params.get("from"); // turn an estimate into a bill
  const partyParam = params.get("party"); // start a bill for this farmer
  const copyId = params.get("copy"); // start again from a bill that was undone
  const orderParam = params.get("order"); // make the bill for a Kisan app order
  // The order this bill is for; paid: money already taken in the app, at the rates of that day.
  const [order, setOrder] = useState<{ id: string; partyId: string; paid: number; rates: Record<string, number> } | null>(null);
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
  const [cropPrompt, setCropPrompt] = useState<{ farmerId: string; year: string; nextUrl: string; hasProfile: boolean } | null>(null);
  const partyBal =
    useLiveQuery(
      async () => (party ? ((await balances("farmer")).get(party.id) ?? 0) - (editing?.partyId === party.id ? editing.credit : 0) : 0),
      [party, editing],
    ) ?? 0;

  // His unpaid bills (not counting the bill being edited): overdue amount, oldest late days, rating.
  const partyCredit = useLiveQuery(async () => {
    if (!party) return null;
    const td0 = today();
    const docs = (await openDocs(party)).filter((d) => d.docId !== editing?.id);
    const bal = ((await balances("farmer")).get(party.id) ?? 0) - (editing?.partyId === party.id ? editing.credit : 0);
    return {
      overdue: lateAmount(party, bal, docs, td0),
      late: lateDays(party, bal, docs, td0),
      rating: farmerRating(party, bal, docs, td0),
    };
  }, [party, editing]);
  const partyOverdue = partyCredit?.overdue ?? 0;
  const partyLate = partyCredit?.late ?? 0;
  const partyRating: Rating | "" = partyCredit?.rating ?? "";

  // Start a bill for a farmer opened from the khata.
  useEffect(() => {
    if (!partyParam) return;
    db.parties.get(partyParam).then((p) => {
      if (p && !p.deleted) setParty(p);
    });
  }, [partyParam]);

  // A Kisan app order: its farmer and items, today's rates, oldest-expiring batches first.
  useEffect(() => {
    if (!orderParam) return;
    let live = true;
    (async () => {
      const r = await getRequest(orderParam).catch(() => null);
      if (!live) return;
      if (!r || r.kind !== "order") return setErr(t("ordLoadFail"));
      const made = await saleForOrder(r.party_id, r.id);
      if (!made && Number(r.amount) > 0 && r.status === "new") return setErr(t("opFirst"));
      if (made || !["new", "received", "ready"].includes(r.status)) return setErr(made ? t("ordAlreadyBilled").replace("{no}", made.billNo) : t("ordClosed"));
      const loaded: Row[] = [];
      const short: string[] = [];
      const day = today();
      const paid = orderPaid(r);
      const rates: Record<string, number> = paid > 0 ? Object.fromEntries(r.items.map((i) => [i.id, Number(i.rate ?? 0)])) : {};
      for (const i of orderLines(r)) {
        const p = await db.products.get(i.id);
        if (!p || p.deleted) {
          short.push(`${i.name}: 0/${i.qty}`);
          continue;
        }
        const batches = await batchesFor(p.id, null);
        let left = i.qty;
        for (const b of batches.filter((x) => x.qty > 0 && (!x.expiry || x.expiry >= day))) {
          if (left <= 0) break;
          const qty = Math.min(left, b.qty);
          left -= qty;
          loaded.push({
            key: crypto.randomUUID(),
            product: p,
            batches,
            line: calcSaleLine({ productId: p.id, batchId: b.id, name: p.name, hsn: p.hsn, batchNo: b.batchNo, expiry: b.expiry, unit: p.unit, qty, rate: rates[p.id] || p.saleRate || p.mrp, discountPct: 0, gstRate: p.gstRate, taxable: 0, tax: 0, amount: 0 }),
          });
        }
        if (left > 0) short.push(`${i.name}: ${i.qty - left}/${i.qty}`);
      }
      const p = await db.parties.get(r.party_id);
      if (!live) return;
      setParty(p && !p.deleted ? p : null);
      setRows(loaded);
      setOrder({ id: r.id, partyId: r.party_id, paid, rates });
      if (paid > 0) setPayMode("upi");
      setErr(short.length ? t("ordShortStock").replace("{list}", short.join(", ")) : "");
    })();
    return () => {
      live = false;
    };
  }, [orderParam, t]);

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
  const paidInApp = !!order?.paid && party?.id === order.partyId;
  const appDiff = paidInApp ? Math.round((tot.total - order!.paid) * 100) / 100 : 0; // bill minus what he paid in the app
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
    setOrder(null);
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
    if (r.product.scarce && partyRating === "C") w.push(t("scarceLate"));
    return w;
  };

  const overLimit = !!party && party.creditLimit > 0 && partyBal + credit > party.creditLimit;
  // Shop rule: no new udhaar while an old bill is this many days late (staff blocked, owner asked).
  const stopDays = shop.creditStopDays ?? 0;
  const creditStopped = !!party && credit > 0 && stopDays > 0 && partyLate >= stopDays;

  /** Rate checks for one line: no 0 or negative rate, discount 0–100%, and the
   * total cut from the product's set rate (lower rate + discount %) within the
   * user's discount limit, so typing a lower rate cannot get round the limit. */
  const lineRateError = (r: Row): string => {
    const name = r.line.name;
    const fill = (k: string, p: Record<string, string | number>) => Object.entries(p).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), t(k).replace("{name}", name));
    // The farmer already paid this rate in the app, even if today's rate is different.
    if (order?.paid && party?.id === order.partyId && r.line.rate > 0 && r.line.rate === order.rates[r.line.productId] && r.line.discountPct === 0) return "";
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
    if (creditStopped && user.role !== "owner") return setErr(t("errCreditStopStaff").replace("{n}", String(partyLate)));
    if (creditStopped && !confirm(`${t("creditStopped").replace("{n}", String(partyLate))}. ${t("continueQ")}`)) return;
    if (paidInApp && Math.abs(appDiff) > 0.5) {
      const q = t(appDiff > 0 ? "opMoreQ" : "opLessQ").replace("{paid}", money(order!.paid)).replace("{bill}", money(tot.total)).replace("{diff}", money(Math.abs(appDiff)));
      if (payMode === "upi" && !confirm(q)) return;
    }
    // The money is already in the shop's UPI: it must not be written as cash or udhaar.
    if (paidInApp && paidUpi < Math.min(order!.paid, tot.total) - 0.5) return setErr(t("opKeepUpi").replace("{amt}", money(order!.paid)));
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
        // Only while the bill is still for the farmer who ordered.
        orderId: order && party?.id === order.partyId ? order.id : undefined,
      };
      if (editing) {
        if (!can("editBills")) throw new Error("ownerOnly");
        await updateSale(ctx, editing, input);
        router.push(`/sales/?id=${editing.id}`);
      } else {
        const sale = await saveSale(ctx, input);
        if (fromEstimate && estimate) await setEstimateStatus(ctx, estimate.id, "converted", sale.id);
        // Offline: the Today screen closes the order later, from the bill.
        if (sale.orderId) void orderBilled(sale.orderId, sale.id).catch(() => undefined);
        if (party && sale.credit > 0.5) notifyFarmerSoon(shop, has, { kind: "bill", saleId: sale.id });
        // Offer crop setup after the first saved bill of the calendar year; never block billing.
        const pc = typeof window !== "undefined" && window.innerWidth >= 1024;
        const nextUrl = `/sales/?id=${sale.id}&done=1${pc ? "&print=1" : ""}`;
        if (party?.type === "farmer" && shop.cropProfilePromptEnabled !== false) {
          const year = date.slice(0, 4);
          const [bills, profiles] = await Promise.all([
            db.sales.where("partyId").equals(party.id).toArray(),
            db.cropProfiles.where("farmerId").equals(party.id).toArray(),
          ]);
          const firstBillThisYear = bills.filter(x => !x.deleted && x.date.slice(0, 4) === year).length === 1;
          const hasYearProfile = profiles.some(x => !x.deleted && (x.createdAt.slice(0, 4) === year || x.season.includes(year)));
          if (firstBillThisYear && party.cropPromptSkippedYear !== year) {
            setBusy(false);
            setCropPrompt({ farmerId: party.id, year, nextUrl, hasProfile: hasYearProfile });
            return;
          }
        }
        router.push(nextUrl);
      }
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open={!!cropPrompt} onClose={() => { if (cropPrompt) router.push(cropPrompt.nextUrl); setCropPrompt(null); }} title={cropPrompt?.hasProfile ? "Crop profile already exists" : "Set up this farmer’s crop profile?"}>
        <p className="mb-4 text-sm text-slate-600">{cropPrompt?.hasProfile ? "The bill has been saved. This farmer already has a crop profile for " + cropPrompt.year + ". Open the existing profile or continue to the bill." : "The bill has been saved. Add the farmer’s crop and field details for " + cropPrompt?.year + ", or skip and continue billing. You can create the profile manually later."}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={async () => {
            if (!cropPrompt) return;
            await db.parties.update(cropPrompt.farmerId, { cropPromptSkippedYear: cropPrompt.year, updatedAt: new Date().toISOString() });
            const next = cropPrompt.nextUrl;
            setCropPrompt(null);
            router.push(next);
          }}>Skip for now</Button>
          <Button onClick={() => {
            if (!cropPrompt) return;
            const id = cropPrompt.farmerId;
            setCropPrompt(null);
            router.push(`/crops/?farmer=${encodeURIComponent(id)}${cropPrompt.hasProfile ? "&view=1" : ""}`);
          }}>{cropPrompt?.hasProfile ? "View existing profile" : "Create crop profile"}</Button>
        </div>
      </Modal>
      <ScreenHead
        title={isEstimate ? (estimate ? `${t("edit")} — ${estimate.no}` : t("newEstimate")) : editing ? `${t("edit")} — ${editing.billNo}` : t("newBill")}
        dateLabel={date === today() ? t("today") : fmtDate(date)}
        onDate={() => setShowDate((v) => !v)}
      />
      <div className="lg:hidden">
      <PageTitle>
        {isEstimate ? (estimate ? `${t("edit")} — ${estimate.no}` : t("newEstimate")) : editing ? `${t("edit")} — ${editing.billNo}` : fromEstimate && estimate ? `${t("billing")} ← ${estimate.no}` : t("billing")}
      </PageTitle>
      </div>
      {(isEstimate || editing || (fromEstimate && estimate)) && (
        <div className="mb-3 hidden text-lg font-bold lg:block">
          {isEstimate ? (estimate ? `${t("edit")} — ${estimate.no}` : t("newEstimate")) : editing ? `${t("edit")} — ${editing.billNo}` : `${t("billing")} ← ${estimate?.no}`}
        </div>
      )}
      {paidInApp && (
        <div id="paid-in-app" className="mb-3 rounded-[12px] border border-emerald-300 bg-emerald-50 px-4 py-3 text-[15px] font-semibold text-emerald-900">
          ✓ {t("opBill").replace("{amt}", money(order!.paid))}
          {rows.length > 0 && Math.abs(appDiff) > 0.5 && (
            <span className="block font-normal text-amber-900">{t(appDiff > 0 ? "opBillMore" : "opBillLess").replace("{diff}", money(Math.abs(appDiff)))}</span>
          )}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px] lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4">
          {party && (
            <div id="ph-farmer" className="ph-only">
              <div className="flex items-center gap-3 rounded-[14px] border border-slate-200 bg-white p-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-700">{initials(party.name)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 truncate text-[15px] font-bold">{partyRating && <RatingBadge r={partyRating} />}{[party.name, party.village].filter(Boolean).join(" · ")}</div>
                  {(partyBal > 0 || partyOverdue > 0.5) && (
                    <div className="truncate text-xs font-semibold text-orange-700">
                      {t("creditShort")} {money(partyBal)}{partyOverdue > 0.5 ? ` · ${t("overdueAmt").replace("{amt}", money(partyOverdue))}` : ""}
                    </div>
                  )}
                </div>
                <button className="shrink-0 px-1 text-sm font-semibold text-emerald-700" onClick={() => setParty(null)}>{t("changeLine")}</button>
              </div>
              {showDate && <Input type="date" className="mt-2" value={date} onChange={(e) => setDate(e.target.value)} />}
            </div>
          )}
          {party && partyOverdue > 0.5 && !editing && (
            <div id="old-dues" className={`flex flex-wrap items-center justify-between gap-2 rounded-[12px] px-3 py-2 text-sm ${partyRating === "C" ? "bg-red-50 text-red-900" : "bg-orange-50 text-orange-900"}`}>
              <span>
                ⚠ {t("oldDuesLine").replace("{amt}", money(partyOverdue)).replace("{n}", String(partyLate))}
                {stopDays > 0 && partyLate >= stopDays && <b> · {t("creditStopShort")}</b>}
              </span>
              <Link href={`/party/?id=${party.id}&pay=1`} className="font-semibold underline">{t("collectOldFirst")}</Link>
            </div>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            {/* Farmer box (F4). */}
            <Card className={party ? "ph-hide lg:p-3" : "max-sm:border-0 max-sm:bg-transparent max-sm:p-0 lg:p-3"}>
              {party ? (
                <div className="hidden items-center gap-3 lg:flex">
                  <kbd className="rounded-[6px] border border-slate-300 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">F4</kbd>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 truncate text-base font-bold">{partyRating && <RatingBadge r={partyRating} />}{[party.name, party.village].filter(Boolean).join(" · ")}</div>
                    <div className="truncate text-xs font-semibold text-orange-700">
                      {t("creditShort")} {money(partyBal)}{partyOverdue > 0.5 ? ` · ${t("overdueAmt").replace("{amt}", money(partyOverdue))}` : ""}
                      {party.creditLimit > 0 && <span className="font-normal text-slate-500"> · {t("creditLimit")}: {money(party.creditLimit)}</span>}
                    </div>
                  </div>
                  <button className="text-sm font-semibold text-emerald-700" onClick={() => setParty(null)}>{t("changeLine")}</button>
                </div>
              ) : null}
              <div className={party ? "lg:hidden" : ""}>
                <div className="flex items-center gap-2">
                  <kbd className="hidden rounded-[6px] border border-slate-300 px-1.5 py-0.5 text-[11px] font-bold text-slate-700 lg:inline">F4</kbd>
                  <div className="min-w-0 flex-1"><PartySearch type="farmer" value={party} onPick={setParty} allowNone /></div>
                </div>
                {party && (
                  <div className="mt-2 text-sm text-slate-600">
                    {partyBal < -0.004 ? (
                      <>{t("advanceHeld")}: <b className="text-emerald-700">{money(-partyBal)}</b> · {t("advanceUseHint")}</>
                    ) : (
                      <>{t("balance")}: <b className={partyBal > 0 ? "text-orange-700" : ""}>{money(partyBal)}</b></>
                    )}
                    {partyOverdue > 0.5 && <> · <b className="text-orange-700">{t("overdueAmt").replace("{amt}", money(partyOverdue))}</b></>}
                  </div>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2 text-sm max-sm:hidden">
                <span className="text-slate-500">{t("date")}</span>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 min-h-0 w-44 py-1 text-sm" />
              </div>
              {!party && showDate && <Input type="date" className="mt-2 sm:hidden" value={date} onChange={(e) => setDate(e.target.value)} />}
              {party && lastSale && !editing && (
                <button
                  onClick={repeatLast}
                  className="mt-2 w-full rounded-[10px] border border-dashed border-emerald-300 bg-emerald-50 px-3 py-2 text-left text-sm text-emerald-800 hover:bg-emerald-100 max-sm:hidden"
                >
                  ↻ {t("repeatLast")} · {fmtDate(lastSale.date)} · {money(lastSale.total)}
                </button>
              )}
            </Card>
            {/* Item search box (F3). */}
            <Card className="max-sm:border-0 max-sm:bg-transparent max-sm:p-0 lg:p-3">
              <NoProducts className="mb-2" />
              <div className="ph-only mb-1.5 text-[13px] font-medium text-slate-500">{t("addItem")}</div>
              <div className="flex items-center gap-2">
                <kbd className="hidden rounded-[6px] border border-slate-300 px-1.5 py-0.5 text-[11px] font-bold text-slate-700 lg:inline">F3</kbd>
                <div className="min-w-0 flex-1"><ProductSearch onPick={(p) => addProduct(p)} autoFocus /></div>
              </div>
              {chips.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 text-[13px] font-medium text-slate-500">
                    {party && (partyProducts ?? []).length > 0 ? t("usuallyBuys").replace("{name}", party.name) : t("topProducts")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {chips.map((p, n) => (
                      <button
                        key={p.id}
                        onClick={() => addProduct(p)}
                        className={`${n >= 6 ? "ph-hide " : ""}${n >= 6 ? "lg:hidden " : ""}min-h-[36px] rounded-full border border-emerald-200 bg-emerald-100 px-3 py-1.5 text-sm font-semibold text-emerald-800 hover:border-emerald-700`}
                      >
                        + {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          </div>

          {/* Phone: one card per item. */}
          {rows.length > 0 && <div className="ph-only text-[13px] font-medium text-slate-500">{t("nItems").replace("{n}", String(rows.length))}</div>}
          <div className="ph-only">
            <div className="flex flex-col gap-2.5">
              {rows.map((r) => {
                const w = warnings(r);
                return (
                  <div key={r.key} className="rounded-[14px] border border-slate-200 bg-white px-3.5 py-3">
                    <div className="ph-only">
                      {/* Phone (as in the design): name and batch, − qty +, amount; batch, rate and discount behind "Change". */}
                      <div className="flex items-center gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[15px] font-bold">{r.line.name}</div>
                          <div className="text-xs text-slate-500">{[r.line.batchNo && `${t("batch")} ${r.line.batchNo}`, `${money(r.line.rate)} / ${r.line.unit}`, r.line.discountPct ? `${r.line.discountPct}% ${t("discount")}` : ""].filter(Boolean).join(" · ")}</div>
                        </div>
                        <div className="flex h-11 shrink-0 items-center overflow-hidden rounded-[10px] border border-slate-300">
                          <button className="h-11 w-9 bg-slate-100 text-lg" aria-label={t("less")} onClick={() => updateLine(r.key, { qty: Math.max(1, r.line.qty - 1) })}>−</button>
                          <span className="w-10 text-center text-base font-bold">{r.line.qty}</span>
                          <button className="h-11 w-9 bg-slate-100 text-lg" aria-label={t("more")} onClick={() => updateLine(r.key, { qty: r.line.qty + 1 })}>+</button>
                        </div>
                        <div className="w-[76px] shrink-0 text-right text-base font-bold">{money0(r.line.amount)}</div>
                      </div>
                      {w.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{w.map((x) => <Badge key={x} tone="red">{x}</Badge>)}</div>}
                      <div className="mt-1 flex gap-4 text-xs">
                        <button
                          className="line-change font-semibold text-emerald-700"
                          onClick={() => setOpenLines((s) => { const n = new Set(s); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })}
                        >
                          {openLines.has(r.key) ? t("close") : t("changeLine")}
                        </button>
                        <button className="text-slate-500" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>{t("remove")}</button>
                      </div>
                    </div>
                    <div className={`${openLines.has(r.key) ? "ph-only" : "hidden"} mt-2`}><div className="grid grid-cols-2 gap-2">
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
                  </div>
                );
              })}
            </div>
          </div>

          {/* PC and tablet: the bill as a table (as in the design). */}
          {rows.length > 0 && (
            <div className="ph-hide overflow-x-auto rounded-[14px] border border-slate-200 bg-white">
              <table id="bill-table" className="w-full min-w-[600px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                    <th className="px-3 py-2.5">{t("item")}</th>
                    <th className="px-2 py-2.5">{t("batchExpiry")}</th>
                    <th className="w-16 px-1.5 py-2.5 text-right">{t("qty")}</th>
                    <th className="w-20 px-1.5 py-2.5 text-right">{t("rate")}</th>
                    <th className="w-16 px-1.5 py-2.5 text-right">{t("discount")}</th>
                    <th className="w-12 px-1.5 py-2.5 text-right">GST</th>
                    <th className="w-24 px-2 py-2.5 text-right">{t("amount")}</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const w = warnings(r);
                    return (
                      <tr key={r.key} className="border-b border-slate-100 align-middle last:border-0">
                        <td className="min-w-[120px] px-3 py-2">
                          <div className="font-bold text-slate-900">{r.line.name}</div>
                          {w.length > 0 && <div className="mt-0.5 flex flex-wrap gap-1">{w.map((x) => <Badge key={x} tone="red">{x}</Badge>)}</div>}
                        </td>
                        <td className="px-2 py-2">
                          <select
                            aria-label={t("batch")}
                            value={r.line.batchId}
                            onChange={(e) => updateLine(r.key, { batchId: e.target.value })}
                            className="w-full max-w-[170px] rounded-[8px] border border-slate-200 bg-white px-1.5 py-1.5 text-[13px] text-slate-600"
                          >
                            {r.batches.map((b) => (
                              <option key={b.id} value={b.id}>{b.batchNo}{b.expiry ? ` · ${fmtDate(b.expiry)}` : ""} · {b.qty}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1.5 py-2"><NumInput aria-label={t("qty")} value={r.line.qty} onChange={(n) => updateLine(r.key, { qty: n })} className="h-9 min-h-0 px-2 py-1" /></td>
                        <td className="px-1.5 py-2"><NumInput aria-label="Rate" value={r.line.rate} onChange={(n) => updateLine(r.key, { rate: n })} className="h-9 min-h-0 px-2 py-1" /></td>
                        <td className="px-1.5 py-2"><NumInput aria-label={t("discount")} value={r.line.discountPct} onChange={(n) => updateLine(r.key, { discountPct: n })} className="h-9 min-h-0 px-2 py-1" /></td>
                        <td className="px-1.5 py-2 text-right text-slate-600">{r.line.gstRate}%</td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-bold">{money(r.line.amount)}</td>
                        <td className="pr-2 text-right">
                          <button className="px-1 text-xl text-slate-400 hover:text-red-600" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={t("remove")}>×</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > 0 && <p className="ph-hide text-[13px] text-slate-500">{t("ratesInclGst")}</p>}
        </div>

        {/* Right: the bill total and how he is paying. */}
        {/* On phones the total, payment buttons and save are in the bar at the bottom; only the split / udhaar boxes show here. */}
        <Card className="h-fit max-sm:border-0 max-sm:bg-transparent max-sm:p-0 lg:sticky lg:top-20 lg:p-5">
          <div className="ph-hide text-[13px] text-slate-500">{t("billTotalN").replace("{n}", String(rows.length))}</div>
          <div className="ph-hide text-[34px] font-bold leading-tight">{money(tot.total)}</div>
          <div className="ph-hide mt-1 text-sm">
            <div className={showTax ? "space-y-1" : "hidden"}>
              <Row label={t("taxable")} value={money(tot.taxable)} />
              <Row label={t("tax")} value={money(tot.tax)} />
              <Row label={t("roundOff")} value={money(tot.roundOff)} />
            </div>
            <button className="text-xs text-slate-500 underline" onClick={() => setShowTax((v) => !v)}>{t("gstDetails")} {showTax ? "▴" : "▾"}</button>
          </div>
          {isEstimate ? (
            <div className="mt-4 grid gap-2">
              <Field label={t("validTill")}><Input type="date" value={validTill} onChange={(e) => setValidTill(e.target.value)} /></Field>
              <Field label={t("notes")}><Input value={estNote} onChange={(e) => setEstNote(e.target.value)} /></Field>
            </div>
          ) : (<>
          <div className="ph-hide mt-4 text-[15px] font-bold">{t("howPaying")}</div>
          <div id="pay-modes" className="ph-hide mt-2 grid grid-cols-2 gap-2">
            {(["cash", "upi", "credit", "mix"] as const).map((m) => (
              <button key={m} onClick={() => setPayMode(m)} className={`h-11 rounded-[10px] text-[15px] font-semibold ${payMode === m ? "border-2 border-emerald-700 bg-emerald-100 text-emerald-800" : "border border-slate-300 bg-white text-slate-900"}`}>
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
            <div className="mt-3 space-y-2 rounded-[12px] bg-orange-50 p-3">
              <div className="text-sm text-orange-800">
                {party ? t("newUdhaarBal").replace("{amt}", money(partyBal + credit)) : `${t("credit")} ${money(credit)}`}
                {party && partyOverdue > 0.5 && <> {t("alreadyOverdue").replace("{name}", party.name).replace("{amt}", money(partyOverdue))}</>}
              </div>
              <Field label={t("dueDate")}><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
              <Field label={t("season")}><Input placeholder="Kharif 2027 harvest" value={season} onChange={(e) => setSeason(e.target.value)} /></Field>
              {overLimit && <Badge tone="red">{t("overLimit")}</Badge>}
              {creditStopped && <Badge tone="red">{t("creditStopped").replace("{n}", String(partyLate))}</Badge>}
            </div>
          )}
          </>)}
          {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
          <Button id="save-bill" className="ph-hide mt-5 h-14 w-full rounded-[14px] text-lg" disabled={busy || rows.length === 0} onClick={save}>
            <span className="lg:hidden">{t(isEstimate ? "saveEstimate" : "saveBill")} · {money(tot.total)}</span>
            <span className="hidden lg:inline">{t(isEstimate ? "saveEstimate" : editing ? "saveBill" : "saveAndPrint")}</span>
            <kbd className="ml-2 hidden rounded-[5px] border border-white/50 px-1.5 text-xs font-semibold lg:inline">F9</kbd>
          </Button>
        </Card>
      </div>
      {rows.length > 0 && (
        <div className="ph-only no-print">
          {/* Phone: the save button stays above the bottom menu while adding items. */}
          <div className="h-32" />
          <div className="fixed inset-x-0 bottom-[64px] z-30 border-t border-slate-200 bg-white px-4 pb-3 pt-2.5">
            {!isEstimate && (
              <div className="mb-2.5 grid grid-cols-4 gap-2">
                {(["cash", "upi", "credit", "mix"] as const).map((m) => (
                  <button key={m} onClick={() => setPayMode(m)} className={`h-10 rounded-[10px] text-[15px] font-semibold ${payMode === m ? "border-2 border-emerald-700 bg-emerald-100 text-emerald-800" : "border border-slate-300 bg-white text-slate-900"}`}>
                    {m === "mix" ? t("mix") : m === "credit" ? t("creditShort") : t(m)}
                  </button>
                ))}
              </div>
            )}
            {err && <p className="mb-1 text-sm text-red-600">{err}</p>}
            <button
              id="ph-save"
              className="flex h-14 w-full items-center justify-between rounded-[14px] bg-emerald-700 px-[18px] text-lg font-bold text-white disabled:bg-emerald-300"
              disabled={busy}
              onClick={() => document.getElementById("save-bill")?.click()}
            >
              <span>{t(isEstimate ? "saveEstimate" : "saveBill")}</span>
              <span>{money0(tot.total)}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Phone header for the bill screen: "← New bill" with the bill date on the right. */
function ScreenHead({ title, dateLabel, onDate }: { title: string; dateLabel: string; onDate: () => void }) {
  useScreen({
    title,
    right: (
      <button onClick={onDate} className="flex items-center gap-0.5 px-2 text-[13px] text-slate-500">
        {dateLabel} <Icon name="chevron" size={14} />
      </button>
    ),
  });
  return null;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
}

/** Whole rupees when there are no paise, as on the design (₹4,386). */
function money0(n: number): string {
  return Math.abs(n - Math.round(n)) < 0.005 ? money(n).replace(/\.00$/, "") : money(n);
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-slate-600">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}


/** Payment rating from his open bills: A on time, B late, C very late or over limit. */
function RatingBadge({ r }: { r: Rating }) {
  const { t } = useApp();
  const tone = r === "A" ? "bg-emerald-100 text-emerald-800" : r === "B" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800";
  return <span title={t(`rating${r}Short`)} className={`rating-badge shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${tone}`}>{r}</span>;
}
