"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import * as XLSX from "xlsx";
import { useApp } from "./AppProvider";
import { Badge, Button, Card, Empty, Field, Input, NumInput, Select, Table } from "./ui";
import { ShareBar } from "./charts";
import { ProductSearch } from "./pickers";
import { fmtDate, money, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { ageing, currentSeason, rateHistory, seasonRange, stockValueBy, type Season } from "@/lib/ops2";
import { downloadText, einvoiceJson, einvoiceProblems, ewayBillJson, tallyXml, type Transport } from "@/lib/exports";
import type { Party, Product, Purchase, Return, Sale } from "@/lib/types";

function xlsx(sheets: Record<string, Record<string, unknown>[]>, name: string) {
  const wb = XLSX.utils.book_new();
  for (const [k, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{}]), k.slice(0, 31));
  XLSX.writeFile(wb, name);
}

/* ---------------- Ageing ---------------- */

export function AgeingReport({ type }: { type: "farmer" | "supplier" }) {
  const { t } = useApp();
  const rows = useLiveQuery(() => ageing(type), [type]);
  if (!rows) return <p className="text-slate-500">…</p>;
  const sum = (k: "notDue" | "d30" | "d60" | "d90" | "over90" | "total") => r2(rows.reduce((s, r) => s + r[k], 0));
  const cols = ["notDue", "d30", "d60", "d90", "over90"] as const;
  return (
    <Card
      title={`${t(type === "farmer" ? "receivableAgeing" : "payableAgeing")} · ${money(sum("total"))}`}
      action={
        <Button
          variant="secondary"
          onClick={() =>
            xlsx(
              { Ageing: rows.map((r) => ({ Name: r.party.name, Village: r.party.village, Phone: r.party.phone, NotDue: r.notDue, "1-30": r.d30, "31-60": r.d60, "61-90": r.d90, "90+": r.over90, Total: r.total })) },
              `${type}-ageing-${today()}.xlsx`,
            )
          }
        >
          {t("exportExcel")}
        </Button>
      }
    >
      <p className="mb-2 text-xs text-slate-500">{t("ageingHint")}</p>
      {rows.length === 0 ? <Empty>{t("noData")}</Empty> : (
        <Table>
          <thead>
            <tr>
              <th>{t(type === "farmer" ? "farmer" : "supplier")}</th>
              <th className="text-right">{t("notDueYet")}</th>
              <th className="text-right">1–30</th>
              <th className="text-right">31–60</th>
              <th className="text-right">61–90</th>
              <th className="text-right">90+</th>
              <th className="text-right">{t("total")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.party.id}>
                <td><Link className="text-emerald-800 underline" href={`/party/?id=${r.party.id}`}>{r.party.name}</Link>{r.party.village && <div className="text-xs text-slate-500">{r.party.village}</div>}</td>
                {cols.map((c) => <td key={c} className={`text-right ${c === "over90" && r[c] > 0 ? "font-semibold text-red-700" : ""}`}>{r[c] ? money(r[c]) : "—"}</td>)}
                <td className="text-right font-semibold">{money(r.total)}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td>{t("total")}</td>
              {cols.map((c) => <td key={c} className="text-right">{money(sum(c))}</td>)}
              <td className="text-right">{money(sum("total"))}</td>
            </tr>
          </tbody>
        </Table>
      )}
    </Card>
  );
}

/* ---------------- Stock value ---------------- */

