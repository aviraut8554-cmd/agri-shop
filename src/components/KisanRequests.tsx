"use client";

// What farmers sent from the Kisan app (UPI payment proofs and bookings), with one tap to answer.
// Used on the Today screen (phone and PC) and in the Kisan app centre (PC).
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "./AppProvider";
import { Button, Modal, NumInput } from "./ui";
import { addDays, fmtDate, money } from "@/lib/calc";
import { db, today } from "@/lib/db";
import { answerOrder, answerOrderPayment, answerRequest, dueAtShop, farmerLink, indiaDate, isToken, orderTotal, openRequests, orderBilled, orderLines, ORDER_DAYS, paymentForRequest, refundSent, requestScreenshot, requestTag, saleForOrder, type FarmerRequest } from "@/lib/kisan";
import { whatsappLink } from "@/lib/ops2";
import type { Party } from "@/lib/types";
import { batchesWithStock, ledger, savePayment } from "@/lib/ops";

/** Open requests for this shop, refreshed every minute while online. */
export function useKisanRequests() {
  const { ctx, online, has } = useApp();
  const on = has("kisanApp");
  const [list, setList] = useState<FarmerRequest[] | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => {
    if (!on || !online) return;
    try {
      const open = await openRequests(ctx.shopId);
      // An order billed while the internet was off: close it now, from the bill.
      const left: FarmerRequest[] = [];
      for (const r of open) {
        const sale = r.kind === "order" && ["received", "ready", "new"].includes(r.status) ? await saleForOrder(r.party_id, r.id) : undefined;
        if (!sale) {
          left.push(r);
          continue;
        }
        const closed = await orderBilled(r.id, sale.id).then(() => true, () => false);
        // Billed, but money for a short item must still go back to the farmer.
        if (!closed) left.push(r);
        else if (Number(r.refund_due ?? 0) > 0) left.push({ ...r, status: "done" });
      }
      setList(left);
      setErr(false);
    } catch {
      setErr(true);
    }
  }, [ctx.shopId, on, online]);
  useEffect(() => {
    if (!on || !online) return;
    const first = window.setTimeout(load, 0);
    const id = window.setInterval(load, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [load, on, online]);
  return { on, online, list, err, reload: load };
}

export function KisanRequests({ list, reload }: { list: FarmerRequest[]; reload: () => void }) {
  const { t } = useApp();
  const [shot, setShot] = useState("");
  if (list.length === 0) return <p className="text-sm text-slate-500">{t("kcNothingWaiting")}</p>;
  return (
    <div className="flex flex-col gap-2">
      {list.map((r) => {
        const onShot = async () => setShot(await requestScreenshot(r.id));
        return r.kind === "order" ? <OrderRow key={r.id} r={r} reload={reload} onShot={onShot} /> : <RequestRow key={r.id} r={r} reload={reload} onShot={onShot} />;
      })}
      {shot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setShot("")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shot} alt="" className="max-h-full max-w-full rounded-lg bg-white" />
        </div>
      )}
    </div>
  );
}

