"use client";

import { NoProducts } from "@/components/StartSetup";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { ExportBar } from "@/components/Export";
import { Badge, Button, Card, Empty, Field, Input, NumInput, PageTitle, Select, Table } from "@/components/ui";
import { addDays, fmtDate, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { translate } from "@/lib/i18n";
import { stockByProduct } from "@/lib/ops";
import { lotTrace, savePosCheck, stockRegister, type RegisterBlock } from "@/lib/ops2";
import type { Category, Lang, Product } from "@/lib/types";

type Tab = "board" | "register" | "pos" | "lot" | "pack";
const CATS: Category[] = ["pesticide", "seed", "fertilizer", "bio", "other"];

export default function CompliancePage() {
  const { t } = useApp();
  const [tab, setTab] = useState<Tab>("board");
  return (
    <>
      <PageTitle>{t("compliance")}</PageTitle>
      <div className="no-print mb-3 flex flex-wrap gap-2">
        {(["board", "register", "pos", "lot", "pack"] as Tab[]).map((x) => (
          <button key={x} onClick={() => setTab(x)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${tab === x ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white"}`}>
            {t("cmp_" + x)}
          </button>
        ))}
      </div>
      {tab === "board" && <StockBoard />}
      {tab === "register" && <Registers />}
      {tab === "pos" && <PosCheckView />}
      {tab === "lot" && <LotTrace />}
      {tab === "pack" && <InspectionPack />}
    </>
  );
}

/* ---------------- Stock and price board ---------------- */

async function boardRows(cat: Category | "") {
  const [products, stock] = await Promise.all([db.products.toArray(), stockByProduct()]);
  return products
    .filter((p) => !p.deleted && p.active && (!cat || p.category === cat) && (stock.get(p.id) ?? 0) > 0)
    .map((p) => ({ p, qty: r2(stock.get(p.id) ?? 0) }))
    .sort((a, b) => a.p.category.localeCompare(b.p.category) || a.p.name.localeCompare(b.p.name));
}

function Board({ cat, lang }: { cat: Category | ""; lang: Lang }) {
  const { shop } = useApp();
  const tl = (k: string) => translate(lang, k);
  const rows = useLiveQuery(() => boardRows(cat), [cat]);
  const groups = useMemo(() => {
    const m = new Map<string, { p: Product; qty: number }[]>();
    for (const r of rows ?? []) m.set(r.p.category, [...(m.get(r.p.category) ?? []), r]);
    return m;
  }, [rows]);
  return (
    <div className="bg-white p-4 text-black">
      <div className="text-center">
        <div className="text-2xl font-bold">{shop.name}</div>
        <div className="text-lg font-semibold">{tl("boardTitle")}</div>
        <div>{tl("date")}: {fmtDate(today())}</div>
      </div>
      {[...groups.entries()].map(([c, list]) => (
        <div key={c} className="mt-4">
          <div className="border-b-2 border-black text-lg font-bold">{tl(c)}</div>
          <table className="w-full border-collapse text-base [&_td]:border-b [&_td]:border-slate-300 [&_td]:py-1.5 [&_th]:py-1 [&_th]:text-left">
            <thead><tr><th>{tl("product")}</th><th>{tl("company")}</th><th>{tl("pack")}</th><th className="!text-right">{tl("stock")}</th><th className="!text-right">{tl("mrp")}</th><th className="!text-right">{tl("saleRate")}</th></tr></thead>
            <tbody>
              {list.map(({ p, qty }) => (
                <tr key={p.id}>
                  <td className="font-semibold">{lang !== "en" && p.nameLocal ? p.nameLocal : p.name}{lang !== "en" && p.nameLocal && <div className="text-xs font-normal">{p.name}</div>}</td>
                  <td>{p.company}</td>
                  <td>{p.packSize}</td>
                  <td className="text-right">{qty} {p.unit}</td>
                  <td className="text-right">₹{p.mrp}</td>
                  <td className="text-right font-bold">₹{p.saleRate || p.mrp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {!rows?.length && <p className="mt-4 text-center print:hidden">{tl("noStockNow")}</p>}
    </div>
  );
}

function StockBoard() {
  const { t, shop } = useApp();
  const [cat, setCat] = useState<Category | "">("");
  const [lang, setLang] = useState<Lang>(shop.billLang || "mr");
  return (
    <>
      <Card className="no-print mb-3">
        <NoProducts className="mb-2" />
        <p className="mb-2 text-sm text-slate-600">{t("boardHint")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("category")}>
            <Select value={cat} onChange={(e) => setCat(e.target.value as Category | "")} className="w-40">
              <option value="">{t("all")}</option>
              {CATS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
            </Select>
          </Field>
          <Field label={t("language")}>
            <Select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="w-32">
              <option value="mr">मराठी</option><option value="hi">हिंदी</option><option value="en">English</option>
            </Select>
          </Field>
          <Button onClick={() => window.print()}>{t("print")}</Button>
          <ExportBar targetId="board-area" fileName={`stock-board-${today()}`} />
        </div>
      </Card>
      <div id="board-area" className="rounded-xl shadow-sm print:shadow-none">
        <Board cat={cat} lang={lang} />
      </div>
    </>
  );
}

/* ---------------- Registers ---------------- */

function RegisterTable({ blocks, t }: { blocks: RegisterBlock[]; t: (k: string) => string }) {
  if (!blocks.length) return <Empty>{t("noData")}</Empty>;
  return (
    <>
      {blocks.map((b) => (
        <div key={b.product.id} className="mb-4 break-inside-avoid">
          <div className="flex flex-wrap justify-between border-b border-slate-400 pb-1 text-sm">
            <b>{b.product.name}{b.product.technical && ` (${b.product.technical})`}</b>
            <span>{b.product.company} · {b.product.packSize} · {t("openingStock")}: <b>{b.opening}</b> · {t("closingStock")}: <b>{b.closing}</b></span>
          </div>
          {b.rows.length > 0 && (
            <Table>
              <thead><tr><th>{t("date")}</th><th>{t("particulars")}</th><th>{t("docNo")}</th><th>{t("partyName")}</th><th>{t("batch")}</th><th>{t("mfgDate")}</th><th>{t("expiry")}</th><th className="text-right">{t("received")}</th><th className="text-right">{t("issued")}</th><th className="text-right">{t("balance")}</th></tr></thead>
              <tbody>
                {b.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtDate(r.date)}</td>
                    <td>{t("reg_" + r.kind)}</td>
                    <td>{r.docNo}</td>
                    <td>{r.party}</td>
                    <td>{r.batchNo}</td>
                    <td>{fmtDate(r.mfgDate)}</td>
                    <td>{fmtDate(r.expiry)}</td>
                    <td className="text-right">{r.inQty || ""}</td>
                    <td className="text-right">{r.outQty || ""}</td>
                    <td className="text-right font-semibold">{r.balance}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      ))}
    </>
  );
}

function Registers() {
  const { t, shop } = useApp();
  const [cat, setCat] = useState<Category | "">("pesticide");
  const [from, setFrom] = useState(addDays(today(), -30));
  const [to, setTo] = useState(today());
  const blocks = useLiveQuery(() => stockRegister(cat, from, to), [cat, from, to]);
  const licences = useLiveQuery(() => db.licences.toArray(), []);
  const lic = (licences ?? []).filter((l) => !l.deleted && (cat === "pesticide" ? l.kind === "insecticide" : cat === "seed" ? l.kind === "seed" : cat === "fertilizer" ? l.kind === "fertilizer" : false));
  return (
    <>
      <Card className="no-print mb-3">
        <p className="mb-2 text-sm text-slate-600">{t("registerHint")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("register")}>
            <Select value={cat} onChange={(e) => setCat(e.target.value as Category | "")} className="w-48">
              <option value="pesticide">{t("regInsecticide")}</option>
              <option value="seed">{t("regSeed")}</option>
              <option value="fertilizer">{t("regFertilizer")}</option>
              <option value="bio">{t("bio")}</option>
              <option value="">{t("all")}</option>
            </Select>
          </Field>
          <Field label={t("from")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label={t("to")}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Button onClick={() => window.print()}>{t("print")}</Button>
          <ExportBar
            targetId="register-area"
            fileName={`register-${cat || "all"}-${from}-${to}`}
            sheets={() => ({
              Register: (blocks ?? []).flatMap((b) => [
                { Product: b.product.name, Technical: b.product.technical, Company: b.product.company, Date: "", Particulars: "Opening", Doc: "", Party: "", Batch: "", Mfg: "", Expiry: "", Received: "", Issued: "", Balance: b.opening },
                ...b.rows.map((r) => ({ Product: b.product.name, Technical: b.product.technical, Company: b.product.company, Date: r.date, Particulars: r.kind, Doc: r.docNo, Party: r.party, Batch: r.batchNo, Mfg: r.mfgDate, Expiry: r.expiry, Received: r.inQty || "", Issued: r.outQty || "", Balance: r.balance })),
              ]),
            })}
          />
        </div>
      </Card>
      <div id="register-area" className="rounded-xl bg-white p-4 shadow-sm print:shadow-none">
        <div className="mb-3 text-center">
          <div className="text-lg font-bold">{shop.name}</div>
          <div className="text-sm">{[shop.address, shop.gstin && `GSTIN ${shop.gstin}`].filter(Boolean).join(" · ")}</div>
          {lic.map((l) => <div key={l.id} className="text-sm">{t("licence")}: {l.number} ({t("validTill")} {fmtDate(l.validTill)})</div>)}
          <div className="mt-1 font-semibold">{cat === "pesticide" ? t("regInsecticide") : cat === "seed" ? t("regSeed") : cat === "fertilizer" ? t("regFertilizer") : t("stockRegister")} · {fmtDate(from)} – {fmtDate(to)}</div>
        </div>
        {blocks ? <RegisterTable blocks={blocks} t={t} /> : <p>…</p>}
      </div>
    </>
  );
}

/* ---------------- PoS (iFMS) reconciliation ---------------- */

function PosCheckView() {
  const { t, ctx } = useApp();
  const data = useLiveQuery(async () => {
    const [products, stock] = await Promise.all([db.products.where("category").equals("fertilizer").toArray(), stockByProduct()]);
    return products.filter((p) => !p.deleted && p.active).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ p, book: r2(stock.get(p.id) ?? 0) }));
  }, []);
  const history = useLiveQuery(() => db.posChecks.orderBy("date").reverse().limit(200).toArray(), []);
  const names = useLiveQuery(async () => new Map((await db.products.toArray()).map((p) => [p.id, p.name])), []);
  const [pos, setPos] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const entered = (data ?? []).filter((r) => pos[r.p.id] !== undefined);
  const save = async () => {
    if (!entered.length) return;
    await savePosCheck(ctx, today(), entered.map((r) => ({ productId: r.p.id, posQty: pos[r.p.id], bookQty: r.book })), note);
    setPos({});
    setNote("");
    setMsg(t("saved"));
  };
  return (
    <>
      <Card title={t("posCheckTitle")}>
        <p className="mb-2 text-sm text-slate-600">{t("posHint")}</p>
        {!data?.length ? <Empty>{t("noFertilizers")}</Empty> : (
          <Table>
            <thead><tr><th>{t("product")}</th><th className="text-right">{t("bookStock")}</th><th className="text-right">{t("posStock")}</th><th className="text-right">{t("difference")}</th></tr></thead>
            <tbody>
              {data.map(({ p, book }) => {
                const v = pos[p.id];
                const diff = v === undefined ? null : r2(v - book);
                return (
                  <tr key={p.id}>
                    <td>{p.name}<div className="text-xs text-slate-500">{p.company} · {p.packSize}</div></td>
                    <td className="text-right">{book} {p.unit}</td>
                    <td className="text-right"><NumInput className="ml-auto w-24" value={v ?? 0} onChange={(n) => setPos((x) => ({ ...x, [p.id]: n }))} /></td>
                    <td className="text-right">{diff === null ? "—" : diff === 0 ? <Badge tone="green">OK</Badge> : <Badge tone="red">{diff > 0 ? "+" : ""}{diff}</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label={t("notes")} className="flex-1"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <Button disabled={!entered.length} onClick={save}>{t("saveCheck")}</Button>
        </div>
        {msg && <p className="mt-2 text-sm text-emerald-700">{msg}</p>}
        <p className="mt-2 text-xs text-slate-500">{t("posNote")}</p>
      </Card>
      <Card className="mt-4" title={t("posHistory")}>
        {!history?.length ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>{t("date")}</th><th>{t("product")}</th><th className="text-right">{t("bookStock")}</th><th className="text-right">{t("posStock")}</th><th className="text-right">{t("difference")}</th><th>{t("notes")}</th></tr></thead>
            <tbody>
              {history.filter((h) => !h.deleted).map((h) => {
                const d = r2(h.posQty - h.bookQty);
                return (
                  <tr key={h.id}>
                    <td>{fmtDate(h.date)}</td>
                    <td>{names?.get(h.productId) ?? ""}</td>
                    <td className="text-right">{h.bookQty}</td>
                    <td className="text-right">{h.posQty}</td>
                    <td className={`text-right ${d ? "font-semibold text-red-700" : ""}`}>{d || "0"}</td>
                    <td className="text-xs">{h.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

/* ---------------- Seed lot trace ---------------- */

function LotTrace() {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [go, setGo] = useState("");
  const res = useLiveQuery(() => lotTrace(go), [go]);
  const r = Array.isArray(res) ? null : res;
  return (
    <Card title={t("lotTraceTitle")}>
      <p className="mb-2 text-sm text-slate-600">{t("lotHint")}</p>
      <div className="flex gap-2">
        <Input placeholder={t("lotNo")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setGo(q)} />
        <Button onClick={() => setGo(q)}>{t("search")}</Button>
      </div>
      {go && r && (
        <div className="mt-3">
          <p className="text-sm">{r.batches.length} {t("batchesFound")} · {r.sales.length} {t("bills")} · {r2(r.sales.reduce((s, x) => s + x.qty, 0))} {t("qty")}</p>
          {r.sales.length === 0 ? <Empty>{t("noData")}</Empty> : (
            <Table>
              <thead><tr><th>{t("date")}</th><th>{t("billNo")}</th><th>{t("farmer")}</th><th>{t("village")}</th><th>{t("phone")}</th><th>{t("product")}</th><th className="text-right">{t("qty")}</th></tr></thead>
              <tbody>
                {r.sales.map((x, i) => (
                  <tr key={i}>
                    <td>{fmtDate(x.date)}</td>
                    <td>{x.billNo}</td>
                    <td>{x.partyId ? <Link className="text-emerald-800 underline" href={`/party/?id=${x.partyId}`}>{x.farmer}</Link> : x.farmer}</td>
                    <td>{x.village}</td>
                    <td>{x.phone && <a href={`tel:${x.phone}`}>{x.phone}</a>}</td>
                    <td>{x.product}</td>
                    <td className="text-right">{x.qty}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
    </Card>
  );
}

/* ---------------- Inspection pack ---------------- */

function InspectionPack() {
  const { t, shop } = useApp();
  const [from, setFrom] = useState(addDays(today(), -30));
  const to = today();
  const data = useLiveQuery(async () => {
    const [licences, regs, expired, lastPos] = await Promise.all([
      db.licences.toArray(),
      stockRegister("", from, to),
      (async () => {
        const [batches, products, q] = await Promise.all([db.batches.toArray(), db.products.toArray(), import("@/lib/ops").then((m) => m.stockByBatch())]);
        const pm = new Map(products.map((p) => [p.id, p]));
        return batches.filter((b) => b.expiry && b.expiry < today() && (q.get(b.id) ?? 0) > 0).map((b) => ({ b, p: pm.get(b.productId), qty: q.get(b.id) ?? 0 }));
      })(),
      db.posChecks.orderBy("date").last(),
    ]);
    return { licences: licences.filter((l) => !l.deleted), regs, expired, lastPos };
  }, [from]);
  return (
    <>
      <Card className="no-print mb-3">
        <p className="mb-2 text-sm text-slate-600">{t("packHint")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("from")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Button onClick={() => window.print()}>{t("print")}</Button>
          <ExportBar targetId="pack-area" fileName={`inspection-pack-${to}`} />
        </div>
      </Card>
      {data && (
        <div id="pack-area" className="rounded-xl bg-white p-4 text-sm shadow-sm print:shadow-none">
          <div className="text-center">
            <div className="text-xl font-bold">{shop.name}</div>
            <div>{[shop.address, shop.phone, shop.gstin && `GSTIN ${shop.gstin}`].filter(Boolean).join(" · ")}</div>
            <div className="mt-1 font-semibold">{t("inspectionPack")} · {fmtDate(to)}</div>
          </div>
          <h3 className="mt-4 border-b border-slate-400 font-bold">1. {t("licences")}</h3>
          <Table>
            <tbody>
              {data.licences.map((l) => (
                <tr key={l.id}><td>{t("lic_" + l.kind)}</td><td>{l.number}</td><td>{t("validTill")} {fmtDate(l.validTill)} {l.validTill < to && <Badge tone="red">{t("expired")}</Badge>}</td></tr>
              ))}
            </tbody>
          </Table>
          <h3 className="mt-4 border-b border-slate-400 font-bold">2. {t("stockSummary")} ({fmtDate(from)} – {fmtDate(to)})</h3>
          <Table>
            <thead><tr><th>{t("product")}</th><th>{t("category")}</th><th className="text-right">{t("openingStock")}</th><th className="text-right">{t("received")}</th><th className="text-right">{t("issued")}</th><th className="text-right">{t("closingStock")}</th></tr></thead>
            <tbody>
              {data.regs.map((b) => (
                <tr key={b.product.id}>
                  <td>{b.product.name}</td>
                  <td>{t(b.product.category)}</td>
                  <td className="text-right">{b.opening}</td>
                  <td className="text-right">{r2(b.rows.reduce((s, r) => s + r.inQty, 0))}</td>
                  <td className="text-right">{r2(b.rows.reduce((s, r) => s + r.outQty, 0))}</td>
                  <td className="text-right font-semibold">{b.closing}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          <h3 className="mt-4 border-b border-slate-400 font-bold">3. {t("expiredStock")}</h3>
          {data.expired.length === 0 ? <p className="py-1">{t("noExpiredStock")}</p> : (
            <Table>
              <tbody>{data.expired.map((x) => <tr key={x.b.id}><td>{x.p?.name}</td><td>{x.b.batchNo}</td><td>{fmtDate(x.b.expiry)}</td><td className="text-right">{x.qty} {x.p?.unit}</td><td>{t("keptSeparate")}</td></tr>)}</tbody>
            </Table>
          )}
          <h3 className="mt-4 border-b border-slate-400 font-bold">4. {t("posCheckTitle")}</h3>
          <p className="py-1">{data.lastPos ? `${t("lastChecked")}: ${fmtDate(data.lastPos.date)}` : t("notChecked")}</p>
          <p className="mt-4 text-xs text-slate-500">{t("packNote")}</p>
          <div className="mt-8 flex justify-between text-sm"><span>{t("date")}: {fmtDate(to)}</span><span>{t("signature")}: ____________________</span></div>
        </div>
      )}
    </>
  );
}
