"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Invoice } from "@/components/Invoice";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Input, PageTitle, Select, Table } from "@/components/ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { setEstimateStatus } from "@/lib/ops2";
import { elementToPdf, shareOrDownload } from "@/lib/pdf";
import type { Estimate, Sale } from "@/lib/types";

export default function Page() {
  return (
    <Suspended>
      <EstimatesPage />
    </Suspended>
  );
}

function EstimatesPage() {
  const id = useSearchParams().get("id");
  return id ? <EstimateView id={id} /> : <EstimateList />;
}

const tone = (s: Estimate["status"]) => (s === "open" ? "blue" : s === "converted" ? "green" : "slate");

function EstimateList() {
  const { t } = useApp();
  const [from, setFrom] = useState(addDays(today(), -60));
  const [status, setStatus] = useState<"" | Estimate["status"]>("open");
  const [q, setQ] = useState("");
  const list = useLiveQuery(() => db.estimates.where("date").aboveOrEqual(from).reverse().sortBy("date"), [from]);
  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return (list ?? []).filter((e) => !e.deleted && (!status || e.status === status) && (!s || e.no.toLowerCase().includes(s) || e.partyName.toLowerCase().includes(s)));
  }, [list, status, q]);
  return (
    <>
      <PageTitle action={<Link href="/billing/?mode=estimate"><Button>+ {t("newEstimate")}</Button></Link>}>{t("estimates")}</PageTitle>
      <p className="mb-3 text-sm text-slate-600">{t("estimatesHint")}</p>
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_160px_160px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">{t("all")}</option>
            <option value="open">{t("est_open")}</option>
            <option value="converted">{t("est_converted")}</option>
            <option value="cancelled">{t("est_cancelled")}</option>
          </Select>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        {rows.length === 0 ? <Empty>{t("noData")}</Empty> : (
          <Table>
            <thead><tr><th>{t("estimateNo")}</th><th>{t("date")}</th><th>{t("name")}</th><th>{t("validTill")}</th><th className="text-right">{t("total")}</th><th></th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td><Link className="font-medium text-emerald-800 underline" href={`/estimates/?id=${e.id}`}>{e.no}</Link></td>
                  <td>{fmtDate(e.date)}</td>
                  <td>{e.partyName}</td>
                  <td>{fmtDate(e.validTill)} {e.status === "open" && e.validTill < today() && <Badge tone="amber">{t("expired")}</Badge>}</td>
                  <td className="text-right">{money(e.total)}</td>
                  <td><Badge tone={tone(e.status)}>{t("est_" + e.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

function EstimateView({ id }: { id: string }) {
  const { t, ctx, shop } = useApp();
  const router = useRouter();
  const e = useLiveQuery(async () => (await db.estimates.get(id)) ?? null, [id]);
  const [busy, setBusy] = useState(false);
  if (e === undefined) return null;
  if (e === null) return <Empty>{t("noData")}</Empty>;
  const asSale = { ...e, billNo: e.no, status: "active", paidCash: 0, paidUpi: 0, credit: 0, dueDate: "", season: "" } as unknown as Sale;
  const pdf = async () => {
    const el = document.getElementById("estimate-pdf");
    if (!el) return;
    setBusy(true);
    try {
      const w = shop.paperSize === "58mm" ? 58 : shop.paperSize === "80mm" ? 80 : 0;
      const blob = await elementToPdf(el, w ? { widthMm: w, singlePage: true } : { widthMm: 210 });
      await shareOrDownload(blob, `${e.no.replace(/\//g, "-")}.pdf`, `${shop.name} · ${t("estimate")} ${e.no} · ${money(e.total)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => router.push("/estimates/")}>←</Button>
        <h1 className="text-xl font-bold">{e.no}</h1>
        <Badge tone={tone(e.status)}>{t("est_" + e.status)}</Badge>
        <div className="flex-1" />
        <Button onClick={() => window.print()}>{t("print")}</Button>
        <Button variant="secondary" disabled={busy} onClick={pdf}>PDF / {t("share")}</Button>
        {e.status === "open" && (
          <>
            <Button variant="secondary" onClick={() => router.push(`/billing/?estimate=${e.id}`)}>{t("edit")}</Button>
            <Button onClick={() => router.push(`/billing/?from=${e.id}`)}>{t("makeBill")}</Button>
            <Button variant="danger" onClick={async () => { if (confirm(t("confirmCancel"))) await setEstimateStatus(ctx, e.id, "cancelled"); }}>{t("cancel")}</Button>
          </>
        )}
        {e.status === "converted" && e.saleId && <Link href={`/sales/?id=${e.saleId}`}><Button variant="secondary">{t("viewBill")}</Button></Link>}
      </div>
      <div className="rounded-xl bg-white p-2 shadow-sm print:shadow-none">
        <div id="estimate-pdf" className="mx-auto w-fit bg-white">
          <Invoice sale={asSale} estimate={{ validTill: e.validTill, note: e.note }} />
        </div>
      </div>
    </>
  );
}
