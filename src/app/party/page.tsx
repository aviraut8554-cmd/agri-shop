"use client";

import { Icon } from "@/components/icons";
import { useScreen } from "@/components/Screen";
import Link from "next/link";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { notifyFarmerSoon, reopenRequestFor } from "@/lib/kisan";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { PartyForm } from "@/components/PartiesList";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, Select, Table } from "@/components/ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { audit, db, nowIso, today } from "@/lib/db";
import { deletePayment, ledger, openDocs, savePayment, type LedgerRow, type OpenDoc } from "@/lib/ops";
import { deleteAdjustment, pendingInterest, saveAdjustment } from "@/lib/ops2";
import { ReminderButton } from "@/components/Reminder";
import { SendAppLink } from "@/components/KisanRequests";
import { elementToPdf, shareOrDownload } from "@/lib/pdf";
import type { Party, PayMode, Sale } from "@/lib/types";
import { farmerRating, lateDays, planState, splitPlan } from "@/lib/credit";

export default function Page() {
  return (
    <Suspended>
      <PartyPage />
    </Suspended>
  );
}

function PartyPage() {
  const sp = useSearchParams();
  const id = sp.get("id") ?? "";
  const openPay = sp.get("pay") === "1";
  const { t } = useApp();
  const party = useLiveQuery(async () => (await db.parties.get(id)) ?? null, [id]);
  if (party === undefined) return null;
  if (party === null) return <Empty>{t("noData")}</Empty>;
  return <PartyView party={party} openPay={openPay} />;
}

