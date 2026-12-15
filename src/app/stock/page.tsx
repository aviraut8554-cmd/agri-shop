"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import * as XLSX from "xlsx";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select, Stat, Table } from "@/components/ui";
import { addDays, daysBetween, fmtDate, money, r2 } from "@/lib/calc";
import { allRows, db, today } from "@/lib/db";
import { adjustStock, stockByBatch } from "@/lib/ops";
import { matchScore } from "@/lib/search";
import type { Batch, MoveReason, Product } from "@/lib/types";

interface BRow {
  batch: Batch;
  product: Product;
  qty: number;
  purchaseId?: string;
}

async function load() {
  const [products, batches, q, purchases] = await Promise.all([allRows(db.products), allRows(db.batches), stockByBatch(), allRows(db.purchases)]);
  const pmap = new Map(products.map((p) => [p.id, p]));
  const boughtIn = new Map<string, string>();
  for (const pu of purchases) if (pu.status === "active") for (const i of pu.items) boughtIn.set(i.batchId, pu.id);
  const rows: BRow[] = [];
  for (const b of batches) {
    const p = pmap.get(b.productId);
    if (!p || p.deleted || b.deleted) continue;
    rows.push({ batch: b, product: p, qty: q.get(b.id) ?? 0, purchaseId: boughtIn.get(b.id) });
  }
  return { rows, products: products.filter((p) => !p.deleted) };
}

export default function StockPage() {
  const { t, can } = useApp();
  const data = useLiveQuery(load, []);
  const [tab, setTab] = useState<"all" | "expiry" | "low">("expiry");
  const [days, setDays] = useState(90);
  const [q, setQ] = useState("");
  const [adj, setAdj] = useState<BRow | null>(null);
  const td = today();
  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return (data?.rows ?? []).filter((r) => !s || matchScore(s, [r.product.name, r.product.nameLocal, r.product.company, r.batch.batchNo]) > 0);
  }, [data, q]);
  const inStock = rows.filter((r) => r.qty > 0);
  const expiring = inStock
    .filter((r) => r.batch.expiry && r.batch.expiry <= addDays(td, days))
    .sort((a, b) => a.batch.expiry.localeCompare(b.batch.expiry));
  const byProduct = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of data?.rows ?? []) m.set(r.product.id, r2((m.get(r.product.id) ?? 0) + r.qty));
    return m;
  }, [data]);
  if (!data) return <>{<PageTitle>{t("stock")}</PageTitle>}<div className="py-10 text-center text-slate-500" role="status">{t("loadingData")}</div></>;
  const low = (data?.products ?? []).filter((p) => p.active && (byProduct.get(p.id) ?? 0) <= p.reorderLevel);
  const value = inStock.reduce((s, r) => s + r.qty * r.batch.purchaseRate, 0);

  const exportXlsx = () => {
    const sheet = XLSX.utils.json_to_sheet(
      inStock.map((r) => ({
        Product: r.product.name,
        Company: r.product.company,
        Category: r.product.category,
        Batch: r.batch.batchNo,
        Expiry: r.batch.expiry,
        Qty: r.qty,
        Unit: r.product.unit,
        MRP: r.product.mrp,
        ...(can("seeCost") ? { PurchaseRate: r.batch.purchaseRate, Value: r2(r.qty * r.batch.purchaseRate) } : {}),
      })),
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "Stock");
    XLSX.writeFile(wb, `stock-${td}.xlsx`);
  };

  return (
    <>
      <PageTitle action={<Button variant="secondary" onClick={exportXlsx}>{t("exportExcel")}</Button>}>{t("stock")}</PageTitle>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {can("seeCost") && <Stat label={t("stockValue")} value={money(value)} />}
        <Stat label={t("expired")} value={inStock.filter((r) => r.batch.expiry && r.batch.expiry < td).length} tone="red" />
        <Stat label={`${t("expiringSoon")} (90)`} value={inStock.filter((r) => r.batch.expiry && r.batch.expiry >= td && r.batch.expiry <= addDays(td, 90)).length} tone="amber" />
        <Stat label={t("lowStock")} value={low.length} tone="amber" />
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        {(["expiry", "low", "all"] as const).map((x) => (
          <button key={x} onClick={() => setTab(x)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === x ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white"}`}>
            {x === "expiry" ? t("expiringSoon") : x === "low" ? t("lowStock") : t("all")}
          </button>
        ))}
        <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        {tab === "expiry" && (
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-32">
            {[30, 60, 90, 180].map((d) => <option key={d} value={d}>{d} {t("days")}</option>)}
          </Select>
        )}
      </div>
      <Card>
        {tab === "low" ? (
          low.length === 0 ? <Empty>{t("noData")}</Empty> : (
            <Table>
              <thead><tr><th>{t("name")}</th><th>{t("company")}</th><th className="text-right">{t("stock")}</th><th className="text-right">{t("reorderLevel")}</th></tr></thead>
              <tbody>
                {low.map((p) => (
                  <tr key={p.id}><td>{p.name}</td><td>{p.company}</td><td className="text-right">{byProduct.get(p.id) ?? 0} {p.unit}</td><td className="text-right">{p.reorderLevel}</td></tr>
                ))}
              </tbody>
            </Table>
          )
        ) : (
          <BatchTable rows={tab === "expiry" ? expiring : inStock} onAdjust={setAdj} />
        )}
      </Card>
      {adj && <AdjustModal row={adj} onClose={() => setAdj(null)} />}
    </>
  );
}

