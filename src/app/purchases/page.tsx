"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { ReturnModal } from "@/components/ReturnModal";
import { Badge, Button, Card, Empty, Input, Modal, PageTitle, Table } from "@/components/ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { audit, db, nowIso, today } from "@/lib/db";
import { allocatedTo, cancelPurchase } from "@/lib/ops";
import type { Purchase, Return } from "@/lib/types";

export default function Page() {
  return (
    <Suspended>
      <PurchasesPage />
    </Suspended>
  );
}

function PurchasesPage() {
  const { t } = useApp();
  const params = useSearchParams();
  const openId = params.get("id");
  const retFor = params.get("return") === "1";
  const [from, setFrom] = useState(addDays(today(), -30));
  const [to, setTo] = useState(today());
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Purchase | null>(null);
  // Open a purchase from a link (purchase order, expiry return).
  useEffect(() => {
    if (openId) db.purchases.get(openId).then((p) => p && setOpen(p));
  }, [openId]);
  const list = useLiveQuery(() => db.purchases.where("date").between(from, to, true, true).reverse().sortBy("date"), [from, to]);
  const rets = useLiveQuery(() => db.returns.where("kind").equals("purchase").toArray(), []);
  const filtered = useMemo(() => {
    const s = q.toLowerCase();
    return (list ?? []).filter((p) => !s || p.billNo.toLowerCase().includes(s) || p.supplierName.toLowerCase().includes(s));
  }, [list, q]);
  const pendingCN = (rets ?? []).filter((r) => !r.creditNoteReceived && r.settle === "credit");
  return (
    <>
      <PageTitle action={<Link href="/purchase/"><Button>+ {t("purchase")}</Button></Link>}>{t("purchases")}</PageTitle>
      {pendingCN.length > 0 && <PendingCreditNotes rets={pendingCN} />}
      <Card>
        <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_160px_160px]">
          <Input placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ph-hide" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ph-hide" />
        </div>
        {filtered.length === 0 ? (
          <Empty>{t("noData")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("date")}</th>
                <th>{t("suppliers")}</th>
                <th>{t("billNo")}</th>
                <th className="ph-hide">{t("dueDate")}</th>
                <th className="text-right">{t("total")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className={p.status === "cancelled" ? "line-through opacity-50" : ""}>
                  <td>{fmtDate(p.date)}</td>
                  <td>{p.supplierName}</td>
                  <td><button className="text-emerald-800 underline" onClick={() => setOpen(p)}>{p.billNo}</button></td>
                  <td className="ph-hide">{fmtDate(p.dueDate)}</td>
                  <td className="text-right">{money(p.total)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {open && <PurchaseView p={open} startReturn={retFor && open.id === openId} onClose={() => setOpen(null)} />}
    </>
  );
}

function PendingCreditNotes({ rets }: { rets: Return[] }) {
  const { t, ctx } = useApp();
  return (
    <Card className="mb-4 border-amber-300" title={`${t("creditNote")} — pending (${rets.length})`}>
      {rets.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm">
          <span>{fmtDate(r.date)} · {r.refNo} · {money(r.total)}</span>
          <Button
            variant="secondary"
            onClick={async () => {
              const no = prompt(t("creditNoteNoPrompt"));
              if (no === null) return;
              await db.returns.update(r.id, { creditNoteReceived: 1, creditNoteNo: no, updatedAt: nowIso() });
              await audit(ctx.shopId, ctx.user, "returns", r.id, "update", "credit note " + no);
            }}
          >
            {t("creditNoteReceived")}
          </Button>
        </div>
      ))}
    </Card>
  );
}

function PurchaseView({ p, onClose, startReturn }: { p: Purchase; onClose: () => void; startReturn?: boolean }) {
  const { t, ctx, can } = useApp();
  const [ret, setRet] = useState(!!startReturn);
  const [err, setErr] = useState("");
  const paid = useLiveQuery(() => allocatedTo(p.id), [p.id]);
  return (
    <Modal open onClose={onClose} title={`${p.supplierName} · ${p.billNo}`} wide>
      <div className="mb-2 text-sm text-slate-600">
        {fmtDate(p.date)} · {t("dueDate")} {fmtDate(p.dueDate)} · {t("paid")} {money(paid ?? 0)}{" "}
        {p.status === "cancelled" && <Badge tone="red">{t("cancelled")}</Badge>}
      </div>
      <Table>
        <thead>
          <tr>
            <th>{t("items")}</th>
            <th>{t("batch")}</th>
            <th>{t("expiry")}</th>
            <th className="text-right">{t("qty")}</th>
            <th className="text-right">{t("rate")}</th>
            <th className="text-right">{t("amount")}</th>
          </tr>
        </thead>
        <tbody>
          {p.items.map((i, n) => (
            <tr key={n}>
              <td>{i.name}</td>
              <td>{i.batchNo}</td>
              <td>{fmtDate(i.expiry)}</td>
              <td className="text-right">{i.qty}{i.freeQty ? ` + ${i.freeQty}` : ""}</td>
              <td className="text-right">{i.rate}</td>
              <td className="text-right">{money(i.amount)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-2 text-right text-lg font-bold">{money(p.total)}</div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {p.status === "active" && (
        <div className="mt-3 flex justify-end gap-2">
          {can("editBills") && (
            <Link href={`/purchase/?edit=${p.id}`}><Button variant="secondary">{t("edit")}</Button></Link>
          )}
          <Button variant="secondary" onClick={() => setRet(true)}>{t("purchaseReturn")}</Button>
          {can("editBills") && (
            <Button
              variant="danger"
              onClick={async () => {
                if (!confirm(t("confirmCancel"))) return;
                try {
                  await cancelPurchase(ctx, p, "cancelled");
                  onClose();
                } catch (e) {
                  setErr(t((e as Error).message));
                }
              }}
            >
              {t("cancelBill")}
            </Button>
          )}
        </div>
      )}
      {ret && <ReturnModal kind="purchase" refId={p.id} refNo={p.billNo} partyId={p.supplierId} items={p.items} onClose={() => setRet(false)} />}
    </Modal>
  );
}
