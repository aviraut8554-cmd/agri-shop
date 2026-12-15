"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { useLiveQuery } from "dexie-react-hooks";
import * as XLSX from "xlsx";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Empty, Input, PageTitle, Select, Table } from "@/components/ui";
import { addDays, gstSummary, money, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import type { Party, Product, Purchase, Sale } from "@/lib/types";
import { ExportBar } from "@/components/Export";
import { AgeingReport, RateHistoryReport, SeasonReport, StockValueReport, TallyEinvoice } from "@/components/reports2";

type Group = "day" | "product" | "company" | "category" | "farmer" | "village" | "staff";

async function load(from: string, to: string) {
  const [sales, purchases, products, parties, batches, returns] = await Promise.all([
    db.sales.where("date").between(from, to, true, true).toArray(),
    db.purchases.where("date").between(from, to, true, true).toArray(),
    db.products.toArray(),
    db.parties.toArray(),
    db.batches.toArray(),
    db.returns.where("date").between(from, to, true, true).toArray(),
  ]);
  return {
    sales: sales.filter((s) => s.status === "active"),
    purchases: purchases.filter((p) => p.status === "active"),
    products: new Map(products.map((p) => [p.id, p])),
    parties: new Map(parties.map((p) => [p.id, p])),
    cost: new Map(batches.map((b) => [b.id, b.purchaseRate])),
    returns: returns.filter((r) => !r.deleted),
  };
}

type Tab = "sales" | "gst" | "receivable" | "payable" | "stockValue" | "season" | "rates" | "tally";
const TABS: { id: Tab; label: string; perm?: "allReports" | "seeCost" }[] = [
  { id: "sales", label: "salesReport" },
  { id: "gst", label: "gstReport", perm: "allReports" },
  { id: "receivable", label: "receivableAgeing", perm: "allReports" },
  { id: "payable", label: "payableAgeing", perm: "allReports" },
  { id: "stockValue", label: "stockValueReport", perm: "seeCost" },
  { id: "season", label: "seasonCompare", perm: "seeCost" },
  { id: "rates", label: "rateHistory", perm: "seeCost" },
  { id: "tally", label: "tallyEinvoice", perm: "allReports" },
];

export default function Page() {
  return (
    <Suspended>
      <ReportsPage />
    </Suspended>
  );
}

function ReportsPage() {
  const { t, can } = useApp();
  const full = can("allReports");
  const params = useSearchParams();
  const [fromSel, setFrom] = useState(params.get("from") || addDays(today(), -30));
  const [toSel, setTo] = useState(params.get("to") || today());
  // Billing staff see today's sales only.
  const from = full ? fromSel : today();
  const to = full ? toSel : today();
  const [tabSel, setTab] = useState<Tab>("sales");
  const tabs = TABS.filter((x) => !x.perm || can(x.perm));
  const tab = tabs.some((x) => x.id === tabSel) ? tabSel : "sales";
  const datesUsed = ["sales", "gst", "tally"].includes(tab);
  const data = useLiveQuery(() => load(from, to), [from, to]);
  return (
    <>
      <PageTitle
        action={
          <div className="flex flex-wrap gap-2">
            {full && datesUsed && (
              <>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
              </>
            )}
            <ExportBar targetId="report-area" fileName={`${tab}-${from}-${to}`} />
          </div>
        }
      >
        {t("reports")}
      </PageTitle>
      {!full && <p className="mb-3 text-sm text-slate-500">{t("staffTodayOnly")}</p>}
      {tabs.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {tabs.map((x) => (
            <button key={x.id} onClick={() => setTab(x.id)} className={`${x.id !== "sales" && tab !== x.id ? "ph-hide " : ""}rounded-lg px-3 py-2 text-sm font-semibold ${tab === x.id ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white"}`}>
              {t(x.label)}
            </button>
          ))}
        </div>
      )}
      <div id="report-area" className="bg-slate-50">
        {tab === "sales" && data && <SalesReport {...data} from={from} to={to} />}
        {tab === "gst" && data && <GstReport {...data} from={from} to={to} />}
        {tab === "receivable" && <AgeingReport type="farmer" />}
        {tab === "payable" && <AgeingReport type="supplier" />}
        {tab === "stockValue" && <StockValueReport />}
        {tab === "season" && <SeasonReport />}
        {tab === "rates" && <RateHistoryReport />}
        {tab === "tally" && data && <TallyEinvoice {...data} from={from} to={to} />}
      </div>
    </>
  );
}

function download(sheets: Record<string, Record<string, unknown>[]>, name: string) {
  const wb = XLSX.utils.book_new();
  for (const [k, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{}]), k.slice(0, 31));
  XLSX.writeFile(wb, name);
}