export function StockValueReport() {
  const { t } = useApp();
  const [group, setGroup] = useState<"category" | "company">("category");
  const rows = useLiveQuery(() => stockValueBy(group), [group]);
  const total = (rows ?? []).reduce((s, r) => s + r.value, 0);
  const max = Math.max(0, ...(rows ?? []).map((r) => r.value));
  return (
    <Card
      title={`${t("stockValueReport")} · ${money(total)}`}
      action={
        <div className="flex gap-2">
          <Select value={group} onChange={(e) => setGroup(e.target.value as "category" | "company")} className="w-40">
            <option value="category">{t("byCategory")}</option>
            <option value="company">{t("byCompany")}</option>
          </Select>
          <Button variant="secondary" onClick={() => xlsx({ StockValue: (rows ?? []).map((r) => ({ [group]: r.key, Products: r.items, Qty: r.qty, CostValue: r.value, MrpValue: r.mrpValue })) }, `stock-value-${today()}.xlsx`)}>
            {t("exportExcel")}
          </Button>
        </div>
      }
    >
      {!rows?.length ? <Empty>{t("noData")}</Empty> : (
        <Table>
          <thead><tr><th></th><th className="text-right">{t("products")}</th><th className="text-right">{t("qty")}</th><th className="text-right">{t("costValue")}</th><th className="text-right">{t("mrpValue")}</th><th className="w-1/4"></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{group === "category" ? t(r.key) : r.key}</td>
                <td className="text-right">{r.items}</td>
                <td className="text-right">{r.qty}</td>
                <td className="text-right font-semibold">{money(r.value)}</td>
                <td className="text-right">{money(r.mrpValue)}</td>
                <td><ShareBar value={r.value} max={max} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="mt-2 text-xs text-slate-500">{t("stockValueNote")}</p>
    </Card>
  );
}

/* ---------------- Season comparison ---------------- */

interface SeasonTotals {
  sales: number;
  profit: number;
  bills: number;
  farmers: number;
  credit: number;
  byCat: Map<string, number>;
  byProduct: Map<string, { name: string; sales: number; qty: number }>;
}

async function seasonData(from: string, to: string): Promise<SeasonTotals> {
  const [sales, batches, products] = await Promise.all([db.sales.where("date").between(from, to, true, true).toArray(), db.batches.toArray(), db.products.toArray()]);
  const cost = new Map(batches.map((b) => [b.id, b.purchaseRate]));
  const pmap = new Map(products.map((p) => [p.id, p]));
  const r: SeasonTotals = { sales: 0, profit: 0, bills: 0, farmers: 0, credit: 0, byCat: new Map(), byProduct: new Map() };
  const farmers = new Set<string>();
  for (const s of sales) {
    if (s.status !== "active") continue;
    r.bills++;
    r.sales += s.total;
    r.credit += s.credit;
    if (s.partyId) farmers.add(s.partyId);
    for (const i of s.items) {
      r.profit += i.taxable - (cost.get(i.batchId) ?? 0) * i.qty;
      const cat = pmap.get(i.productId)?.category ?? "other";
      r.byCat.set(cat, (r.byCat.get(cat) ?? 0) + i.amount);
      const p = r.byProduct.get(i.productId) ?? { name: i.name, sales: 0, qty: 0 };
      p.sales += i.amount;
      p.qty += i.qty;
      r.byProduct.set(i.productId, p);
    }
  }
  r.farmers = farmers.size;
  return r;
}

function change(a: number, b: number) {
  if (!b) return null;
  return Math.round(((a - b) / Math.abs(b)) * 100);
}

function Change({ a, b, goodUp = true }: { a: number; b: number; goodUp?: boolean }) {
  const c = change(a, b);
  if (c === null) return <span className="text-slate-400">—</span>;
  const good = c === 0 ? null : (c > 0) === goodUp;
  return <span className={good === null ? "text-slate-500" : good ? "text-emerald-700" : "text-red-700"}>{c > 0 ? "▲" : c < 0 ? "▼" : "•"} {Math.abs(c)}%</span>;
}

export function SeasonReport() {
  const { t } = useApp();
  const cur = currentSeason();
  const [season, setSeason] = useState<Season>(cur.season);
  const [yearA, setYearA] = useState(cur.year);
  const [yearB, setYearB] = useState(cur.year - 1);
  const [sameDays, setSameDays] = useState(true);
  const ranges = useMemo(() => {
    const a = seasonRange(season, yearA);
    const b = seasonRange(season, yearB);
    const td = today();
    if (sameDays && a.to > td && a.from <= td) {
      // Season in progress: compare the same number of days of last season.
      const days = Math.round((Date.parse(td) - Date.parse(a.from)) / 86400000);
      const bTo = new Date(Date.parse(b.from) + days * 86400000).toISOString().slice(0, 10);
      return { a: { from: a.from, to: td }, b: { from: b.from, to: bTo }, partial: true };
    }
    return { a, b, partial: false };
  }, [season, yearA, yearB, sameDays]);
  const data = useLiveQuery(async () => ({ a: await seasonData(ranges.a.from, ranges.a.to), b: await seasonData(ranges.b.from, ranges.b.to) }), [ranges]);
  const years = Array.from({ length: 6 }, (_, i) => cur.year - i);
  const label = (y: number) => (season === "rabi" ? `${y}-${String(y + 1).slice(2)}` : String(y));
  const products = useMemo(() => {
    if (!data) return [];
    const ids = new Set([...data.a.byProduct.keys(), ...data.b.byProduct.keys()]);
    return [...ids]
      .map((id) => ({ id, name: data.a.byProduct.get(id)?.name ?? data.b.byProduct.get(id)?.name ?? "", a: data.a.byProduct.get(id), b: data.b.byProduct.get(id) }))
      .sort((x, y) => (y.a?.sales ?? 0) + (y.b?.sales ?? 0) - (x.a?.sales ?? 0) - (x.b?.sales ?? 0))
      .slice(0, 20);
  }, [data]);
  const cats = data ? [...new Set([...data.a.byCat.keys(), ...data.b.byCat.keys()])] : [];
  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("season")}>
            <Select value={season} onChange={(e) => setSeason(e.target.value as Season)} className="w-40">
              <option value="kharif">{t("kharif")}</option>
              <option value="rabi">{t("rabi")}</option>
              <option value="summer">{t("summerSeason")}</option>
            </Select>
          </Field>
          <Field label={t("thisSeason")}>
            <Select value={yearA} onChange={(e) => setYearA(Number(e.target.value))} className="w-32">{years.map((y) => <option key={y} value={y}>{label(y)}</option>)}</Select>
          </Field>
          <Field label={t("comparedWith")}>
            <Select value={yearB} onChange={(e) => setYearB(Number(e.target.value))} className="w-32">{years.map((y) => <option key={y} value={y}>{label(y)}</option>)}</Select>
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={sameDays} onChange={(e) => setSameDays(e.target.checked)} />{t("sameDaysSoFar")}</label>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {fmtDate(ranges.a.from)} – {fmtDate(ranges.a.to)} · {t("comparedWith")} {fmtDate(ranges.b.from)} – {fmtDate(ranges.b.to)}
        </p>
      </Card>
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {([["netSales", "sales", true], ["grossProfit", "profit", true], ["bills", "bills", true], ["activeFarmers", "farmers", true], ["creditGiven", "credit", false]] as const).map(([lbl, k, up]) => (
              <div key={k} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{t(lbl)}</div>
                <div className="mt-1 text-lg font-bold">{k === "bills" || k === "farmers" ? data.a[k] : money(data.a[k])}</div>
                <div className="text-xs text-slate-500">{label(yearB)}: {k === "bills" || k === "farmers" ? data.b[k] : money(data.b[k])} · <Change a={data.a[k]} b={data.b[k]} goodUp={up} /></div>
              </div>
            ))}
          </div>
          <Card title={t("byCategory")}>
            {!cats.length ? <Empty>{t("noData")}</Empty> : (
              <Table>
                <thead><tr><th></th><th className="text-right">{label(yearA)}</th><th className="text-right">{label(yearB)}</th><th className="text-right">{t("change")}</th></tr></thead>
                <tbody>{cats.map((c) => <tr key={c}><td>{t(c)}</td><td className="text-right">{money(data.a.byCat.get(c) ?? 0)}</td><td className="text-right">{money(data.b.byCat.get(c) ?? 0)}</td><td className="text-right"><Change a={data.a.byCat.get(c) ?? 0} b={data.b.byCat.get(c) ?? 0} /></td></tr>)}</tbody>
              </Table>
            )}
          </Card>
          <Card title={t("topProducts20")}>
            {!products.length ? <Empty>{t("noData")}</Empty> : (
              <Table>
                <thead><tr><th></th><th className="text-right">{t("qty")} {label(yearA)}</th><th className="text-right">{label(yearA)}</th><th className="text-right">{t("qty")} {label(yearB)}</th><th className="text-right">{label(yearB)}</th><th className="text-right">{t("change")}</th></tr></thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="text-right">{r2(p.a?.qty ?? 0)}</td>
                      <td className="text-right">{money(p.a?.sales ?? 0)}</td>
                      <td className="text-right">{r2(p.b?.qty ?? 0)}</td>
                      <td className="text-right">{money(p.b?.sales ?? 0)}</td>
                      <td className="text-right"><Change a={p.a?.sales ?? 0} b={p.b?.sales ?? 0} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <p className="text-xs text-slate-500">{t("seasonNote")}</p>
        </>
      )}
    </div>
  );
}