function RequestRow({ r, reload, onShot }: { r: FarmerRequest; reload: () => void; onShot: () => void }) {
  const { t, ctx } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const fill = (k: string, p: Record<string, string | number>) => Object.entries(p).reduce((s, [a, b]) => s.split(`{${a}}`).join(String(b)), t(k));

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr("");
    try {
      await f();
      reload();
    } catch (e) {
      setErr(t((e as Error).message) || (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Put the money on the farmer's khata once, then mark the request; safe to repeat. */
  const addPayment = async (amount: number, note: string) => {
    const existing = await paymentForRequest(r.id);
    if (existing) return existing.id;
    const party = await db.parties.get(r.party_id);
    if (!party || party.deleted) throw new Error("errFarmerMissing");
    const p = await savePayment(ctx, party, {
      date: today(),
      amount,
      mode: "upi",
      reference: r.ref,
      chequeDate: "",
      note: `${note} · ${requestTag(r.id)}`,
      docIds: [],
    });
    return p.id;
  };

  const received = () =>
    run(async () => {
      // The shop takes no advance on the khata: never add more than the farmer owes.
      const party = await db.parties.get(r.party_id);
      const due = party ? Math.max((await ledger(party)).balance, 0) : 0;
      let amount = r.amount;
      if (party && r.amount > due + 0.004) {
        if (due <= 0.004) {
          alert(fill("kcNothingDue", { amt: money(r.amount), name: r.party_name, ref: r.ref }));
          return;
        }
        if (!confirm(fill("kcReceivedMoreQ", { amt: money(r.amount), name: r.party_name, ref: r.ref, due: money(due), extra: money(r.amount - due) }))) return;
        amount = due;
      } else if (!confirm(fill("kcReceivedQ", { amt: money(r.amount), name: r.party_name, ref: r.ref }))) return;
      // The same UPI ref already in the books means the same money came in before.
      const ref = (r.ref ?? "").replace(/\s/g, "");
      const same = ref ? await db.payments.filter((p) => !p.deleted && (p.reference ?? "").replace(/\s/g, "") === ref && !(p.note ?? "").includes(requestTag(r.id))).first() : undefined;
      if (same && !confirm(fill("kcDupRefQ", { ref, amt: money(same.amount), date: fmtDate(same.date) }))) return;
      const id = await addPayment(amount, t("kisanApp"));
      await answerRequest(r.id, "received", "", id);
    });
  const notReceived = () =>
    run(async () => {
      if (!confirm(fill("kcNotReceivedQ", { amt: money(r.amount), name: r.party_name, ref: r.ref }))) return;
      await answerRequest(r.id, "not_received");
    });
  const accept = (withAdvance: boolean) =>
    run(async () => {
      let pid = "";
      if (withAdvance) {
        if (!confirm(fill("kcAdvQ", { amt: money(r.advance), name: r.party_name, ref: r.ref }))) return;
        pid = await addPayment(r.advance, `${t("kcBooking")} ${r.item} × ${r.qty}`);
      }
      const reply = prompt(t("kcReplyQ"), "") ?? "";
      await answerRequest(r.id, "accepted", reply.trim().slice(0, 300), pid);
    });
  const sayNo = () =>
    run(async () => {
      const reply = prompt(t("kcNoReasonQ"), "");
      if (reply === null) return;
      await answerRequest(r.id, "rejected", reply.trim().slice(0, 300));
    });
  const step = (s: "ready" | "done") => run(async () => answerRequest(r.id, s));

  const isPay = r.kind === "payment";
  return (
    <div id={`kreq-${r.id}`} className="flex gap-3 rounded-[14px] border border-slate-200 bg-white p-3.5 sm:p-4">
      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-sky-800" />
      <div className="min-w-0 flex-1">
      <div className="text-[15px] font-bold leading-snug">
        {isPay
          ? fill("kcSentByUpi", { name: r.party_name, amt: money(r.amount).replace(/\.00$/, "") })
          : fill("kcBooked", { name: r.party_name, item: r.item, qty: r.qty })}
        {r.status !== "new" && <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 align-middle text-xs font-semibold text-sky-800">{t(r.status === "accepted" ? "kcAccept" : "kcReady")}</span>}
      </div>
      <div className="text-[13px] text-slate-500">
        {isPay
          ? [`Ref ${r.ref}`, r.screenshot ? t("kcShot") : "", t("kcCheckUpi"), r.note ? `“${r.note}”` : ""].filter(Boolean).join(" · ")
          : [r.advance > 0 ? fill("kcAdvSentShort", { amt: money(r.advance).replace(/\.00$/, "") }) : t("kcNoAdv"), r.note ? `“${r.note}”` : ""].filter(Boolean).join(" · ")}
        <span className="ml-1 text-xs text-slate-400">· {fmtDate(indiaDate(r.created_at))}</span>
      </div>
      {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {isPay && r.status === "new" && (
          <>
            <Button disabled={busy} onClick={received}>{t("kcReceived")}</Button>
            <Button variant="secondary" disabled={busy} onClick={notReceived}>{t("kcNotReceived")}</Button>
          </>
        )}
        {!isPay && r.status === "new" && (
          <>
            {r.advance > 0 && <Button disabled={busy} onClick={() => accept(true)}>{t("kcAcceptAdv")}</Button>}
            <Button variant={r.advance > 0 ? "secondary" : "primary"} disabled={busy} onClick={() => accept(false)}>{t("kcAccept")}</Button>
            <Button variant="secondary" disabled={busy} onClick={sayNo}>{t("kcSayNo")}</Button>
          </>
        )}
        {!isPay && r.status === "accepted" && <Button disabled={busy} onClick={() => step("ready")}>{t("kcReady")}</Button>}
        {!isPay && r.status === "ready" && <Button disabled={busy} onClick={() => step("done")}>{t("kcPickedUp")}</Button>}
        {r.screenshot && <Button variant="secondary" disabled={busy} onClick={onShot}>{t("kcViewShot")}</Button>}
      </div>
      </div>
    </div>
  );
}

/** Stock that can be sold today (expired batches left out) for the products of an order. */
function useSellable(ids: string[]) {
  const key = ids.join(",");
  return useLiveQuery(async () => {
    const td = today();
    const out = new Map<string, number>();
    for (const id of key ? key.split(",") : []) {
      const list = await batchesWithStock(id);
      out.set(id, list.filter((b) => b.qty > 0 && (!b.expiry || b.expiry >= td)).reduce((s, b) => s + b.qty, 0));
    }
    return out;
  }, [key]);
}

const rs = (n: number) => money(n).replace(/\.00$/, "");

/**
 * One order from the Kisan app. Paid in the app: check the money, pack, make the bill when he comes, and give
 * back what could not be given. From a shop without a UPI ID: pack it, and he pays at the counter.
 */
function OrderRow({ r, reload, onShot }: { r: FarmerRequest; reload: () => void; onShot: () => void }) {
  const { t } = useApp();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [shortOpen, setShortOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const stock = useSellable(r.items.map((i) => i.id));
  const party = useLiveQuery(() => db.parties.get(r.party_id), [r.party_id]);
  const packed = orderLines(r);
  const isShort = (r.answer_items ?? []).length > 0;
  const paid = Number(r.amount) > 0;
  const checking = paid && r.status === "new"; // the farmer says he paid; nobody has looked yet
  const toPack = r.status === "received" || (!paid && r.status === "new");
  const due = Number(r.refund_due ?? 0);
  const part = isToken(r); // only a token came by UPI
  const collect = part ? dueAtShop(r.items, r.answer_items ?? [], r.amount) : 0;
  const fill = (k: string, p: Record<string, string | number>) => Object.entries(p).reduce((s, [a, b]) => s.split(`{${a}}`).join(String(b)), t(k));
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr("");
    try {
      await f();
      reload();
    } catch (e) {
      setErr(t((e as Error).message) || (e as Error).message);
      if ((e as Error).message === "ordClosed") setTimeout(reload, 2500);
    } finally {
      setBusy(false);
    }
  };
  const moneyIn = () =>
    run(async () => {
      if (!confirm(fill("opInQ", { amt: rs(r.amount) }))) return;
      const ref = r.ref.replace(/\s/g, "");
      const same = ref ? await db.payments.filter((p) => !p.deleted && (p.reference ?? "").replace(/\s/g, "").toUpperCase() === ref).first() : undefined;
      if (same && !confirm(fill("opDupQ", { ref, amt: rs(same.amount), date: fmtDate(same.date) }))) return;
      await answerOrderPayment(r.id, true);
    });
  const noMoney = () =>
    run(async () => {
      const reply = prompt(fill("opNoQ", { amt: rs(r.amount) }), "");
      if (reply === null) return;
      await answerOrderPayment(r.id, false, reply.trim().slice(0, 300));
    });
  const ready = () => run(() => answerOrder(r.id, "ready"));
  const no = () =>
    run(async () => {
      const reply = prompt(paid ? fill("opRejectQ", { name: r.party_name, amt: rs(r.amount) }) : t("ordNoReasonQ"), "");
      if (reply === null) return;
      await answerOrder(r.id, "rejected", reply.trim().slice(0, 300));
    });
  const returned = () =>
    run(async () => {
      const ref = prompt(fill("opBackQ", { amt: rs(due) }), "");
      if (ref === null) return;
      await refundSent(r, ref);
    });
  const open = ["new", "received", "ready"].includes(r.status);
  const packedOn = indiaDate(r.updated_at);
  const badge = checking ? "opCheck" : r.status === "received" ? "opPack" : r.status === "ready" ? (isShort ? "ordPackedPart" : "ordPacked") : r.status === "rejected" ? "opRejected" : "";
  return (
    <div id={`kreq-${r.id}`} className="flex gap-3 rounded-[14px] border border-slate-200 bg-white p-3.5 sm:p-4">
      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-700" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <div className="text-[15px] font-bold leading-snug">
            {t("ordFrom").replace("{name}", r.party_name).replace("{n}", String(r.items.length))}
            {r.status === "ready" && r.code && <span className="font-normal text-slate-600"> · {fill("opCode", { code: r.code })}</span>}
          </div>
          {badge && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${checking ? "bg-amber-100 text-amber-900" : r.status === "received" ? "bg-emerald-100 text-emerald-900" : r.status === "rejected" ? "bg-red-100 text-red-900" : "bg-sky-100 text-sky-800"}`}>{t(badge)}</span>}
        </div>
        {party?.village && <div className="text-[13px] text-slate-500">{party.village}</div>}

        {checking && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-slate-50 px-3.5 py-3">
            <div>
              <div className="text-[24px] font-bold leading-tight">{rs(r.amount)}</div>
              <div className="text-sm text-slate-600">{r.ref ? fill("opRef", { ref: r.ref }) : t("opNoRef")}</div>
              {part && <div className="text-sm font-semibold text-amber-900">{fill("opToken", { total: rs(orderTotal(r)), due: rs(collect) })}</div>}
            </div>
            {r.ref && (
              <Button variant="secondary" onClick={() => navigator.clipboard?.writeText(r.ref).then(() => setCopied(true), () => undefined)}>
                {copied ? "✓ " : ""}{t("opCopy")}
              </Button>
            )}
          </div>
        )}
        {paid && !checking && r.paid_at && r.status !== "rejected" && (
          <div className="text-[13px] font-semibold text-emerald-800">✓ {part && ["received", "ready"].includes(r.status) ? fill("opTokenPaid", { amt: rs(r.amount), due: rs(collect) }) : fill("opPaid", { amt: rs(r.amount) })}{r.ref ? ` · ${r.ref}` : ""}</div>
        )}

        <ul className="mt-1.5 flex flex-col gap-1 text-sm">
          {r.items.map((i) => {
            const have = stock?.get(i.id);
            const qty = packed.find((p) => p.id === i.id)?.qty ?? 0;
            return (
              <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0">
                  {i.name} <b>× {qty}</b> {i.unit}
                  {qty !== i.qty && <span className="text-slate-500"> ({t("ordAsked").replace("{n}", String(i.qty))})</span>}
                </span>
                {have !== undefined && (checking || toPack) && (
                  <span className={have < i.qty ? "text-xs font-semibold text-red-700" : "text-xs text-slate-500"}>{t("ordInStock").replace("{n}", String(have))}</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-1 text-[13px] text-slate-500">
          {r.note ? `“${r.note}” · ` : ""}
          {fmtDate(indiaDate(r.created_at))}
          {!paid && open && ` · ${t("ordCloses").replace("{date}", fmtDate(addDays(packedOn, ORDER_DAYS)))}`}
          {paid && r.status === "ready" && addDays(packedOn, ORDER_DAYS) < today() && <b className="text-amber-800"> · {fill("opWaiting", { date: fmtDate(packedOn) })}</b>}
        </div>

        {due > 0 && (
          <div id={`kback-${r.id}`} className="mt-2 rounded-[12px] border border-amber-300 bg-amber-50 px-3.5 py-3">
            <div className="text-[15px] font-bold text-amber-950">{fill("opBack", { amt: rs(due), name: r.party_name })}</div>
            <p className="mt-0.5 text-[13px] leading-relaxed text-amber-950">{fill(r.status === "rejected" ? "opBackWhyNo" : "opBackWhyShort", { phone: party?.phone ?? "" })}</p>
            <Button className="mt-2" variant={r.status === "ready" ? "secondary" : "primary"} disabled={busy} onClick={returned}>{t("opBackDone")}</Button>
          </div>
        )}
        {checking && <p className="mt-2 text-[13px] leading-relaxed text-slate-600">{fill(r.ref ? "opFind" : "opFindShot", { amt: rs(r.amount), name: r.party_name })}</p>}
        {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {checking && (
            <>
              <Button disabled={busy} onClick={moneyIn}>{t("opIn")}</Button>
              <Button variant="secondary" disabled={busy} onClick={noMoney}>{t("opNo")}</Button>
              {r.screenshot && <Button variant="secondary" disabled={busy} onClick={onShot}>{t("kcViewShot")}</Button>}
            </>
          )}
          {toPack && (
            <>
              <Button disabled={busy} onClick={ready}>{t("ordReadyBtn")}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setShortOpen(true)}>{t("ordShortBtn")}</Button>
              <Button variant="secondary" disabled={busy} onClick={no}>{t("ordNoBtn")}</Button>
            </>
          )}
          {open && !checking && (
            <Button variant={r.status === "ready" ? "primary" : "secondary"} disabled={busy} onClick={() => router.push(`/billing/?order=${r.id}`)}>{t(paid && r.status === "ready" ? "opHere" : "ordBillBtn")}</Button>
          )}
          {r.status === "ready" && <Button variant="secondary" disabled={busy} onClick={no}>{t("ordCloseBtn")}</Button>}
        </div>
        {paid && r.status === "ready" && <p className="mt-1.5 text-[13px] text-slate-500">{t("opHereHint")}</p>}
        {part && r.status === "ready" && <p className="mt-1 text-[13px] text-slate-500">{fill("opTokenNoShow", { btn: t("ordCloseBtn") })}</p>}
      </div>
      {shortOpen && <ShortModal r={r} stock={stock ?? new Map()} onClose={() => setShortOpen(false)} onSave={(given) => run(async () => { await answerOrder(r.id, "ready", "", given); setShortOpen(false); })} err={err} busy={busy} />}
    </div>
  );
}

/** How much of each item the shop can give; the farmer sees it before he comes. */
function ShortModal({ r, stock, onClose, onSave, err, busy }: { r: FarmerRequest; stock: Map<string, number>; onClose: () => void; onSave: (given: { id: string; qty: number }[]) => void; err: string; busy: boolean }) {
  const { t } = useApp();
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(r.items.map((i) => [i.id, Math.max(0, Math.min(i.qty, Math.floor(stock.get(i.id) ?? i.qty)))])));
  const given = r.items.filter((i) => qty[i.id] !== i.qty).map((i) => ({ id: i.id, qty: qty[i.id] }));
  const nothing = r.items.every((i) => !(qty[i.id] > 0));
  // Paid in the app: what is short must go back to him (whole rupees, as the server counts it).
  const back = Number(r.amount) > 0 ? Number(r.amount) - Math.round(r.items.reduce((s, i) => s + (i.rate ?? 0) * qty[i.id], 0) + 1e-9) : 0;
  return (
    <Modal open onClose={onClose} title={`${t("ordShortBtn")} · ${r.party_name}`}>
      <p className="mb-3 text-sm text-slate-600">{t("ordShortLead")}</p>
      <div id="ord-short" className="flex flex-col gap-2">
        {r.items.map((i) => (
          <div key={i.id} className="grid grid-cols-[1fr_6rem] items-center gap-3 text-sm">
            <span>{i.name}<span className="block text-xs text-slate-500">{t("ordAsked").replace("{n}", `${i.qty} ${i.unit}`.trim())}</span></span>
            <NumInput value={qty[i.id]} onChange={(n) => setQty({ ...qty, [i.id]: Math.max(0, Math.min(i.qty, Math.floor(n))) })} />
          </div>
        ))}
      </div>
      {!nothing && back < 0 && isToken(r) && <p className="mt-2 text-sm font-semibold text-slate-700">{t("opCollect").replace("{amt}", rs(-back))}</p>}
      {!nothing && back > 0 && <p id="ord-back" className="mt-2 text-sm font-semibold text-amber-900">{t("opShortBack").replace("{amt}", rs(back))}</p>}
      {nothing && <p className="mt-2 text-sm text-amber-800">{t("ordNothing")}</p>}
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-4 flex gap-2">
        <Button disabled={busy || nothing} onClick={() => onSave(given)}>{t("ordTellFarmer")}</Button>
        <Button variant="ghost" onClick={onClose}>{t("cancel")}</Button>
      </div>
    </Modal>
  );
}

/** Today screen: farmer requests at the top of the to-do list (only when there are some). */
export function KisanToday() {
  const { t } = useApp();
  const req = useKisanRequests();
  if (!req.on || !req.list || req.list.length === 0) return null;
  return (
    <div id="kisan-today" className="mt-5">
      <h2 className="mb-2 text-base font-bold">{t("kcFromApp").replace("{n}", String(req.list.length))}</h2>
      <KisanRequests list={req.list} reload={req.reload} />
    </div>
  );
}

/** Send a farmer his own Kisan app link on WhatsApp (makes the link the first time). */
export function SendAppLink({ party, className }: { party: Party; className?: string }) {
  const { t, has, shop } = useApp();
  if (!has("kisanApp") || party.type !== "farmer" || !party.phone) return null;
  const send = async () => {
    const w = window.open("", "_blank");
    const link = await farmerLink(party);
    const text = t("kcLinkMsg").replace("{name}", party.name).replace("{shop}", shop.kisanApp?.name || shop.name).replace("{link}", link);
    const url = whatsappLink(party.phone, text);
    if (w) w.location.href = url;
    else window.location.assign(url);
  };
  return (
    <Button variant="secondary" className={className} onClick={send}>
      {t("kcSendLink")}
    </Button>
  );
}