function aggregate(
  sales: Sale[],
  products: Map<string, Product>,
  parties: Map<string, Party>,
  cost: Map<string, number>,
  group: Group,
  t: (k: string) => string,
) {
  const m = new Map<string, { key: string; bills: Set<string>; qty: number; taxable: number; amount: number; cost: number }>();
  for (const s of sales) {
    const party = parties.get(s.partyId);
    for (const i of s.items) {
      const p = products.get(i.productId);
      const key =
        group === "day" ? s.date :
        group === "product" ? i.name :
        group === "company" ? p?.company || "—" :
        group === "category" ? t(p?.category ?? "other") :
        group === "farmer" ? s.partyName :
        group === "village" ? party?.village || "—" :
        s.createdBy || "—";
      const r = m.get(key) ?? { key, bills: new Set<string>(), qty: 0, taxable: 0, amount: 0, cost: 0 };
      r.bills.add(s.id);
      r.qty += i.qty;
      r.taxable += i.taxable;
      r.amount += i.amount;
      r.cost += (cost.get(i.batchId) ?? 0) * i.qty;
      m.set(key, r);
    }
  }
  return [...m.values()]
    .map((r) => ({ ...r, bills: r.bills.size, profit: r2(r.taxable - r.cost) }))
    .sort((a, b) => (group === "day" ? a.key.localeCompare(b.key) : b.amount - a.amount));
}

export type ReportData = Awaited<ReturnType<typeof load>>;