/* ---------------- Rate history ---------------- */

export function RateHistoryReport() {
  const { t } = useApp();
  const [product, setProduct] = useState<Product | null>(null);
  const rows = useLiveQuery(() => (product ? rateHistory(product.id) : Promise.resolve([])), [product?.id]);
  const best = (rows ?? []).reduce<number | null>((m, r) => (m === null || r.netRate < m ? r.netRate : m), null);
  return (
    <Card title={t("rateHistory")}>
      <ProductSearch onPick={setProduct} />
      {product && <p className="mt-3 text-sm font-semibold">{product.name} <span className="font-normal text-slate-500">· {product.company} · {product.packSize}</span></p>}
      {product && (!rows?.length ? <Empty>{t("noData")}</Empty> : (
        <Table>
          <thead><tr><th>{t("date")}</th><th>{t("supplier")}</th><th>{t("billNo")}</th><th className="text-right">{t("qty")}</th><th className="text-right">{t("freeQty")}</th><th className="text-right">{t("rate")}</th><th className="text-right">{t("discount")}</th><th className="text-right">{t("netRate")}</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{fmtDate(r.date)}</td>
                <td>{r.supplier}</td>
                <td>{r.billNo}</td>
                <td className="text-right">{r.qty}</td>
                <td className="text-right">{r.freeQty || "—"}</td>
                <td className="text-right">{money(r.rate)}</td>
                <td className="text-right">{r.discountPct ? `${r.discountPct}%` : "—"}</td>
                <td className="text-right font-semibold">{money(r.netRate)} {r.netRate === best && rows.length > 1 && <Badge tone="green">{t("best")}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}
      <p className="mt-2 text-xs text-slate-500">{t("netRateHint")}</p>
    </Card>
  );
}

/* ---------------- Tally, e-invoice, e-way bill ---------------- */

export function TallyEinvoice({ sales, purchases, parties, returns, from, to }: { sales: Sale[]; purchases: Purchase[]; parties: Map<string, Party>; returns: Return[]; from: string; to: string }) {
  const { t, shop } = useApp();
  const b2b = sales.filter((s) => parties.get(s.partyId)?.gstin);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tr, setTr] = useState<Transport>({ distanceKm: 0, vehicleNo: "", mode: "1", transporterId: "" });
  const [msg, setMsg] = useState("");
  const tally = async () => {
    const payments = (await db.payments.where("date").between(from, to, true, true).toArray()).filter((p) => !p.deleted);
    downloadText(tallyXml(shop.name, { sales, purchases, payments, returns, parties }), `tally-${from}-${to}.xml`, "application/xml");
  };
  const toggle = (id: string) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const chosen = sales.filter((s) => picked.has(s.id));
  const einv = () => {
    setMsg("");
    const list = chosen.filter((s) => parties.get(s.partyId)?.gstin);
    const bad = list.filter((s) => einvoiceProblems(shop, s, parties.get(s.partyId)).length);
    if (!list.length) return setMsg(t("pickB2bBills"));
    if (bad.length) return setMsg(t("fixProblemsFirst"));
    downloadText(JSON.stringify(einvoiceJson(shop, list.map((s) => ({ sale: s, buyer: parties.get(s.partyId)! }))), null, 2), `einvoice-${today()}.json`);
  };
  const eway = () => {
    setMsg("");
    if (!chosen.length) return setMsg(t("pickBills"));
    if (!tr.distanceKm || !tr.vehicleNo) return setMsg(t("needVehicle"));
    if (!shop.gstin || !shop.pin) return setMsg(t("needShopGstinPin"));
    downloadText(JSON.stringify(ewayBillJson(shop, chosen.map((s) => ({ sale: s, buyer: parties.get(s.partyId) })), tr), null, 2), `ewaybill-${today()}.json`);
  };
  const list = [...b2b, ...sales.filter((s) => !parties.get(s.partyId)?.gstin && s.total >= 50000)];
  return (
    <div className="grid gap-4">
      <Card title={t("tallyExport")} action={<Button variant="secondary" onClick={tally}>{t("downloadXml")}</Button>}>
        <p className="text-sm text-slate-600">{t("tallyHint")}</p>
      </Card>
      <Card title={t("einvoiceEway")}>
        <p className="mb-3 text-sm text-slate-600">{t("einvoiceHint")}</p>
        {!list.length ? <Empty>{t("noB2bBills")}</Empty> : (
          <Table>
            <thead><tr><th></th><th>{t("billNo")}</th><th>{t("date")}</th><th>{t("party")}</th><th className="text-right">{t("amount")}</th><th>{t("einvoiceCheck")}</th></tr></thead>
            <tbody>
              {list.map((s) => {
                const party = parties.get(s.partyId);
                const probs = party?.gstin ? einvoiceProblems(shop, s, party) : ["buyerGstin"];
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" className="h-5 w-5" checked={picked.has(s.id)} onChange={() => toggle(s.id)} /></td>
                    <td>{s.billNo}</td>
                    <td>{fmtDate(s.date)}</td>
                    <td>{s.partyName}{party?.gstin && <div className="text-xs text-slate-500">{party.gstin}</div>}</td>
                    <td className="text-right">{money(s.total)}</td>
                    <td className="text-xs">{probs.length ? <span className="text-amber-700">{probs.map((p) => t("prob_" + p)).join(", ")}</span> : <Badge tone="green">OK</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <Field label={t("distanceKm")}><NumInput value={tr.distanceKm} onChange={(n) => setTr({ ...tr, distanceKm: n })} /></Field>
          <Field label={t("vehicleNo")}><Input value={tr.vehicleNo} onChange={(e) => setTr({ ...tr, vehicleNo: e.target.value.toUpperCase() })} placeholder="MH12AB1234" /></Field>
          <Field label={t("transportMode")}>
            <Select value={tr.mode} onChange={(e) => setTr({ ...tr, mode: e.target.value as Transport["mode"] })}>
              <option value="1">{t("road")}</option><option value="2">{t("rail")}</option><option value="3">{t("air")}</option><option value="4">{t("ship")}</option>
            </Select>
          </Field>
          <Field label={t("transporterId")}><Input value={tr.transporterId} onChange={(e) => setTr({ ...tr, transporterId: e.target.value.toUpperCase() })} /></Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={einv}>{t("downloadEinvoice")}</Button>
          <Button variant="secondary" onClick={eway}>{t("downloadEway")}</Button>
        </div>
        {msg && <p className="mt-2 text-sm text-amber-700">{msg}</p>}
        <p className="mt-2 text-xs text-slate-500">{t("einvoiceNote")}</p>
      </Card>
    </div>
  );
}