function BatchTable({ rows, onAdjust }: { rows: BRow[]; onAdjust: (r: BRow) => void }) {
  const { t, can } = useApp();
  const td = today();
  if (!rows.length) return <Empty>{t("noData")}</Empty>;
  return (
    <Table>
      <thead>
        <tr>
          <th>{t("name")}</th>
          <th className="ph-hide">{t("company")}</th>
          <th>{t("batch")}</th>
          <th>{t("expiry")}</th>
          <th className="text-right">{t("qty")}</th>
          {can("seeCost") && <th className="ph-hide text-right">{t("stockValue")}</th>}
          <th></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const left = r.batch.expiry ? daysBetween(td, r.batch.expiry) : null;
          return (
            <tr key={r.batch.id}>
              <td>{r.product.name}</td>
              <td className="ph-hide">{r.product.company}</td>
              <td>{r.batch.batchNo}</td>
              <td>
                {fmtDate(r.batch.expiry)}{" "}
                {left !== null && (left < 0 ? <Badge tone="red">{t("expired")}</Badge> : left <= 90 ? <Badge tone="amber">{left} {t("days")}</Badge> : null)}
              </td>
              <td className="text-right">{r.qty} {r.product.unit}</td>
              {can("seeCost") && <td className="ph-hide text-right">{money(r.qty * r.batch.purchaseRate)}</td>}
              <td className="whitespace-nowrap text-right">
                {left !== null && left <= 90 && r.qty > 0 && r.purchaseId && can("purchase") && (
                  <Link className="mr-3 text-amber-800 underline" href={`/purchases/?id=${r.purchaseId}&return=1`}>{t("returnToSupplier")}</Link>
                )}
                <button className="text-emerald-800 underline" onClick={() => onAdjust(r)}>{t("adjust")}</button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

function AdjustModal({ row, onClose }: { row: BRow; onClose: () => void }) {
  const { t, ctx } = useApp();
  const [reason, setReason] = useState<MoveReason>("damage");
  const [qty, setQty] = useState(0);
  const [counted, setCounted] = useState(row.qty);
  const [note, setNote] = useState("");
  const change = reason === "count" ? r2(counted - row.qty) : -Math.abs(qty);
  return (
    <Modal open onClose={onClose} title={`${t("adjust")} — ${row.product.name} (${row.batch.batchNo})`}>
      <div className="grid gap-3">
        <div className="text-sm text-slate-600">{t("stock")}: {row.qty} {row.product.unit}</div>
        <Field label={t("reason")}>
          <Select value={reason} onChange={(e) => setReason(e.target.value as MoveReason)}>
            <option value="damage">{t("reasonDamage")}</option>
            <option value="leakage">{t("reasonLeakage")}</option>
            <option value="sample">{t("reasonSample")}</option>
            <option value="count">{t("reasonCount")}</option>
          </Select>
        </Field>
        {reason === "count" ? (
          <Field label={t("physicalQty")}><NumInput value={counted} onChange={setCounted} /></Field>
        ) : (
          <Field label={`${t("qty")} (−)`}><NumInput value={qty} onChange={setQty} /></Field>
        )}
        <Field label={t("notes")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="text-sm">{t("change")}: <b>{change > 0 ? "+" : ""}{change}</b></div>
        <Button
          disabled={change === 0}
          onClick={async () => {
            await adjustStock(ctx, row.batch, change, reason, note);
            onClose();
          }}
        >
          {t("save")}
        </Button>
      </div>
    </Modal>
  );
}
