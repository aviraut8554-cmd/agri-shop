"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { fmtDate, gstSummary, money } from "@/lib/calc";
import { translate } from "@/lib/i18n";
import type { Return, Sale } from "@/lib/types";
import { useApp } from "./AppProvider";
import { cx } from "./ui";
import { upiUri } from "@/lib/ops2";

/** Tax invoice for a sale, or a credit note when `ret` (a sales return) is given. */
export function Invoice({ sale, ret, estimate }: { sale: Sale; ret?: Return; estimate?: { validTill: string; note: string } }) {
  const { shop } = useApp();
  const qrAmount = !ret && !estimate && shop.upiId && sale.status === "active" ? sale.credit : 0;
  const qr = useLiveQuery(async () => {
    if (!qrAmount || !shop.upiId) return "";
    const QR = (await import("qrcode")).default;
    return QR.toDataURL(upiUri(shop.upiId, shop.name, qrAmount, sale.billNo), { width: 160, margin: 0 });
  }, [qrAmount, shop.upiId, sale.billNo]);
  const t = (k: string) => translate(shop.billLang || "en", k);
  const licences = useLiveQuery(() => db.licences.toArray(), []);
  const party = useLiveQuery(async () => (sale.partyId ? (await db.parties.get(sale.partyId)) ?? null : null), [sale.partyId]);
  const companies = useLiveQuery(async () => new Map((await db.products.toArray()).map((p) => [p.id, p.company])), []);
  const narrow = shop.paperSize !== "a4";
  const items = ret ? ret.items : sale.items;
  const gst = gstSummary(items, !!sale.interState);
  return (
    <div className={cx("mx-auto bg-white p-2 text-black", `bill-${shop.paperSize}`)}>
      <div className="text-center">
        <div className="text-[1.4em] font-bold">{shop.name}</div>
        <div>{shop.address}</div>
        <div>{[shop.phone && `Ph: ${shop.phone}`, shop.gstin && `GSTIN: ${shop.gstin}`].filter(Boolean).join(" · ")}</div>
        {(licences ?? []).filter((l) => !l.deleted).length > 0 && (
          <div className="text-[0.85em]">
            {(licences ?? []).filter((l) => !l.deleted).map((l) => `${l.kind} Lic: ${l.number}`).join(" · ")}
          </div>
        )}
        <div className="mt-1 border-y border-black py-0.5 font-bold">
          {estimate ? t("estimate") : ret ? t("creditNote") : t("invoice")} {!ret && !estimate && sale.status === "cancelled" && `— ${t("cancelled").toUpperCase()}`}
        </div>
      </div>
      <div className="mt-1 flex justify-between">
        <span>{estimate ? t("estimateNo") : ret ? t("creditNote") : t("billNo")}: <b>{ret ? ret.creditNoteNo : sale.billNo}</b></span>
        <span>{fmtDate(ret ? ret.date : sale.date)}</span>
      </div>
      {estimate?.validTill && <div>{t("validTill")}: {fmtDate(estimate.validTill)}</div>}
      {ret && <div>{t("against")}: {sale.billNo} ({fmtDate(sale.date)})</div>}
      <div>
        {sale.partyId ? sale.partyName : t("walkIn")}
        {party && [party.village, party.phone].filter(Boolean).length > 0 && ` · ${[party.village, party.phone].filter(Boolean).join(" · ")}`}
        {party?.gstin && ` · GSTIN ${party.gstin}`}
      </div>
      <div className="text-[0.85em]">{t("placeOfSupply")}: {sale.partyState || shop.state}</div>
      <table className="mt-1 w-full border-collapse [&_td]:align-top [&_td]:pl-1.5 [&_td:first-child]:pl-0 [&_th]:border-b [&_th]:border-black [&_th]:pl-1.5 [&_th:first-child]:pl-0 [&_th]:text-left">
        <thead>
          <tr>
            <th>{t("items")}</th>
            <th className="text-right">{t("qty")}</th>
            <th className="text-right">{t("rate")}</th>
            <th className="text-right">{t("amount")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, n) => (
            <tr key={n} className="border-b border-dashed border-gray-400">
              <td>
                {i.name}
                <div className="text-[0.85em]">
                  {[companies?.get(i.productId) && `${t("mfr")}: ${companies.get(i.productId)}`, i.hsn && `HSN ${i.hsn}`, `B:${i.batchNo}`, i.expiry && `Exp:${fmtDate(i.expiry)}`, `GST ${i.gstRate}%`, i.discountPct ? `-${i.discountPct}%` : ""].filter(Boolean).join(" ")}
                </div>
              </td>
              <td className="text-right">{i.qty} {narrow ? "" : i.unit}</td>
              <td className="text-right">{i.rate.toFixed(2)}</td>
              <td className="text-right">{i.amount.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="mt-1 w-full text-[0.85em] [&_td]:pl-1.5 [&_th]:pl-1.5">
        <thead>
          <tr className="border-b border-black">
            <th className="text-left">GST</th>
            <th className="text-right">{t("taxable")}</th>
            {sale.interState ? <th className="text-right">IGST</th> : <><th className="text-right">CGST</th><th className="text-right">SGST</th></>}
          </tr>
        </thead>
        <tbody>
          {gst.map((g) => (
            <tr key={g.rate}>
              <td>{g.rate}%</td>
              <td className="text-right">{g.taxable.toFixed(2)}</td>
              {sale.interState ? <td className="text-right">{g.igst.toFixed(2)}</td> : <><td className="text-right">{g.cgst.toFixed(2)}</td><td className="text-right">{g.sgst.toFixed(2)}</td></>}
            </tr>
          ))}
        </tbody>
      </table>
      {estimate ? (
        <div className="mt-1 border-t border-black pt-1">
          <div className="flex justify-between"><span>{t("roundOff")}</span><span>{sale.roundOff.toFixed(2)}</span></div>
          <div className="flex justify-between text-[1.3em] font-bold"><span>{t("netTotal")}</span><span>{money(sale.total)}</span></div>
          {estimate.note && <div className="mt-1">{estimate.note}</div>}
          <div className="mt-1 text-[0.85em]">{t("estimateFooter")}</div>
        </div>
      ) : ret ? (
        <div className="mt-1 border-t border-black pt-1">
          <div className="flex justify-between text-[1.3em] font-bold"><span>{t("total")}</span><span>{money(ret.total)}</span></div>
          <div>{ret.settle === "cash" ? t("refundCash") : t("adjustKhata")}</div>
        </div>
      ) : (
      <div className="mt-1 border-t border-black pt-1">
        <div className="flex justify-between"><span>{t("roundOff")}</span><span>{sale.roundOff.toFixed(2)}</span></div>
        <div className="flex justify-between text-[1.3em] font-bold"><span>{t("netTotal")}</span><span>{money(sale.total)}</span></div>
        {sale.paidCash > 0 && <div className="flex justify-between"><span>{t("cash")}</span><span>{money(sale.paidCash)}</span></div>}
        {sale.paidUpi > 0 && <div className="flex justify-between"><span>{t("upi")}</span><span>{money(sale.paidUpi)}</span></div>}
        {sale.credit > 0 && (
          <div className="flex justify-between font-bold">
            <span>{t("credit")} {sale.dueDate && `(${t("dueDate")} ${fmtDate(sale.dueDate)})`}</span>
            <span>{money(sale.credit)}</span>
          </div>
        )}
      </div>
      )}
      {qr && (
        <div className="mt-2 flex items-center justify-center gap-2 text-[0.85em]">
          <img src={qr} alt="UPI" width={80} height={80} />
          <div>{t("scanToPay")}<div className="font-bold">{money(qrAmount)}</div><div>{shop.upiId}</div></div>
        </div>
      )}
      {shop.billFooter && <div className="mt-2 text-center text-[0.85em]">{shop.billFooter}</div>}
    </div>
  );
}
