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
import { answerOrder, answerRequest, farmerLink, openRequests, orderBilled, orderLines, ORDER_DAYS, paymentForRequest, requestScreenshot, requestTag, saleForOrder, type FarmerRequest } from "@/lib/kisan";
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
        const sale = r.kind === "order" ? await saleForOrder(r.party_id, r.id) : undefined;
        if (sale) await orderBilled(r.id, sale.id).catch(() => left.push(r));
        else left.push(r);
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
      {list.map((r) => r.kind === "order" ? <OrderRow key={r.id} r={r} reload={reload} /> : <RequestRow key={r.id} r={r} reload={reload} onShot={async () => setShot(await requestScreenshot(r.id))} />)}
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
        <span className="ml-1 text-xs text-slate-400">· {fmtDate(r.created_at.slice(0, 10))}</span>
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

/** One order from the Kisan app: pack it, say what is short, or make the bill when he comes. */
function OrderRow({ r, reload }: { r: FarmerRequest; reload: () => void }) {
  const { t } = useApp();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [shortOpen, setShortOpen] = useState(false);
  const stock = useSellable(r.items.map((i) => i.id));
  const packed = orderLines(r);
  const isShort = (r.answer_items ?? []).length > 0;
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
  const ready = () => run(() => answerOrder(r.id, "ready"));
  const no = () =>
    run(async () => {
      const reply = prompt(t("ordNoReasonQ"), "");
      if (reply === null) return;
      await answerOrder(r.id, "rejected", reply.trim().slice(0, 300));
    });
  return (
    <div id={`kreq-${r.id}`} className="flex gap-3 rounded-[14px] border border-slate-200 bg-white p-3.5 sm:p-4">
      <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-700" />
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-bold leading-snug">
          {t("ordFrom").replace("{name}", r.party_name).replace("{n}", String(r.items.length))}
          {r.status === "ready" && <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 align-middle text-xs font-semibold text-sky-800">{t(isShort ? "ordPackedPart" : "ordPacked")}</span>}
        </div>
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
                {have !== undefined && r.status === "new" && (
                  <span className={have < i.qty ? "text-xs font-semibold text-red-700" : "text-xs text-slate-500"}>{t("ordInStock").replace("{n}", String(have))}</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-1 text-[13px] text-slate-500">
          {r.note ? `“${r.note}” · ` : ""}
          {fmtDate(r.created_at.slice(0, 10))} · {t("ordCloses").replace("{date}", fmtDate(addDays(r.updated_at.slice(0, 10), ORDER_DAYS)))}
        </div>
        {err && <p className="mt-1 text-sm text-red-600">{err}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {r.status === "new" && (
            <>
              <Button disabled={busy} onClick={ready}>{t("ordReadyBtn")}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setShortOpen(true)}>{t("ordShortBtn")}</Button>
              <Button variant="secondary" disabled={busy} onClick={no}>{t("ordNoBtn")}</Button>
            </>
          )}
          <Button variant={r.status === "ready" ? "primary" : "secondary"} disabled={busy} onClick={() => router.push(`/billing/?order=${r.id}`)}>{t("ordBillBtn")}</Button>
          {r.status === "ready" && <Button variant="secondary" disabled={busy} onClick={no}>{t("ordCloseBtn")}</Button>}
        </div>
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