function PartyView({ party, openPay }: { party: Party; openPay?: boolean }) {
  const { t, shop, can, ctx, has } = useApp();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [pay, setPay] = useState(!!openPay);
  const [planOpen, setPlanOpen] = useState(false);
  const [settle, setSettle] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today());
  // Re-run when any related table changes.
  const data = useLiveQuery(async () => {
    const [l, docs] = await Promise.all([ledger(party), openDocs(party)]);
    const interest = await pendingInterest(shop, party, docs);
    const adjustments = (await db.adjustments.where("partyId").equals(party.id).toArray()).filter((a) => !a.deleted).sort((a, b) => b.date.localeCompare(a.date));
    const sales = new Map((party.type === "farmer" ? await db.sales.where("partyId").equals(party.id).toArray() : []).map((s) => [s.id, s]));
    return { l, docs, interest, adjustments, sales };
  }, [party, shop]);
  const payments = useLiveQuery(() => db.payments.where("partyId").equals(party.id).reverse().sortBy("date"), [party.id]);
  if (!data) return null;
  const { l, docs, interest, adjustments, sales } = data;
  const open = docs.filter((d) => d.due > 0);
  const rows = l.rows.filter((r) => (!from || r.date >= from) && r.date <= to);
  const openingForRange = from ? (l.rows.filter((r) => r.date < from).pop()?.balance ?? 0) : 0;
  const isFarmer = party.type === "farmer";
  const td = today();
  const statementPdf = async () => {
    // The statement card is hidden on phones until opened; show it while the PDF is made.
    setShowAll(true);
    await new Promise((r) => setTimeout(r, 50));
    const el = document.getElementById("statement-pdf");
    if (!el) return;
    const blob = await elementToPdf(el, { widthMm: 210 });
    await shareOrDownload(blob, `statement-${party.name.replace(/\s+/g, "-")}-${to}.pdf`, `${shop.name}: ${party.name} — ${t("balance")} ${money(l.balance)}`);
  };
  const overdueAmt = open.filter((d) => d.dueDate < td).reduce((s, d) => s + d.due, 0);
  const overdueSince = open.filter((d) => d.dueDate < td).map((d) => d.dueDate).sort()[0] ?? "";

  return (
    <>
      <PartyHead party={party} />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2 max-sm:hidden">
        <Button variant="secondary" onClick={() => router.push(isFarmer ? "/farmers/" : "/suppliers/")}>←</Button>
        <div>
          <h1 className="text-xl font-bold">{party.name} {party.nameLocal && <span className="font-normal text-slate-500">· {party.nameLocal}</span>}</h1>
          <div className="text-sm text-slate-600">{[party.village, party.phone, party.gstin].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="flex-1" />
        <Button variant="secondary" onClick={() => setEdit(true)}>{t("edit")}</Button>
        <div className="ph-hide flex flex-wrap gap-2">
        {isFarmer && <Link href={`/billing/?party=${party.id}`}><Button variant="secondary">+ {t("newBill")}</Button></Link>}
        {isFarmer && <ReminderButton party={party} due={l.balance} overdueSince={open.find((d) => d.dueDate < td)?.dueDate ?? ""} />}
        <SendAppLink party={party} />
        {isFarmer && can("editBills") && l.balance > 0 && <Button variant="secondary" onClick={() => setSettle(true)}>{t("settleAccount")}</Button>}
        {(isFarmer || can("payments")) && <Button onClick={() => setPay(true)}>{t(isFarmer ? "takePayment" : "makePayment")}</Button>}
        </div>
      </div>

      {/* Phone: one card with the balance and the two things you do here. */}
      <div className="ph-only no-print">
        <div className="mb-4 rounded-[14px] border border-slate-200 bg-white p-4">
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="text-sm text-slate-500">{l.balance < -0.004 ? t("advanceHeld") : t(isFarmer ? "toCollect" : "toPay")}</div>
              <div className={`text-[30px] font-bold leading-tight ${l.balance > 0 ? "text-slate-900" : "text-emerald-700"}`}>{money(Math.abs(l.balance)).replace(/\.00$/, "")}</div>
            </div>
            {overdueAmt > 0.5 && (
              <div className="text-right">
                <div className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700">{t("overdueAmt").replace("{amt}", money(overdueAmt).replace(/\.00$/, ""))}</div>
                {overdueSince && <div className="mt-1 text-xs text-slate-500">{t("since")} {fmtDate(overdueSince)}</div>}
              </div>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(isFarmer || can("payments")) && <Button className="h-12 whitespace-nowrap px-2 text-[15px]" onClick={() => setPay(true)}>₹ {t(isFarmer ? "takePayment" : "makePayment")}</Button>}
            {isFarmer && party.phone && l.balance > 0 ? (
              <div className="[&_a]:block [&_button]:h-12 [&_button]:w-full [&_button]:whitespace-nowrap [&_button]:px-2 [&_button]:text-[15px]"><ReminderButton party={party} due={l.balance} overdueSince={overdueSince} /></div>
            ) : (
              isFarmer && <Link href={`/billing/?party=${party.id}`}><Button variant="secondary" className="h-12 w-full">+ {t("newBill")}</Button></Link>
            )}
          </div>
          {isFarmer && party.phone && l.balance > 0 && (
            <Link href={`/billing/?party=${party.id}`} className="mt-3 block text-center text-sm font-semibold text-emerald-800">+ {t("newBillFor").replace("{name}", party.name)}</Link>
          )}
          {isFarmer && can("editBills") && l.balance > 0 && (
            <button className="mt-2 block w-full text-center text-xs text-slate-500 underline" onClick={() => setSettle(true)}>{t("settleAccount")}</button>
          )}
          <SendAppLink party={party} className="mt-3 w-full" />
        </div>
      </div>

      <div className="no-print ph-hide mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card><div className="text-xs uppercase text-slate-500">{l.balance < -0.004 ? t("advanceHeld") : t("balance")}</div><div className={`text-2xl font-bold ${l.balance > 0 ? "text-red-700" : "text-emerald-700"}`}>{money(Math.abs(l.balance))}</div></Card>
        <Card><div className="text-xs uppercase text-slate-500">{t("overdue")}</div><div className="text-2xl font-bold text-amber-700">{money(open.filter((d) => d.dueDate < td).reduce((s, d) => s + d.due, 0))}</div></Card>
        {isFarmer && party.creditLimit > 0 && <Card><div className="text-xs uppercase text-slate-500">{t("creditLimit")}</div><div className="text-2xl font-bold">{money(party.creditLimit)}</div></Card>}
      </div>

      {isFarmer && (
        <CreditCard party={party} balance={l.balance} docs={docs} canPlan={has("recovery") && can("editBills")} onPlan={() => setPlanOpen(true)} />
      )}
      {planOpen && <PlanModal party={party} balance={l.balance} onClose={() => setPlanOpen(false)} />}

      {isFarmer && interest.total > 0 && (
        <Card className="no-print mb-4" title={`${t("interestPending")} · ${money(interest.total)}`}
          action={can("editBills") ? (
            <Button variant="secondary" onClick={async () => {
              if (!confirm(t("addInterestConfirm").replace("{amt}", money(interest.total)))) return;
              await saveAdjustment(ctx, party, "interest", interest.total, td, `${shop.interestPctMonth}%/${t("month")}`, t("interest"));
            }}>{t("addInterest")}</Button>
          ) : undefined}
        >
          <Table>
            <thead><tr><th>{t("billNo")}</th><th className="text-right">{t("due")}</th><th>{t("from")}</th><th className="text-right">{t("days")}</th><th className="text-right">{t("interest")}</th></tr></thead>
            <tbody>{interest.lines.map((x) => <tr key={x.docId}><td>{x.no}</td><td className="text-right">{money(x.due)}</td><td>{fmtDate(x.fromDate)}</td><td className="text-right">{x.days}</td><td className="text-right">{money(x.interest)}</td></tr>)}</tbody>
          </Table>
          <p className="mt-2 text-xs text-slate-500">{t("interestHint").replace("{rate}", String(shop.interestPctMonth)).replace("{grace}", String(shop.interestGraceDays ?? 0))}</p>
        </Card>
      )}

      {isFarmer && <PhoneHistory rows={l.rows} docs={docs} sales={sales} onPdf={() => statementPdf()} onEdit={() => setEdit(true)} />}

      {open.length > 0 && (
        <Card className={`no-print mb-4 ${isFarmer ? "ph-hide" : ""}`} title={t("unpaidBills")}>
          <OpenTable docs={open} />
        </Card>
      )}

      {!showAll && !isFarmer && (
        <div className="ph-only no-print">
          <button onClick={() => setShowAll(true)} className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-emerald-800">
            {t("showStatement")} ▾
          </button>
        </div>
      )}
      <div className={showAll ? "" : "ph-hide"}>
      <Card
        title={`${t("statement")} — ${party.name}`}
        action={
          <div className="no-print flex flex-wrap gap-2">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
            <Button variant="secondary" onClick={() => window.print()}>{t("print")}</Button>
            <Button variant="secondary" onClick={() => statementPdf()}>
              PDF
            </Button>
          </div>
        }
      >
        <div id="statement-pdf" className="bg-white p-1">
          <div className="mb-2 text-sm">
            <div className="text-base font-bold">{shop.name}</div>
            <div className="text-slate-600">{[shop.address, shop.phone].filter(Boolean).join(" · ")}</div>
            <div className="mt-1">
              <b>{t("statement")}:</b> {party.name} · {[party.village, party.phone].filter(Boolean).join(" · ")} · {from ? fmtDate(from) : "…"} – {fmtDate(to)}
            </div>
          </div>
          <LedgerTable rows={rows} opening={openingForRange} />
          <div className="mt-2 text-right text-base font-bold">{l.balance < -0.004 ? `${t("advanceHeld")}: ${money(-l.balance)}` : `${t("balance")}: ${money(l.balance)}`}</div>
        </div>
      </Card>

      {can("editBills") && (payments ?? []).filter((p) => !p.deleted).length > 0 && (
        <Card className="no-print mt-4" title={t("payments")}>
          <Table>
            <tbody>
              {payments!.filter((p) => !p.deleted).map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.date)}</td>
                  <td>{p.mode.toUpperCase()} {p.reference}</td>
                  <td className="text-right">{money(p.amount)}</td>
                  <td className="text-right">
                    <button className="text-red-600 underline" onClick={async () => {
                      const fromApp = (p.note ?? "").includes("kisan:");
                      if (!confirm(fromApp ? t("kcDeleteKisanQ") : `${t("delete")}?`)) return;
                      try {
                        await deletePayment(ctx, p);
                        if (fromApp) await reopenRequestFor(p.id).catch(() => undefined);
                      } catch (e) {
                        alert(t((e as Error).message));
                      }
                    }}>
                      {t("delete")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {adjustments.length > 0 && (
        <Card className="no-print mt-4" title={t("adjustments")}>
          <Table>
            <tbody>
              {adjustments.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDate(a.date)}</td>
                  <td>{t("adj_" + a.kind)}</td>
                  <td>{[a.refNo, a.note].filter(Boolean).join(" · ")}</td>
                  <td className="text-right">{money(a.amount)}</td>
                  <td className="text-right">
                    {can("editBills") && <button className="text-red-600 underline" onClick={async () => { if (confirm(`${t("delete")}?`)) await deleteAdjustment(ctx, a); }}>{t("delete")}</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      </div>

      {settle && <SettleModal party={party} balance={l.balance} onClose={() => setSettle(false)} />}
      {edit && <PartyForm type={party.type} party={party} onClose={() => setEdit(false)} />}
      {pay && <PaymentModal party={party} docs={open} onClose={() => setPay(false)} />}
    </>
  );
}

/** Phone header: "← Ramesh Patil / Shirur · phone" with a call button. */
function PartyHead({ party }: { party: Party }) {
  const { t } = useApp();
  useScreen({
    title: party.name,
    sub: [party.village, party.phone].filter(Boolean).join(" · "),
    back: party.type === "farmer" ? "/farmers/" : "/suppliers/",
    right: party.phone ? (
      <a href={`tel:${party.phone}`} aria-label={t("call")} className="flex h-11 w-11 items-center justify-center text-emerald-700">
        <Icon name="phone" size={22} />
      </a>
    ) : undefined,
  });
  return null;
}

/** Phone: the farmer's history as in the design — one line per bill or payment, newest first. */
function PhoneHistory({ rows, docs, sales, onPdf, onEdit }: { rows: LedgerRow[]; docs: OpenDoc[]; sales: Map<string, Sale>; onPdf: () => void; onEdit: () => void }) {
  const { t } = useApp();
  const [all, setAll] = useState(false);
  const td = today();
  const due = new Map(docs.map((d) => [d.docId, d]));
  const list = [...rows].reverse().filter((r) => r.kind !== "paid_at_bill");
  const shown = all ? list : list.slice(0, 12);
  const when = (d: string) => (d === td ? t("today") : fmtDate(d));
  return (
    <section id="ph-history" className="ph-only no-print mb-4 rounded-[14px] border border-slate-200 bg-white px-4 pb-2 pt-3.5">
      <div className="mb-1 flex items-center justify-between">
        <h2 className="text-base font-bold">{t("history")}</h2>
        <button className="text-[13px] text-slate-500" onClick={onEdit}>{t("edit")}</button>
      </div>
      {shown.length === 0 && <p className="py-4 text-center text-sm text-slate-500">{t("noData")}</p>}
      {shown.map((r) => {
        const sale = r.kind === "sale" ? sales.get(r.id) : undefined;
        const d = sale ? due.get(sale.id) : undefined;
        const isBill = r.kind === "sale";
        const reduce = r.credit > 0 && r.debit === 0;
        let sub = when(r.date);
        let amt = isBill ? (sale ? sale.credit : r.debit) : r.debit || r.credit;
        if (sale) {
          if (sale.credit <= 0) {
            sub += ` · ${t("paidAtBillShort")}`;
            amt = sale.total;
          } else if (d && d.due > 0.004) sub += d.dueDate < td ? ` · ${t("overdueWord")}` : ` · ${t("dueOnShort").replace("{date}", fmtDate(d.dueDate))}`;
          else sub += ` · ${t("paidWord")}`;
        }
        const label = isBill
          ? `${t("billWord")} ${r.ref.split("/").pop()}${sale ? ` · ${sale.items.map((i) => i.name.split(" ")[0]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).join(", ")}` : ""}`
          : r.kind === "payment"
            ? `${t("paymentWord")} · ${r.ref.split(" ")[0] ? t(r.ref.split(" ")[0].toLowerCase()) : ""}`
            : r.kind === "opening"
              ? t("openingBalance")
              : t(r.kind === "return" ? "salesReturn" : r.kind === "refund" ? "refund" : "adj_" + r.kind);
        const late = sub.endsWith(t("overdueWord"));
        return (
          <div key={r.id} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
            <span className={`flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${isBill ? "bg-orange-50 text-orange-700" : "bg-emerald-100 text-emerald-700"}`}>{isBill ? "B" : "₹"}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{label}</div>
              <div className={`text-xs ${late ? "font-semibold text-orange-700" : "text-slate-500"}`}>{sub}</div>
            </div>
            <div className={`whitespace-nowrap text-[15px] font-bold ${reduce ? "text-emerald-700" : sale && sale.credit <= 0 ? "text-slate-400" : "text-orange-700"}`}>
              {reduce ? "−" : "+"}{money(amt).replace(/\.00$/, "")}
            </div>
          </div>
        );
      })}
      {list.length > shown.length && (
        <button className="w-full py-2 text-[13px] font-semibold text-slate-600" onClick={() => setAll(true)}>{t("showAll")} ({list.length})</button>
      )}
      <button className="w-full border-t border-slate-100 py-3 text-[13px] font-semibold text-emerald-700" onClick={onPdf}>{t("statementPdf")}</button>
    </section>
  );
}

function OpenTable({ docs }: { docs: OpenDoc[] }) {
  const { t } = useApp();
  const td = today();
  return (
    <Table>
      <thead>
        <tr>
          <th>{t("billNo")}</th>
          <th className="ph-hide">{t("date")}</th>
          <th>{t("dueDate")}</th>
          <th className="ph-hide text-right">{t("amount")}</th>
          <th className="ph-hide text-right">{t("paid")}</th>
          <th className="text-right">{t("due")}</th>
        </tr>
      </thead>
      <tbody>
        {docs.map((d) => (
          <tr key={d.docId}>
            <td>{d.no}</td>
            <td className="ph-hide">{fmtDate(d.date)}</td>
            <td>{fmtDate(d.dueDate)} {d.dueDate < td && <Badge tone="red">{t("overdue")}</Badge>}</td>
            <td className="ph-hide text-right">{money(d.amount)}</td>
            <td className="ph-hide text-right">{money(d.paid)}</td>
            <td className="text-right font-semibold">{money(d.due)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function LedgerTable({ rows, opening }: { rows: LedgerRow[]; opening: number }) {
  const { t } = useApp();
  const kindLabel: Record<string, string> = {
    opening: t("openingBalance"),
    sale: t("sales"),
    purchase: t("purchases"),
    paid_at_bill: t("paid"),
    payment: t("paid"),
    return: t("returns"),
    refund: t("refundCash"),
    interest: t("adj_interest"),
    discount: t("adj_discount"),
    writeoff: t("adj_writeoff"),
    scheme: t("adj_scheme"),
    other: t("adj_other"),
  };
  return (
    <Table>
      <thead>
        <tr>
          <th>{t("date")}</th>
          <th></th>
          <th>{t("reference")}</th>
          <th className="text-right">+</th>
          <th className="text-right">−</th>
          <th className="text-right">{t("balance")}</th>
        </tr>
      </thead>
      <tbody>
        {opening !== 0 && (
          <tr>
            <td></td>
            <td colSpan={4}>{t("openingBalance")}</td>
            <td className="text-right">{money(opening)}</td>
          </tr>
        )}
        {rows.map((r) => (
          <tr key={r.id}>
            <td>{fmtDate(r.date)}</td>
            <td>{kindLabel[r.kind] ?? r.kind}</td>
            <td>{r.ref}</td>
            <td className="text-right">{r.debit ? money(r.debit) : ""}</td>
            <td className="text-right">{r.credit ? money(r.credit) : ""}</td>
            <td className="text-right font-semibold">{money(r.balance)}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function PaymentModal({ party, docs, onClose }: { party: Party; docs: OpenDoc[]; onClose: () => void }) {
  const { t, ctx, shop, has } = useApp();
  const [amount, setAmount] = useState(0);
  const [mode, setMode] = useState<PayMode>("cash");
  const [reference, setReference] = useState("");
  const [chequeDate, setChequeDate] = useState("");
  const [date, setDate] = useState(today());
  const [note, setNote] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const choose = (next: string[]) => {
    setChosen(next);
    if (next.length) setAmount(Math.round(docs.filter((d) => next.includes(d.docId)).reduce((s, d) => s + d.due, 0) * 100) / 100);
  };
  const save = async () => {
    if (amount <= 0) return;
    // A typo like an extra zero would silently become advance; ask first.
    const due = Math.round(docs.reduce((s, d) => s + Math.max(d.due, 0), 0) * 100) / 100;
    if (amount > due + 0.005 && !confirm(t("payMoreThanDue").replace("{amt}", money(amount)).replace("{due}", money(due)).replace("{extra}", money(Math.round((amount - due) * 100) / 100)))) return;
    if (date > today() && !confirm(t("futureDateQ"))) return;
    try {
      const p = await savePayment(ctx, party, { date, amount, mode, reference, chequeDate, note, docIds: chosen });
      if (party.type === "farmer") notifyFarmerSoon(shop, has, { kind: "payment", paymentId: p.id });
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={t(party.type === "farmer" ? "takePayment" : "makePayment")}>
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("amount")}><NumInput autoFocus value={amount} onChange={setAmount} /></Field>
          <Field label={t("date")}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={t("mode")}>
            <Select value={mode} onChange={(e) => setMode(e.target.value as PayMode)}>
              {(["cash", "upi", "bank", "cheque"] as PayMode[]).map((m) => <option key={m} value={m}>{t(m)}</option>)}
            </Select>
          </Field>
          <Field label={t("reference")}><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          {mode === "cheque" && <Field label={`${t("cheque")} ${t("date")}`}><Input type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} /></Field>}
        </div>
        {docs.length > 0 && (
          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
            <div className="bg-slate-50 px-3 py-2 text-xs text-slate-600">{t("billNo")} ({t("oldestFirst")})</div>
            {docs.map((d) => (
              <label key={d.docId} className="flex items-center gap-2 border-t border-slate-100 px-3 py-2 text-sm">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  checked={chosen.includes(d.docId)}
                  onChange={(e) => choose(e.target.checked ? [...chosen, d.docId] : chosen.filter((x) => x !== d.docId))}
                />
                <span className="flex-1">{d.no} · {fmtDate(d.date)}</span>
                <span className="font-semibold">{money(d.due)}</span>
              </label>
            ))}
          </div>
        )}
        <Field label={t("notes")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <Button onClick={save} disabled={amount <= 0}>{t("save")} · {money(amount)}</Button>
      </div>
    </Modal>
  );
}

/** Close a farmer's account: take what he pays now and give the rest as discount or write it off. */
function SettleModal({ party, balance, onClose }: { party: Party; balance: number; onClose: () => void }) {
  const { t, ctx } = useApp();
  const [paid, setPaid] = useState(0);
  const [mode, setMode] = useState<PayMode>("cash");
  const [kind, setKind] = useState<"discount" | "writeoff">("discount");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const rest = Math.round((balance - paid) * 100) / 100;
  const save = async () => {
    setErr("");
    if (paid < 0 || paid > balance) return setErr(t("errAmount"));
    try {
      const d = today();
      if (paid > 0) await savePayment(ctx, party, { date: d, amount: paid, mode, reference: "", chequeDate: "", note: t("settleAccount"), docIds: [] });
      if (rest > 0) await saveAdjustment(ctx, party, kind, -rest, d, note || t("settleAccount"));
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={`${t("settleAccount")} — ${party.name}`}>
      <div className="grid gap-3">
        <p className="text-sm">{t("balance")}: <b>{money(balance)}</b></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("amountReceived")}><NumInput autoFocus value={paid} onChange={setPaid} /></Field>
          <Field label={t("mode")}>
            <Select value={mode} onChange={(e) => setMode(e.target.value as PayMode)}>
              {(["cash", "upi", "bank", "cheque"] as PayMode[]).map((m) => <option key={m} value={m}>{t(m)}</option>)}
            </Select>
          </Field>
          <Field label={t("restAs")}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as "discount" | "writeoff")}>
              <option value="discount">{t("adj_discount")}</option>
              <option value="writeoff">{t("adj_writeoff")}</option>
            </Select>
          </Field>
          <Field label={t("notes")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        <p className="text-sm text-slate-600">{t("settleSummary").replace("{paid}", money(paid)).replace("{rest}", money(Math.max(rest, 0)))}</p>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Payment rating, harvest months and the instalment plan, in one small card. */
function CreditCard({ party, balance, docs, canPlan, onPlan }: { party: Party; balance: number; docs: OpenDoc[]; canPlan: boolean; onPlan: () => void }) {
  const { t, ctx } = useApp();
  const td = today();
  const r = farmerRating(party, balance, docs, td);
  const late = lateDays(party, balance, docs, td);
  const st = party.plan?.parts.length ? planState(party.plan, balance, docs, td) : null;
  const tone = r === "A" ? "bg-emerald-100 text-emerald-800" : r === "B" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800";
  const clearPlan = async () => {
    if (!confirm(t("planClearQ"))) return;
    await db.parties.update(party.id, { plan: undefined, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "parties", party.id, "update", "instalment plan cleared");
  };
  return (
    <div id="credit-card"><Card className="no-print mb-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          <span id="rating-badge" className={`rounded-full px-2.5 py-0.5 text-sm font-bold ${tone}`}>{r}</span>
          <span className="text-slate-700">{t(`rating${r}`).replace("{n}", String(late))}</span>
        </span>
        <span className="text-slate-600">
          🌾 {t("harvestMonths")}:{" "}
          {party.harvestMonths?.length ? <b>{[...party.harvestMonths].sort((a, b) => a - b).map((m) => t(`m_${MONTHS[m - 1]}`)).join(", ")}</b> : <span className="text-slate-400">{t("harvestNotSet")}</span>}
        </span>
      </div>
      {st && party.plan ? (
        <div id="plan-box" className="mt-3 rounded-xl bg-sky-50 p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="text-sky-900">{t("kishtTitle")}</b>
            <span className="text-sky-900">
              {st.ask > 0.5 ? <b className="text-red-700">{t("planDueNow").replace("{amt}", money(st.ask))}</b> : t("planOnTrack")}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[...party.plan.parts].sort((a, b) => a.date.localeCompare(b.date)).map((x, i) => (
              <span key={i} className={`rounded-lg px-2 py-1 text-xs ${x.date < td ? "bg-white text-slate-500" : "bg-white font-semibold text-sky-900"}`}>
                {fmtDate(x.date)} · {money(x.amount)}
              </span>
            ))}
          </div>
          {party.plan.note && <div className="mt-2 text-slate-700">“{party.plan.note}”</div>}
          {canPlan && (
            <div className="mt-2 flex gap-3">
              <button className="text-xs font-semibold text-sky-800 underline" onClick={onPlan}>{t("edit")}</button>
              <button className="text-xs text-slate-500 underline" onClick={clearPlan}>{t("planClear")}</button>
            </div>
          )}
        </div>
      ) : (
        canPlan && balance > 0.5 && (
          <button id="plan-open" className="mt-3 text-sm font-semibold text-sky-800 underline-offset-2 hover:underline" onClick={onPlan}>+ {t("planMake")}</button>
        )
      )}
    </Card></div>
  );
}

/** Split the farmer's udhaar into dated instalments. Reminders then ask only for what is due. */
function PlanModal({ party, balance, onClose }: { party: Party; balance: number; onClose: () => void }) {
  const { t, ctx } = useApp();
  const td = today();
  const [amount, setAmount] = useState(Math.round(Math.max(0, balance)));
  const [n, setN] = useState(party.plan?.parts.length || 3);
  const [first, setFirst] = useState(party.plan?.parts[0]?.date && party.plan.parts[0].date >= td ? party.plan.parts[0].date : addDays(td, 30));
  const [gap, setGap] = useState(30);
  const [parts, setParts] = useState(party.plan?.parts.length ? party.plan.parts : splitPlan(Math.round(Math.max(0, balance)), 3, addDays(td, 30), 30));
  const [note, setNote] = useState(party.plan?.note ?? "");
  const [err, setErr] = useState("");
  const remake = (a = amount, nn = n, f = first, g = gap) => setParts(splitPlan(a, nn, f, g));
  const sum = parts.reduce((s, x) => s + x.amount, 0);
  const save = async () => {
    setErr("");
    if (parts.some((x) => !x.date || x.amount <= 0)) return setErr(t("planErrPart"));
    if (sum > balance + 0.5) return setErr(t("planErrMore").replace("{amt}", money(balance)));
    try {
      await db.parties.update(party.id, { plan: { start: party.plan?.start && party.plan.start <= td ? party.plan.start : td, parts: [...parts].sort((a, b) => a.date.localeCompare(b.date)), note: note.trim() }, updatedAt: nowIso() });
      await audit(ctx.shopId, ctx.user, "parties", party.id, "update", `instalment plan ${parts.length} x, ${sum}`);
      onClose();
    } catch (e) {
      setErr(t((e as Error).message));
    }
  };
  return (
    <Modal open onClose={onClose} title={`${t("kishtTitle")} · ${party.name}`}>
      <p className="mb-3 text-sm text-slate-600">{t("planLead")}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("planAmount")}><NumInput value={amount} onChange={(v) => { setAmount(v); remake(v); }} /></Field>
        <Field label={t("planCount")}>
          <Select value={n} onChange={(e) => { const v = Number(e.target.value); setN(v); remake(amount, v); }}>
            {[2, 3, 4, 5, 6, 8, 10, 12].map((x) => <option key={x} value={x}>{x}</option>)}
          </Select>
        </Field>
        <Field label={t("planFirst")}><Input type="date" min={td} value={first} onChange={(e) => { setFirst(e.target.value); remake(amount, n, e.target.value); }} /></Field>
        <Field label={t("planGap")}>
          <Select value={gap} onChange={(e) => { const v = Number(e.target.value); setGap(v); remake(amount, n, first, v); }}>
            <option value={15}>{t("planGap15")}</option>
            <option value={30}>{t("planGap30")}</option>
            <option value={60}>{t("planGap60")}</option>
            <option value={90}>{t("planGap90")}</option>
          </Select>
        </Field>
      </div>
      <div id="plan-parts" className="mt-3 flex flex-col gap-2">
        {parts.map((x, i) => (
          <div key={i} className="grid grid-cols-[2rem_1fr_1fr] items-center gap-2">
            <span className="text-sm text-slate-500">{i + 1}.</span>
            <Input type="date" value={x.date} onChange={(e) => setParts(parts.map((y, j) => (j === i ? { ...y, date: e.target.value } : y)))} />
            <NumInput value={x.amount} onChange={(v) => setParts(parts.map((y, j) => (j === i ? { ...y, amount: v } : y)))} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-sm text-slate-600">{t("planSum").replace("{sum}", money(sum)).replace("{bal}", money(balance))}</p>
      <Field label={t("promiseNote")} className="mt-2"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("planNotePh")} /></Field>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex gap-2">
        <Button onClick={save}>{t("save")}</Button>
        <Button variant="ghost" onClick={onClose}>{t("cancel")}</Button>
      </div>
    </Modal>
  );
}
