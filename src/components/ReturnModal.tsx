"use client";

import { useEffect, useState } from "react";
import { calcPurchaseLine, calcSaleLine, money, r2 } from "@/lib/calc";
import { returnedQty, saveReturn } from "@/lib/ops";
import type { LineItem } from "@/lib/types";
import { useApp } from "./AppProvider";
import { Button, Modal, NumInput, Select, Table } from "./ui";

export function ReturnModal({
  kind,
  refId,
  refNo,
  partyId,
  items,
  onClose,
}: {
  kind: "sale" | "purchase";
  refId: string;
  refNo: string;
  partyId: string;
  items: LineItem[];
  onClose: () => void;
}) {
  const { t, ctx } = useApp();
  const [done, setDone] = useState<Map<string, number>>(new Map());
  const [qty, setQty] = useState<number[]>(items.map(() => 0));
  const [settle, setSettle] = useState<"credit" | "cash">(partyId ? "credit" : "cash");
  const [err, setErr] = useState("");
  useEffect(() => {
    returnedQty(refId).then(setDone);
  }, [refId]);
  const lines = items
    .map((li, i) => ({ li, q: qty[i] }))
    .filter((x) => x.q > 0)
    .map(({ li, q }) => (kind === "sale" ? calcSaleLine({ ...li, qty: q }) : calcPurchaseLine({ ...li, qty: q, freeQty: 0 })));
  const tot = { total: r2(lines.reduce((s, l) => s + l.amount, 0)) };
  const save = async () => {
    for (let i = 0; i < items.length; i++) {
      const max = items[i].qty - (done.get(items[i].batchId) ?? 0);
      if (qty[i] > max) return setErr(t("errReturnMax").replace("{name}", items[i].name).replace("{n}", String(max)));
    }
    if (!lines.length) return;
    try {
      await saveReturn(ctx, kind, refId, refNo, partyId, lines, settle);
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={t(kind === "sale" ? "saleReturn" : "purchaseReturn")} wide>
      <Table>
        <thead>
          <tr>
            <th>{t("items")}</th>
            <th>{t("batch")}</th>
            <th className="text-right">{t("qty")}</th>
            <th className="w-32 text-right">{t("returnQty")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((li, i) => (
            <tr key={i}>
              <td>{li.name}</td>
              <td>{li.batchNo}</td>
              <td className="text-right">
                {li.qty}
                {done.get(li.batchId) ? <span className="text-xs text-slate-500"> (−{done.get(li.batchId)})</span> : null}
              </td>
              <td>
                <NumInput value={qty[i]} onChange={(n) => setQty(qty.map((x, j) => (j === i ? n : x)))} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          {t("settle")}
          <Select value={settle} onChange={(e) => setSettle(e.target.value as "credit" | "cash")} className="w-48">
            {partyId && <option value="credit">{t("adjustKhata")}</option>}
            <option value="cash">{t("refundCash")}</option>
          </Select>
        </label>
        <div className="text-lg font-bold">{money(tot.total)}</div>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        <Button onClick={save} disabled={!lines.length}>{t("save")}</Button>
      </div>
    </Modal>
  );
}
