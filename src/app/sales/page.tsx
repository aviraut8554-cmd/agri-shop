"use client";

import { Icon } from "@/components/icons";
import { useScreen } from "@/components/Screen";
import { farmerAppUrl, farmerLink } from "@/lib/kisan";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Invoice } from "@/components/Invoice";
import { ReturnModal } from "@/components/ReturnModal";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Input, PageTitle, Table } from "@/components/ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { balances, cancelSale } from "@/lib/ops";
import { payLink, whatsappLink } from "@/lib/ops2";
import { elementToPdf, shareOrDownload } from "@/lib/pdf";
import type { Party, Return, Sale } from "@/lib/types";

export default function Page() {
  return (
    <Suspended>
      <SalesPage />
    </Suspended>
  );
}

function SalesPage() {
  const params = useSearchParams();
  const id = params.get("id");
  if (id) return <SaleView id={id} autoPrint={params.get("print") === "1"} done={params.get("done") === "1"} />;
  return <SalesList />;
}

function SalesList() {
  const { t } = useApp();
  const params = useSearchParams();
  // A link may open one day's bills (?date=) or a range (?from=&to=), e.g. from the dashboard.
  const [from, setFrom] = useState(params.get("date") || params.get("from") || addDays(today(), -7));
  const [to, setTo] = useState(params.get("date") || params.get("to") || today());
  const [q, setQ] = useState("");
  // Newest day first; on the same day, the bill made last comes first.
  const sales = useLiveQuery(
    async () =>
      (await db.sales.where("date").between(from, to, true, true).toArray()).sort(
        (a, b) => b.date.localeCompare(a.date) || (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.billNo.localeCompare(a.billNo),
      ),
    [from, to],
  );
  const list = useMemo(() => {
    const s = q.toLowerCase();
    return (sales ?? []).filter((x) => !s || x.billNo.toLowerCase().includes(s) || x.partyName.toLowerCase().includes(s));
  }, [sales, q]);
  const sum = list.filter((s) => s.status === "active").reduce((a, s) => a + s.total, 0);
  return (
    <>
      <PageTitle action={<Link href="/billing/"><Button>+ {t("billing")}</Button></Link>}>{t("sales")}</PageTitle>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_160px_160px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ph-hide" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ph-hide" />
        </div>
        <div className="mb-2 text-sm text-slate-600">
          {list.length} · {t("total")} <b>{money(sum)}</b>
        </div>
        {list.length === 0 ? (
          <Empty>{t("noData")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("billNo")}</th>
                <th className="ph-hide">{t("date")}</th>
                <th>{t("name")}</th>
                <th className="text-right">{t("total")}</th>
                <th className="ph-hide text-right">{t("creditAtBill")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.status === "cancelled" ? "line-through opacity-50" : ""}>
                  <td>
                    <Link className="font-medium text-emerald-800 underline" href={`/sales/?id=${s.id}`}>{s.billNo}</Link>
                    <div className="ph-only text-xs text-slate-500">{fmtDate(s.date)}</div>
                  </td>
                  <td className="ph-hide">{fmtDate(s.date)}</td>
                  <td>{s.partyName}</td>
                  <td className="text-right">{money(s.total)}{s.credit > 0 && <div className="ph-only text-xs text-amber-700">{t("credit")} {money(s.credit)}</div>}</td>
                  <td className="ph-hide text-right">{s.credit > 0 ? money(s.credit) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

const printedBills = new Set<string>();

function SaleView({ id, autoPrint, done }: { id: string; autoPrint: boolean; done: boolean }) {
  const { t, ctx, can, shop } = useApp();
  const router = useRouter();
  const sale = useLiveQuery(async () => (await db.sales.get(id)) ?? null, [id]);
  const returns = useLiveQuery(() => db.returns.where("refId").equals(id).toArray(), [id]);
  const [ret, setRet] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [cn, setCn] = useState<Return | null>(null);
  useEffect(() => {
    // Print once, right after the bill is saved. Sync later updates the same
    // record; that must not open the print dialog again.
    if (!sale || !autoPrint || printedBills.has(sale.id)) return;
    printedBills.add(sale.id);
    const billId = sale.id;
    setTimeout(() => {
      window.print();
      router.replace(`/sales/?id=${billId}${done ? "&done=1" : ""}`);
    }, 400);
  }, [sale, autoPrint, router, done]);
  if (sale === undefined) return null;
  if (sale === null) return <Empty>{t("noData")}</Empty>;
  const pdf = async () => {
    const el = document.getElementById("invoice-pdf");
    if (!el) return;
    setBusy(true);
    try {
      const w = shop.paperSize === "58mm" ? 58 : shop.paperSize === "80mm" ? 80 : 0;
      const blob = await elementToPdf(el, w ? { widthMm: w, singlePage: true } : { widthMm: 210 });
      const no = cn ? cn.creditNoteNo : sale.billNo;
      await shareOrDownload(blob, `${no.replace(/\//g, "-")}.pdf`, `${shop.name} · ${no} · ${money(cn ? cn.total : sale.total)}`);
    } catch (e) {
      setErr(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const share = async () => {
    const text = shareText(sale, shop.name);
    if (navigator.share) {
      try {
        await navigator.share({ title: sale.billNo, text });
        return;
      } catch {}
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
  };
  return (
    <>
      {done && sale.status === "active" ? <SavedPanel sale={sale} onPdf={pdf} busy={busy} /> : <BillHead title={sale.billNo} sub={sale.partyName} />}
      <div className={`no-print mb-4 flex-wrap items-center gap-2 ${done && sale.status === "active" ? "hidden sm:flex" : "flex"}`}>
        <Button variant="secondary" onClick={() => router.push("/sales/")}>←</Button>
        <h1 className="text-xl font-bold">{sale.billNo}</h1>
        {sale.status === "cancelled" && <Badge tone="red">{t("cancelled")}</Badge>}
        <div className="flex-1" />
        <Button onClick={() => window.print()}>{t("print")}</Button>
        <Button variant="secondary" disabled={busy} onClick={pdf}>PDF</Button>
        <Button variant="secondary" onClick={share}>{t("share")}</Button>
        <Link href="/billing/"><Button variant="secondary">+ {t("billing")}</Button></Link>
        {sale.status === "active" && can("editBills") && (returns ?? []).length === 0 && (
          <Button variant="secondary" onClick={() => router.push(`/billing/?edit=${sale.id}`)}>{t("edit")}</Button>
        )}
        {sale.status === "active" && <Button variant="secondary" onClick={() => setRet(true)}>{t("saleReturn")}</Button>}
        {sale.status === "active" && can("editBills") && (returns ?? []).length === 0 && (
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirm(t("confirmCancel"))) return;
              try {
                await cancelSale(ctx, sale, "cancelled by owner");
              } catch (e) {
                setErr(t((e as Error).message));
              }
            }}
          >
            {t("cancelBill")}
          </Button>
        )}
      </div>
      {err && <p className="no-print mb-2 text-sm text-red-600">{err}</p>}
      <div className="rounded-xl bg-white p-2 shadow-sm print:shadow-none">
        {cn && (
          <div className="no-print mb-2 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-sm">
            <span>{t("creditNote")} {cn.creditNoteNo}</span>
            <button className="underline" onClick={() => setCn(null)}>← {t("invoice")}</button>
          </div>
        )}
        <div id="invoice-pdf" className="mx-auto w-fit bg-white">
          <Invoice sale={sale} ret={cn ?? undefined} />
        </div>
      </div>
      {(returns ?? []).length > 0 && (
        <Card className="no-print mt-4" title={t("returns")}>
          {returns!.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1 text-sm">
              <span>{fmtDate(r.date)} · {r.creditNoteNo} · {money(r.total)} · {r.settle === "cash" ? t("refundCash") : t("adjustKhata")}</span>
              <Button variant="secondary" onClick={() => { setCn(r); window.scrollTo(0, 0); }}>{t("creditNotePrint")}</Button>
            </div>
          ))}
        </Card>
      )}
      {ret && <ReturnModal kind="sale" refId={sale.id} refNo={sale.billNo} partyId={sale.partyId} items={sale.items} onClose={() => setRet(false)} />}
    </>
  );
}

const UNDO_SECONDS = 30;

/** Phone header on a bill: "← A/26-27/0142". */
function BillHead({ title, sub }: { title: string; sub: string }) {
  useScreen({ title, sub, back: "/sales/" });
  return null;
}

/** Shown right after saving: what to do next with this bill. */
function SavedPanel({ sale, onPdf, busy }: { sale: Sale; onPdf: () => void; busy: boolean }) {
  const { t, ctx, shop, has } = useApp();
  const router = useRouter();
  const [err, setErr] = useState("");
  const party = useLiveQuery(async () => (sale.partyId ? ((await db.parties.get(sale.partyId)) ?? null) : null), [sale.partyId]);
  const bal = useLiveQuery(async () => (sale.partyId ? ((await balances("farmer")).get(sale.partyId) ?? 0) : 0), [sale.partyId]);
  const [left, setLeft] = useState(() => Math.max(0, UNDO_SECONDS - Math.floor((Date.now() - Date.parse(sale.createdAt)) / 1000)));
  useScreen({ title: t("billSavedTitle"), back: "/", right: <Link href="/" className="px-3 text-[15px] font-semibold text-emerald-700">{t("done")}</Link> });
  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);
  // With the Kisan app on, the bill message also carries the farmer's own khata link.
  const appOn = has("kisanApp") && !!party && party.type === "farmer" && !!party.phone;
  const textWith = (appLink: string) =>
    [shareText(sale, shop.name), sale.credit > 0 && bal ? payLinkLine(t, shop, bal, party ?? null) : "", appLink ? t("khataLinkLine").replace("{link}", appLink) : ""].filter(Boolean).join("\n");
  const text = textWith(appOn && party?.portalToken ? farmerAppUrl(party.shopId, party.portalToken) : "");
  const waHref = party?.phone ? whatsappLink(party.phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  const sendWa = async (e: React.MouseEvent) => {
    if (!appOn || !party || party.portalToken) return; // the plain link already has everything
    e.preventDefault();
    const w = window.open("", "_blank");
    const url = whatsappLink(party.phone, textWith(await farmerLink(party)));
    if (w) w.location.href = url;
    else window.location.assign(url);
  };
  const undo = async () => {
    if (!confirm(t("undoConfirm"))) return;
    try {
      await cancelSale(ctx, sale, "undone right after saving");
      router.replace(`/billing/?copy=${sale.id}`);
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <div className="no-print mx-auto mb-4 max-w-lg">
      <div className="flex flex-col items-center gap-1 py-3 text-center">
        <span className="mb-1 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><Icon name="check" size={30} stroke={2.6} /></span>
        <div className="text-[30px] font-bold leading-tight">{money(sale.total).replace(/\.00$/, "")}</div>
        <div className="text-sm text-slate-500">{t("billWord")} {sale.billNo}{sale.partyName ? ` · ${sale.partyName}` : ""}</div>
        {sale.credit > 0 && bal !== undefined && (
          <div className="mt-1 rounded-full bg-orange-50 px-3 py-1 text-[13px] font-semibold text-orange-700">
            {t("addedToUdhaar").replace("{amt}", money(sale.credit)).replace("{bal}", money(bal))}
          </div>
        )}
      </div>
      <Card>
        <div className="mb-2.5 text-[15px] font-bold">{t("sendToFarmer")}</div>
        <a href={waHref} onClick={sendWa} target="_blank" rel="noreferrer" className="flex h-[52px] items-center justify-center gap-2 rounded-[12px] bg-emerald-700 text-base font-bold text-white">
          <Icon name="chat" size={20} /> {t("sendWhatsapp")}
        </a>
        <p className="mt-1 text-center text-xs text-slate-500">
          {party?.phone ? t("waTo").replace("{phone}", party.phone) : t("waNoPhone")}
          {sale.credit > 0 && shop.upiId ? ` · ${t("waWithUpi")}` : ""}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => window.print()}>{t("print")}</Button>
          <Button variant="secondary" disabled={busy} onClick={onPdf}>{t("sharePdf")}</Button>
        </div>
      </Card>
      {left > 0 && (
        <div className="mt-3 flex items-center gap-3 rounded-[14px] border border-slate-200 bg-white p-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{t("madeMistake")}</div>
            <div className="text-xs text-slate-500">{t("undoHint").replace("{n}", String(left))}</div>
          </div>
          <Button variant="secondary" onClick={undo}><Icon name="undo" size={16} /> {t("undo")}</Button>
        </div>
      )}
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <Link href="/billing/" className="mt-3 flex h-[54px] items-center justify-center rounded-[14px] border-2 border-emerald-700 text-[17px] font-bold text-emerald-700">
        + {t("nextBill")}
      </Link>
      <div className="mt-4 text-center text-xs text-slate-500">{t("billBelow")}</div>
    </div>
  );
}

function payLinkLine(t: (k: string) => string, shop: Parameters<typeof payLink>[0], bal: number, party: Party | null) {
  const link = payLink(shop, bal, `${shop.name}${party ? ` - ${party.name}` : ""}`);
  return link ? `${t("udhaarBalance")}: ${money(bal)}\n${t("payHere")}: ${link}` : `${t("udhaarBalance")}: ${money(bal)}`;
}

function shareText(s: Sale, shopName: string) {
  const lines = s.items.map((i) => `${i.name} x ${i.qty} = ₹${i.amount.toFixed(2)}`);
  return [
    `${shopName}`,
    `Bill ${s.billNo} · ${fmtDate(s.date)}`,
    ...lines,
    `Total: ${money(s.total)}`,
    s.credit > 0 ? `Credit: ${money(s.credit)}${s.dueDate ? ` (due ${fmtDate(s.dueDate)})` : ""}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