function SalesReport({ sales, products, parties, cost, returns, from, to }: Awaited<ReturnType<typeof load>> & { from: string; to: string }) {
  const { t, can } = useApp();
  const [group, setGroup] = useState<Group>("product");
  const rows = useMemo(() => aggregate(sales, products, parties, cost, group, t), [sales, products, parties, cost, group, t]);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const saleReturns = returns.filter((r) => r.kind === "sale").reduce((s, r) => s + r.total, 0);
  const showQty = group === "product";
  return (
    <Card
      action={
        <div className="flex gap-2">
          <Select value={group} onChange={(e) => setGroup(e.target.value as Group)} className="w-44">
            {(["product", "company", "category", "day", "farmer", "village", "staff"] as Group[]).map((g) => (
              <option key={g} value={g}>{t("by" + g[0].toUpperCase() + g.slice(1))}</option>
            ))}
          </Select>
          <Button
            variant="secondary"
            onClick={() =>
              download(
                { Sales: rows.map((r) => ({ [group]: r.key, Bills: r.bills, Qty: r.qty, Taxable: r2(r.taxable), Amount: r2(r.amount), ...(can("seeCost") ? { Profit: r.profit } : {}) })) },
                `sales-${group}-${from}-${to}.xlsx`,
              )
            }
          >
            {t("exportExcel")}
          </Button>
        </div>
      }
      title={saleReturns > 0 ? `${t("salesReport")} · ${money(total)} − ${t("returns")} ${money(saleReturns)} = ${money(total - saleReturns)}` : `${t("salesReport")} · ${money(total)}`}
    >
      {rows.length === 0 ? <Empty>{t("noData")}</Empty> : (
        <Table>
          <thead>
            <tr>
              <th></th>
              <th className="text-right">{t("bills")}</th>
              {showQty && <th className="text-right">{t("qty")}</th>}
              <th className="text-right">{t("taxable")}</th>
              <th className="text-right">{t("amount")}</th>
              {can("seeCost") && <th className="text-right">{t("profit")}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.key}</td>
                <td className="text-right">{r.bills}</td>
                {showQty && <td className="text-right">{r2(r.qty)}</td>}
                <td className="text-right">{money(r.taxable)}</td>
                <td className="text-right font-semibold">{money(r.amount)}</td>
                {can("seeCost") && <td className="text-right">{money(r.profit)}</td>}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

function GstReport({ sales, purchases, parties, returns, from, to }: Awaited<ReturnType<typeof load>> & { from: string; to: string }) {
  const { t } = useApp();
  const b2b = sales.filter((s) => parties.get(s.partyId)?.gstin);
  const b2c = sales.filter((s) => !parties.get(s.partyId)?.gstin);
  const rateRows = (list: (Sale | Purchase)[]) => {
    const m = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
    for (const s of list)
      for (const g of gstSummary(s.items, !!s.interState)) {
        const r = m.get(g.rate) ?? { rate: g.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
        r.taxable += g.taxable; r.cgst += g.cgst; r.sgst += g.sgst; r.igst += g.igst;
        m.set(g.rate, r);
      }
    return [...m.values()].sort((a, b) => a.rate - b.rate).map((r) => ({ ...r, taxable: r2(r.taxable), cgst: r2(r.cgst), sgst: r2(r.sgst), igst: r2(r.igst) }));
  };
  const hsn = useMemo(() => {
    const m = new Map<string, { hsn: string; rate: number; qty: number; taxable: number; tax: number }>();
    for (const s of sales)
      for (const i of s.items) {
        const k = `${i.hsn}|${i.gstRate}`;
        const r = m.get(k) ?? { hsn: i.hsn || "—", rate: i.gstRate, qty: 0, taxable: 0, tax: 0 };
        r.qty += i.qty; r.taxable += i.taxable; r.tax += i.tax;
        m.set(k, r);
      }
    return [...m.values()].map((r) => ({ ...r, taxable: r2(r.taxable), tax: r2(r.tax) }));
  }, [sales]);
  const out = rateRows(sales);
  const inn = rateRows(purchases);
  const sum = (rs: { taxable: number; cgst: number; sgst: number; igst: number }[]) =>
    rs.reduce((a, r) => ({ taxable: a.taxable + r.taxable, tax: a.tax + r.cgst + r.sgst + r.igst }), { taxable: 0, tax: 0 });
  const saleMap = new Map(sales.map((x) => [x.id, x]));
  const asDocs = (kind: "sale" | "purchase") =>
    returns
      .filter((r) => r.kind === kind)
      .map((r) => ({ items: r.items, interState: saleMap.get(r.refId)?.interState ?? 0 }) as unknown as Sale);
  const cn = rateRows(asDocs("sale"));
  const dn = rateRows(asDocs("purchase"));
  const o = sum(out);
  const i = sum(inn);
  const c = sum(cn);
  const d = sum(dn);
  const saleReturns = returns.filter((r) => r.kind === "sale").reduce((sum, r) => sum + r.total, 0);
  const exportAll = () =>
    download(
      {
        B2B: b2b.map((s) => ({ GSTIN: parties.get(s.partyId)?.gstin, Name: s.partyName, Invoice: s.billNo, Date: s.date, Value: s.total, Taxable: s.taxable, Tax: s.tax, Place: s.partyState })),
        B2C_by_rate: rateRows(b2c),
        HSN: hsn,
        Purchases: purchases.map((p) => ({ Supplier: p.supplierName, GSTIN: parties.get(p.supplierId)?.gstin, Bill: p.billNo, Date: p.date, Taxable: p.taxable, Tax: p.tax, Total: p.total })),
        Credit_notes: returns.filter((r) => r.kind === "sale").map((r) => ({ No: r.creditNoteNo, Date: r.date, AgainstBill: r.refNo, Value: r.total })),
        Summary_3B: [{ OutwardTaxable: r2(o.taxable - c.taxable), OutwardTax: r2(o.tax - c.tax), ITC: r2(i.tax - d.tax), NetTax: r2(o.tax - c.tax - (i.tax - d.tax)) }],
      },
      `gst-${from}-${to}.xlsx`,
    );
  return (
    <div className="grid gap-4">
      <Card title={t("gstr3b")} action={<Button variant="secondary" onClick={exportAll}>{t("exportExcel")}</Button>}>
        <div className="grid gap-2 text-sm sm:grid-cols-4">
          <div>{t("outwardTaxable")}<div className="text-lg font-bold">{money(o.taxable - c.taxable)}</div></div>
          <div>{t("outputTax")}<div className="text-lg font-bold">{money(o.tax - c.tax)}</div></div>
          <div>{t("itc")}<div className="text-lg font-bold">{money(i.tax - d.tax)}</div></div>
          <div>{t("netTax")}<div className="text-lg font-bold">{money(o.tax - c.tax - (i.tax - d.tax))}</div></div>
        </div>
        {saleReturns > 0 && <p className="mt-2 text-xs text-slate-500">{t("cnDeducted").replace("{amt}", money(saleReturns))}</p>}
      </Card>
      <Card title={t("outwardByRate")}>
        <RateTable rows={out} />
      </Card>
      <Card title={t("hsnSummary")}>
        {hsn.length === 0 ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>HSN</th><th className="text-right">GST %</th><th className="text-right">{t("qty")}</th><th className="text-right">{t("taxable")}</th><th className="text-right">{t("tax")}</th></tr></thead>
            <tbody>{hsn.map((h) => <tr key={h.hsn + h.rate}><td>{h.hsn}</td><td className="text-right">{h.rate}</td><td className="text-right">{r2(h.qty)}</td><td className="text-right">{money(h.taxable)}</td><td className="text-right">{money(h.tax)}</td></tr>)}</tbody>
          </Table>
        )}
      </Card>
      <Card title={t("inwardByRate")}>
        <RateTable rows={inn} />
      </Card>
      <p className="text-xs text-slate-500">{t("caNote")}</p>
    </div>
  );
}

function RateTable({ rows }: { rows: { rate: number; taxable: number; cgst: number; sgst: number; igst: number }[] }) {
  const { t } = useApp();
  if (!rows.length) return <Empty>{t("noData")}</Empty>;
  return (
    <Table>
      <thead><tr><th>GST %</th><th className="text-right">{t("taxable")}</th><th className="text-right">CGST</th><th className="text-right">SGST</th><th className="text-right">IGST</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.rate}><td>{r.rate}%</td><td className="text-right">{money(r.taxable)}</td><td className="text-right">{money(r.cgst)}</td><td className="text-right">{money(r.sgst)}</td><td className="text-right">{money(r.igst)}</td></tr>)}</tbody>
    </Table>
  );
}
