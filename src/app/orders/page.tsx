"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { PartySearch, ProductSearch } from "@/components/pickers";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Field, Input, NumInput, PageTitle, Table } from "@/components/ui";
import { fmtDate, money, r2 } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { cancelPurchaseOrder, reorderSuggestions, savePurchaseOrder, whatsappLink, type ReorderRow } from "@/lib/ops2";
import { elementToPdf, shareOrDownload } from "@/lib/pdf";
import type { OrderLine, Party, PurchaseOrder } from "@/lib/types";

export default function Page() {
  return (
    <Suspended>
      <OrdersPage />
    </Suspended>
  );
}

function OrdersPage() {
  const params = useSearchParams();
  const id = params.get("id");
  const edit = params.get("edit");
  if (edit) return <OrderForm id={edit === "new" ? "" : edit} />;
  if (id) return <OrderView id={id} />;
  return <OrdersHome />;
}

const tone = (s: PurchaseOrder["status"]) => (s === "open" ? "blue" : s === "received" ? "green" : "slate");

function OrdersHome() {
  const { t } = useApp();
  const router = useRouter();
  const [cover, setCover] = useState(30);
  const sugg = useLiveQuery(() => reorderSuggestions(cover), [cover]);
  const orders = useLiveQuery(() => db.purchaseOrders.orderBy("date").reverse().limit(100).toArray(), []);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const suppliers = useLiveQuery(async () => new Map((await db.parties.where("type").equals("supplier").toArray()).map((p) => [p.id, p])), []);
  const groups = useMemo(() => {
    // Group picked rows by last supplier so one order per supplier can be made.
    const m = new Map<string, ReorderRow[]>();
    for (const r of sugg ?? []) {
      if (!picked[r.product.id]) continue;
      const k = r.lastSupplierId || "";
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  }, [sugg, picked]);
  const makeOrders = async () => {
    const first = [...groups.entries()][0];
    if (!first) return;
    const [sid, rows] = first;
    const lines = rows.map((r) => ({ productId: r.product.id, name: r.product.name, unit: r.product.unit, qty: picked[r.product.id], rate: r.lastRate }));
    sessionStorage.setItem("po-draft", JSON.stringify({ supplierId: sid, lines }));
    router.push("/orders/?edit=new");
  };
  return (
    <>
      <PageTitle action={<Link href="/orders/?edit=new"><Button>+ {t("newOrder")}</Button></Link>}>{t("orders")}</PageTitle>
      <Card
        title={t("reorderSuggestions")}
        action={
          <div className="flex items-center gap-2 text-sm">
            {t("stockFor")} <NumInput value={cover} onChange={(n) => setCover(Math.max(7, Math.min(120, Math.round(n))))} className="w-20" /> {t("days")}
          </div>
        }
      >
        <p className="mb-2 text-xs text-slate-500">{t("reorderHint")}</p>
        {!sugg ? <p>…</p> : sugg.length === 0 ? <Empty>{t("nothingToOrder")}</Empty> : (
          <>
            <Table>
              <thead><tr><th></th><th>{t("product")}</th><th className="text-right">{t("stock")}</th><th className="text-right">{t("onOrder")}</th><th className="text-right">{t("soldPerDay")}</th><th className="text-right">{t("daysLeft")}</th><th className="text-right">{t("orderQty")}</th><th>{t("lastSupplier")}</th></tr></thead>
              <tbody>
                {sugg.map((r) => (
                  <tr key={r.product.id}>
                    <td><input type="checkbox" className="h-5 w-5" checked={!!picked[r.product.id]} onChange={(e) => setPicked((p) => { const n = { ...p }; if (e.target.checked) n[r.product.id] = r.suggest; else delete n[r.product.id]; return n; })} /></td>
                    <td>{r.product.name}<div className="text-xs text-slate-500">{r.product.company} · {r.product.packSize}</div></td>
                    <td className={`text-right ${r.stock <= 0 ? "font-semibold text-red-700" : ""}`}>{r.stock}</td>
                    <td className="text-right">{r.onOrder || "—"}</td>
                    <td className="text-right">{r.soldPerDay || "—"}</td>
                    <td className="text-right">{r.daysLeft ?? "—"}</td>
                    <td className="text-right">
                      {picked[r.product.id] !== undefined ? <NumInput value={picked[r.product.id]} onChange={(n) => setPicked((p) => ({ ...p, [r.product.id]: n }))} className="w-20" /> : r.suggest}
                    </td>
                    <td className="text-xs">{suppliers?.get(r.lastSupplierId)?.name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {groups.size > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button onClick={makeOrders}>{t("makeOrder")}</Button>
                {groups.size > 1 && <span className="text-xs text-slate-500">{t("oneSupplierAtATime")}</span>}
              </div>
            )}
          </>
        )}
      </Card>
      <Card className="mt-4" title={t("purchaseOrders")}>
        {!(orders ?? []).length ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>{t("orderNo")}</th><th>{t("date")}</th><th>{t("supplier")}</th><th className="text-right">{t("items")}</th><th className="text-right">{t("amount")}</th><th></th></tr></thead>
            <tbody>
              {orders!.filter((o) => !o.deleted).map((o) => (
                <tr key={o.id}>
                  <td><Link className="font-medium text-emerald-800 underline" href={`/orders/?id=${o.id}`}>{o.no}</Link></td>
                  <td>{fmtDate(o.date)}</td>
                  <td>{o.supplierName}</td>
                  <td className="text-right">{o.items.length}</td>
                  <td className="text-right">{money(o.total)}</td>
                  <td><Badge tone={tone(o.status)}>{t("po_" + o.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function OrderForm({ id }: { id: string }) {
  const { t, ctx } = useApp();
  const router = useRouter();
  const [existing, setExisting] = useState<PurchaseOrder | null>(null);
  const [supplier, setSupplier] = useState<Party | null>(null);
  const [date, setDate] = useState(today());
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    (async () => {
      if (id) {
        const po = await db.purchaseOrders.get(id);
        if (!po) return;
        setExisting(po);
        setSupplier((await db.parties.get(po.supplierId)) ?? null);
        setDate(po.date);
        setLines(po.items);
        setNote(po.note);
        return;
      }
      const draft = sessionStorage.getItem("po-draft");
      if (draft) {
        sessionStorage.removeItem("po-draft");
        const d = JSON.parse(draft) as { supplierId: string; lines: OrderLine[] };
        if (d.supplierId) setSupplier((await db.parties.get(d.supplierId)) ?? null);
        setLines(d.lines);
      }
    })();
  }, [id]);
  const total = r2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
  const save = async () => {
    setErr("");
    if (!supplier) return setErr(t("errSelectSupplier"));
    try {
      const po = await savePurchaseOrder(ctx, supplier, date, lines, note, existing ?? undefined);
      router.push(`/orders/?id=${po.id}`);
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <>
      <PageTitle>{existing ? `${t("edit")} — ${existing.no}` : t("newOrder")}</PageTitle>
      <Card>
        <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
          <PartySearch type="supplier" value={supplier} onPick={setSupplier} />
          <Field label={t("date")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      </Card>
      <Card className="mt-4">
        <ProductSearch
          onPick={async (p) => {
            const last = (await db.batches.where("productId").equals(p.id).toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
            setLines((ls) => (ls.some((l) => l.productId === p.id) ? ls : [...ls, { productId: p.id, name: p.name, unit: p.unit, qty: Math.max(1, p.reorderLevel), rate: last?.purchaseRate ?? 0 }]));
          }}
        />
        <div className="mt-3 divide-y divide-slate-100">
          {lines.map((l, i) => (
            <div key={l.productId} className="grid grid-cols-[1fr_90px_110px_100px_32px] items-end gap-2 py-2 text-sm">
              <div className="pb-2 font-medium">{i + 1}. {l.name}</div>
              <Field label={`${t("qty")} (${l.unit})`}><NumInput value={l.qty} onChange={(n) => setLines((ls) => ls.map((x) => (x.productId === l.productId ? { ...x, qty: n } : x)))} /></Field>
              <Field label={t("expectedRate")}><NumInput value={l.rate} onChange={(n) => setLines((ls) => ls.map((x) => (x.productId === l.productId ? { ...x, rate: n } : x)))} /></Field>
              <div className="pb-2 text-right font-semibold">{money(l.qty * l.rate)}</div>
              <button className="pb-2 text-xl text-slate-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((x) => x.productId !== l.productId))}>×</button>
            </div>
          ))}
        </div>
        <Field label={t("notes")} className="mt-3"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="mt-3 flex items-center justify-between">
          <span className="text-sm text-slate-600">{t("rateExclGst")}</span>
          <span className="text-lg font-bold">{money(total)}</span>
        </div>
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        <Button className="mt-3 w-full" disabled={!lines.length} onClick={save}>{t("saveOrder")}</Button>
      </Card>
    </>
  );
}

function OrderView({ id }: { id: string }) {
  const { t, ctx, shop } = useApp();
  const router = useRouter();
  const po = useLiveQuery(async () => (await db.purchaseOrders.get(id)) ?? null, [id]);
  const supplier = useLiveQuery(async () => (po ? (await db.parties.get(po.supplierId)) ?? null : null), [po?.supplierId]);
  if (po === undefined) return null;
  if (po === null) return <Empty>{t("noData")}</Empty>;
  const text = [
    `${shop.name} — ${t("purchaseOrder")} ${po.no} (${fmtDate(po.date)})`,
    ...po.items.map((i, n) => `${n + 1}. ${i.name} — ${i.qty} ${i.unit}`),
    po.note,
    shop.phone,
  ].filter(Boolean).join("\n");
  const pdf = async () => {
    const el = document.getElementById("po-pdf");
    if (!el) return;
    const blob = await elementToPdf(el, { widthMm: 210 });
    await shareOrDownload(blob, `${po.no.replace(/\//g, "-")}.pdf`, text);
  };
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => router.push("/orders/")}>←</Button>
        <h1 className="text-xl font-bold">{po.no}</h1>
        <Badge tone={tone(po.status)}>{t("po_" + po.status)}</Badge>
        <div className="flex-1" />
        <Button variant="secondary" onClick={() => window.print()}>{t("print")}</Button>
        <Button variant="secondary" onClick={pdf}>PDF</Button>
        {supplier?.phone && <a href={whatsappLink(supplier.phone, text)} target="_blank" rel="noreferrer"><Button variant="secondary">WhatsApp</Button></a>}
        {po.status === "open" && (
          <>
            <Button variant="secondary" onClick={() => router.push(`/orders/?edit=${po.id}`)}>{t("edit")}</Button>
            <Button onClick={() => router.push(`/purchase/?po=${po.id}`)}>{t("receiveGoods")}</Button>
            <Button variant="danger" onClick={async () => { if (confirm(t("confirmCancel"))) await cancelPurchaseOrder(ctx, po.id); }}>{t("cancel")}</Button>
          </>
        )}
        {po.status === "received" && po.purchaseId && <Link href={`/purchases/?id=${po.purchaseId}`}><Button variant="secondary">{t("viewPurchase")}</Button></Link>}
      </div>
      <div id="po-pdf" className="rounded-xl bg-white p-4 shadow-sm print:shadow-none">
        <div className="text-lg font-bold">{shop.name}</div>
        <div className="text-sm text-slate-600">{[shop.address, shop.phone, shop.gstin && `GSTIN ${shop.gstin}`].filter(Boolean).join(" · ")}</div>
        <div className="mt-3 border-y border-slate-300 py-1 text-center font-bold">{t("purchaseOrder")}</div>
        <div className="mt-2 flex justify-between text-sm"><span>{t("orderNo")}: <b>{po.no}</b></span><span>{fmtDate(po.date)}</span></div>
        <div className="text-sm">{t("supplier")}: <b>{po.supplierName}</b> {supplier?.gstin && `· GSTIN ${supplier.gstin}`}</div>
        <Table>
          <thead><tr><th>#</th><th>{t("product")}</th><th className="text-right">{t("qty")}</th><th className="text-right">{t("expectedRate")}</th><th className="text-right">{t("amount")}</th></tr></thead>
          <tbody>
            {po.items.map((i, n) => (
              <tr key={i.productId}><td>{n + 1}</td><td>{i.name}</td><td className="text-right">{i.qty} {i.unit}</td><td className="text-right">{money(i.rate)}</td><td className="text-right">{money(i.qty * i.rate)}</td></tr>
            ))}
            <tr className="font-semibold"><td></td><td>{t("total")} ({t("rateExclGst")})</td><td></td><td></td><td className="text-right">{money(po.total)}</td></tr>
          </tbody>
        </Table>
        {po.note && <p className="mt-2 text-sm">{po.note}</p>}
      </div>
    </>
  );
}
