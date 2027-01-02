// Kisan app phone notifications (web push).
// - mode "event": the shop app asks to tell one farmer (payment received, booking ready)
//   or all farmers who agreed to offers (a new post with "Send a notification" ticked).
//   Needs the shop member's login; checked here.
// - mode "cron": runs hourly; each shop's daily batch goes out at the hour it chose
//   (kisanApp.notifyHour, IST, default 19). It sends, per the shop's toggles:
//   bill-date reminders (3 days before and on the day, then a weekly "still due" note),
//   instalment-due reminders, the promise-day reminder, and an optional harvest nudge.
// Every notification is written to push_log first, so it never goes twice.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import webpush from "npm:web-push@3.6.7";
import { openDocsFrom } from "./khata.ts";

type Lang = "en" | "hi" | "mr";
type Msg = { title: string; body: string };

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const APP = "https://agri-shop-psi.vercel.app";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
function niceDate(d: string, lang: Lang): string {
  const [y, m, day] = d.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day));
  return dt.toLocaleDateString(lang === "en" ? "en-IN" : lang === "hi" ? "hi-IN" : "mr-IN", { day: "numeric", month: "short", timeZone: "UTC" });
}
const shortNo = (no: string) => (no.match(/(\d+)$/)?.[1] ?? no);

const TEXT: Record<Lang, Record<string, (p: Record<string, string>) => Msg>> = {
  en: {
    payIn: (p) => ({ title: "Payment received", body: `The shop got your ${p.amt} and is packing your order.` }),
    payNo: (p) => ({ title: "The shop did not find your payment", body: p.why || `${p.amt}: open the app, check the UPI number and send it again.` }),
    paidReady: (p) => ({ title: `Packed. Pick-up code ${p.code}`, body: `${p.item}. Show the code at the shop.` }),
    paidShort: (p) => ({ title: `Packed, some items short. Code ${p.code}`, body: `The shop will return ${p.back} to you. Open the app to see what is packed.` }),
    dueReady: (p) => ({ title: `Packed. Pick-up code ${p.code}`, body: `${p.item}. Show the code and pay ${p.due} at the shop.` }),
    dueShort: (p) => ({ title: `Packed, some items short. Code ${p.code}`, body: `Pay ${p.due} at the shop. Open the app to see what is packed.` }),
    paidNo: (p) => ({ title: "The shop cannot give this order", body: `The shop will return your ${p.back}.${p.why ? ` ${p.why}` : ""}` }),
    refunded: (p) => ({ title: "Money returned", body: `The shop returned ${p.back} to you.${p.ref ? ` UPI ref ${p.ref}.` : ""}` }),
    dueSoon: (p) => ({ title: "Bill date coming up", body: `Bill ${p.no}: ${p.amt} is due on ${p.date}. Pay by UPI or at the shop.` }),
    dueToday: (p) => ({ title: "Bill date is today", body: `Bill ${p.no}: ${p.amt} is due today. Pay by UPI or at the shop.` }),
    late: (p) => ({ title: "Udhaar still due", body: `${p.amt} is past its bill date (${p.days} days). Pay by UPI or at the shop.` }),
    received: (p) => ({ title: "Payment received", body: `The shop got your ${p.amt} by UPI. Thank you!` }),
    accepted: (p) => ({ title: "Booking accepted", body: `The shop accepted your booking: ${p.item}.` }),
    ready: (p) => ({ title: "Your booking is ready", body: `${p.item} is ready. Pick it up from the shop.` }),
    orderReady: (p) => ({ title: "Your order is ready", body: `${p.item}. Pick it up from the shop within 3 days.` }),
    orderShort: () => ({ title: "Your order is ready, some items short", body: "Open the app to see what the shop has for you." }),
    orderNo: (p) => ({ title: "The shop cannot give this order", body: p.why || p.item }),
    orderExpired: (p) => ({ title: "Order closed", body: `${p.item}: 3 days have passed. Order again if you still need it.` }),
    bill: (p) => ({ title: "New bill", body: `Bill ${p.no}: ${p.amt} on udhaar, due ${p.date}. Total due now ${p.bal}.` }),
    receipt: (p) => ({ title: "Payment received", body: `The shop received ${p.amt}. Thank you! Balance now ${p.bal}.` }),
    plan: (p) => ({ title: "Instalment due", body: `Your instalment of ${p.amt} is due. Pay by UPI or at the shop.` }),
    promise: (p) => ({ title: "Payment reminder", body: `You said you would pay ${p.amt} today. Pay by UPI or at the shop.` }),
    harvest: (p) => ({ title: "A gentle reminder", body: `After the harvest, please clear your ${p.amt} at ${p.shop}. Thank you.` }),
  },
  hi: {
    payIn: (p) => ({ title: "पैसे मिल गए", body: `दुकान को आपके ${p.amt} मिल गए। ऑर्डर पैक हो रहा है।` }),
    payNo: (p) => ({ title: "दुकान को आपका भुगतान नहीं मिला", body: p.why || `${p.amt}: ऐप खोलें, UPI नंबर देखकर फिर भेजें।` }),
    paidReady: (p) => ({ title: `ऑर्डर पैक है। कोड ${p.code}`, body: `${p.item}। दुकान पर कोड दिखाएं।` }),
    paidShort: (p) => ({ title: `पैक है, कुछ सामान कम। कोड ${p.code}`, body: `दुकान आपको ${p.back} लौटाएगी। क्या पैक है, ऐप में देखें।` }),
    dueReady: (p) => ({ title: `ऑर्डर पैक है। कोड ${p.code}`, body: `${p.item}। दुकान पर कोड दिखाएं और ${p.due} दें।` }),
    dueShort: (p) => ({ title: `पैक है, कुछ सामान कम। कोड ${p.code}`, body: `दुकान पर ${p.due} देने हैं। क्या पैक है, ऐप में देखें।` }),
    paidNo: (p) => ({ title: "दुकान यह ऑर्डर नहीं दे सकती", body: `दुकान आपके ${p.back} लौटाएगी।${p.why ? ` ${p.why}` : ""}` }),
    refunded: (p) => ({ title: "पैसे लौटा दिए", body: `दुकान ने आपको ${p.back} लौटा दिए।${p.ref ? ` UPI रेफ ${p.ref}।` : ""}` }),
    dueSoon: (p) => ({ title: "बिल की तारीख आ रही है", body: `बिल ${p.no}: ${p.amt} की तारीख ${p.date} है। UPI से या दुकान पर भरें।` }),
    dueToday: (p) => ({ title: "आज बिल की तारीख है", body: `बिल ${p.no}: ${p.amt} की तारीख आज है। UPI से या दुकान पर भरें।` }),
    late: (p) => ({ title: "उधार अभी बाकी है", body: `${p.amt} की बिल तारीख निकल गई (${p.days} दिन)। UPI से या दुकान पर भरें।` }),
    received: (p) => ({ title: "भुगतान मिल गया", body: `दुकान को आपके ${p.amt} UPI से मिल गए। धन्यवाद!` }),
    accepted: (p) => ({ title: "बुकिंग मंज़ूर", body: `दुकान ने आपकी बुकिंग मंज़ूर की: ${p.item}।` }),
    ready: (p) => ({ title: "आपकी बुकिंग तैयार है", body: `${p.item} तैयार है। दुकान से ले जाएँ।` }),
    orderReady: (p) => ({ title: "आपका ऑर्डर तैयार है", body: `${p.item}। 3 दिन में दुकान से ले जाएँ।` }),
    orderShort: () => ({ title: "ऑर्डर तैयार है, कुछ सामान कम है", body: "दुकान के पास क्या है, ऐप में देखें।" }),
    orderNo: (p) => ({ title: "दुकान यह ऑर्डर नहीं दे सकती", body: p.why || p.item }),
    orderExpired: (p) => ({ title: "ऑर्डर बंद हो गया", body: `${p.item}: 3 दिन पूरे हो गए। अब भी चाहिए तो फिर ऑर्डर करें।` }),
    bill: (p) => ({ title: "नया बिल", body: `बिल ${p.no}: ${p.amt} उधार पर, तारीख ${p.date}। अभी कुल बाकी ${p.bal}।` }),
    receipt: (p) => ({ title: "भुगतान मिल गया", body: `दुकान को ${p.amt} मिल गए। धन्यवाद! अब बाकी ${p.bal}।` }),
    plan: (p) => ({ title: "किश्त बाकी है", body: `आपकी ${p.amt} की किश्त बाकी है। UPI से या दुकान पर भरें।` }),
    promise: (p) => ({ title: "भुगतान याद", body: `आपने आज ${p.amt} देने का कहा था। UPI से या दुकान पर भरें।` }),
    harvest: (p) => ({ title: "एक याद", body: `फसल के बाद ${p.shop} पर अपना ${p.amt} चुका दें। धन्यवाद।` }),
  },
  mr: {
    payIn: (p) => ({ title: "पैसे मिळाले", body: `दुकानाला तुमचे ${p.amt} मिळाले. ऑर्डर पॅक होत आहे.` }),
    payNo: (p) => ({ title: "दुकानाला तुमचे पेमेंट सापडले नाही", body: p.why || `${p.amt}: ॲप उघडा, UPI नंबर पाहून पुन्हा पाठवा.` }),
    paidReady: (p) => ({ title: `ऑर्डर पॅक आहे. कोड ${p.code}`, body: `${p.item}. दुकानात कोड दाखवा.` }),
    paidShort: (p) => ({ title: `पॅक आहे, काही माल कमी. कोड ${p.code}`, body: `दुकान तुम्हाला ${p.back} परत करेल. काय पॅक आहे ते ॲपमध्ये पहा.` }),
    dueReady: (p) => ({ title: `ऑर्डर पॅक आहे. कोड ${p.code}`, body: `${p.item}. दुकानात कोड दाखवा आणि ${p.due} द्या.` }),
    dueShort: (p) => ({ title: `पॅक आहे, काही माल कमी. कोड ${p.code}`, body: `दुकानात ${p.due} द्यायचे आहेत. काय पॅक आहे ते ॲपमध्ये पहा.` }),
    paidNo: (p) => ({ title: "दुकान ही ऑर्डर देऊ शकत नाही", body: `दुकान तुमचे ${p.back} परत करेल.${p.why ? ` ${p.why}` : ""}` }),
    refunded: (p) => ({ title: "पैसे परत केले", body: `दुकानाने तुम्हाला ${p.back} परत केले.${p.ref ? ` UPI रेफ ${p.ref}.` : ""}` }),
    dueSoon: (p) => ({ title: "बिलाची तारीख जवळ आली", body: `बिल ${p.no}: ${p.amt} ची तारीख ${p.date} आहे. UPI ने किंवा दुकानात भरा.` }),
    dueToday: (p) => ({ title: "आज बिलाची तारीख आहे", body: `बिल ${p.no}: ${p.amt} ची तारीख आज आहे. UPI ने किंवा दुकानात भरा.` }),
    late: (p) => ({ title: "उधारी अजून बाकी आहे", body: `${p.amt} ची बिल तारीख उलटून गेली (${p.days} दिवस). UPI ने किंवा दुकानात भरा.` }),
    received: (p) => ({ title: "पैसे मिळाले", body: `दुकानाला तुमचे ${p.amt} UPI ने मिळाले. धन्यवाद!` }),
    accepted: (p) => ({ title: "बुकिंग मंजूर", body: `दुकानाने तुमची बुकिंग मंजूर केली: ${p.item}.` }),
    ready: (p) => ({ title: "तुमची बुकिंग तयार आहे", body: `${p.item} तयार आहे. दुकानातून घेऊन जा.` }),
    orderReady: (p) => ({ title: "तुमची ऑर्डर तयार आहे", body: `${p.item}. 3 दिवसांत दुकानातून घेऊन जा.` }),
    orderShort: () => ({ title: "ऑर्डर तयार आहे, काही माल कमी आहे", body: "दुकानाकडे काय आहे ते ॲपमध्ये पहा." }),
    orderNo: (p) => ({ title: "दुकान ही ऑर्डर देऊ शकत नाही", body: p.why || p.item }),
    orderExpired: (p) => ({ title: "ऑर्डर बंद झाली", body: `${p.item}: 3 दिवस पूर्ण झाले. अजून हवे असेल तर पुन्हा ऑर्डर करा.` }),
    bill: (p) => ({ title: "नवे बिल", body: `बिल ${p.no}: ${p.amt} उधारीवर, तारीख ${p.date}. आता एकूण बाकी ${p.bal}.` }),
    receipt: (p) => ({ title: "पैसे मिळाले", body: `दुकानाला ${p.amt} मिळाले. धन्यवाद! आता बाकी ${p.bal}.` }),
    plan: (p) => ({ title: "हप्ता बाकी आहे", body: `तुमचा ${p.amt} चा हप्ता बाकी आहे. UPI ने किंवा दुकानात भरा.` }),
    promise: (p) => ({ title: "पैसे भरण्याची आठवण", body: `तुम्ही आज ${p.amt} देण्याचे म्हणाला होता. UPI ने किंवा दुकानात भरा.` }),
    harvest: (p) => ({ title: "एक आठवण", body: `पीक काढणीनंतर ${p.shop} येथे तुमचे ${p.amt} भरा. धन्यवाद.` }),
  },
};

interface Sub { endpoint: string; p256dh: string; auth: string; lang: Lang; party_id: string }

let keysReady = false;
async function setupKeys(db: SupabaseClient) {
  if (keysReady) return;
  const [{ data: pub }, { data: priv }] = await Promise.all([
    db.rpc("kisan_secret", { p_name: "kisan_vapid_public" }),
    db.rpc("kisan_secret", { p_name: "kisan_vapid_private" }),
  ]);
  if (!pub || !priv) throw new Error("push keys missing");
  webpush.setVapidDetails(APP, pub as string, priv as string);
  keysReady = true;
}

/** Marks the notification as sent; false when it was already sent before. */
async function claim(db: SupabaseClient, shopId: string, key: string): Promise<boolean> {
  const { data, error } = await db.from("push_log").upsert({ shop_id: shopId, key }, { onConflict: "shop_id,key", ignoreDuplicates: true }).select("key");
  if (error) throw error;
  return (data ?? []).length > 0;
}

const lastResults: { ep: string; status: number | string; body?: string }[] = [];

async function sendTo(db: SupabaseClient, shopId: string, subs: Sub[], make: (lang: Lang) => Msg, tag: string): Promise<number> {
  let sent = 0;
  lastResults.length = 0;
  for (const s of subs) {
    const m = make(s.lang);
    const payload = JSON.stringify({ title: m.title, body: m.body, tag, url: "/k/", icon: `/k/i/${shopId}/192.png` });
    try {
      const r = await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 2 * 86400, urgency: "high" });
      lastResults.push({ ep: s.endpoint.slice(0, 50), status: r.statusCode });
      console.log("push sent", r.statusCode, s.endpoint.slice(0, 50));
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      lastResults.push({ ep: s.endpoint.slice(0, 50), status: code ?? String(e).slice(0, 120), body: String((e as { body?: string }).body ?? "").slice(0, 200) });
      // The phone turned notifications off or the app was removed: forget this phone.
      if (code === 404 || code === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.error("push failed", code, String(e).slice(0, 200));
    }
  }
  return sent;
}

async function shopApp(db: SupabaseClient, shopId: string): Promise<Record<string, unknown> | null> {
  const { data } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "shops").eq("id", shopId).maybeSingle();
  const app = (data?.data as { kisanApp?: Record<string, unknown> } | undefined)?.kisanApp;
  const { data: on } = await db.rpc("kisan_on", { p_shop: shopId });
  return on ? app ?? {} : null;
}

async function subsFor(db: SupabaseClient, shopId: string, partyIds?: string[]): Promise<Sub[]> {
  let q = db.from("push_subs").select("endpoint,p256dh,auth,lang,party_id").eq("shop_id", shopId);
  if (partyIds) q = q.in("party_id", partyIds);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Sub[];
}

/* ---------------- Events from the shop app ---------------- */

async function onEvent(req: Request, db: SupabaseClient, body: Record<string, string>) {
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const shopId = String(body.shopId ?? "");
  if (!jwt || !shopId) return json({ error: "bad_request" }, 400);
  const user = createClient(URL_, ANON, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: member } = await user.rpc("is_shop_member", { p_shop: shopId });
  if (member !== true) return json({ error: "not_allowed" }, 403);
  const app = await shopApp(db, shopId);
  if (!app) return json({ sent: 0, why: "off" });
  await setupKeys(db);

  if (body.kind === "request") {
    if (app.notifyRequests === false) return json({ sent: 0, why: "setting_off" });
    const { data: r } = await db.from("farmer_requests").select("id,party_id,kind,status,amount,total,items,item,qty,reply,answer_items,ref,code,refund,refunded,refund_ref").eq("shop_id", shopId).eq("id", body.requestId).maybeSingle();
    if (!r) return json({ error: "not_found" }, 404);
    const short = Array.isArray(r.answer_items) && r.answer_items.length > 0;
    const prepaid = r.kind === "order" && Number(r.amount) > 0;
    // Token order: what is still to be paid at the counter for the goods the shop gives.
    const token = prepaid && Number(r.total) > Number(r.amount);
    const given = new Map(((r.answer_items ?? []) as { id: string; qty: number }[]).map((g) => [g.id, Number(g.qty)]));
    const value = token ? Math.round(((r.items ?? []) as { id: string; qty: number; rate?: number }[]).reduce((s, i) => s + Number(i.rate ?? 0) * (given.get(i.id) ?? Number(i.qty)), 0) + 1e-9) : 0;
    const due = token ? Math.max(value - Number(r.amount), 0) : 0;
    const which = body.what === "refund" ? (prepaid && Number(r.refunded) > 0 ? "refunded" : "")
      : r.kind === "payment" && r.status === "received" ? "received" : r.kind === "booking" && (r.status === "ready" || r.status === "accepted") ? r.status
      : prepaid ? ({ received: "payIn", not_received: "payNo", ready: short && Number(r.refund) > 0 ? "paidShort" : due > 0 ? (short ? "dueShort" : "dueReady") : "paidReady", rejected: "paidNo" } as Record<string, string>)[r.status] ?? ""
      : r.kind === "order" && r.status === "ready" ? (short ? "orderShort" : "orderReady")
      : r.kind === "order" && r.status === "rejected" ? "orderNo" : "";
    if (!which) return json({ sent: 0, why: "nothing_to_tell" });
    // "Not found" can come again after he sends another number; a refund can come in two parts.
    const once = which === "payNo" ? `:${r.ref || "shot"}` : which === "refunded" ? `:refund:${Number(r.refunded)}` : "";
    if (!(await claim(db, shopId, `req:${r.id}:${r.status}${once}`))) return json({ sent: 0, why: "already_sent" });
    const subs = await subsFor(db, shopId, [r.party_id]);
    const item = r.kind === "order" ? String(r.item) : `${r.item}${Number(r.qty) > 0 ? ` × ${Number(r.qty)}` : ""}`;
    const back = rupees(which === "refunded" ? Number(r.refunded) : Math.max(Number(r.refund) - Number(r.refunded), 0));
    const sent = await sendTo(db, shopId, subs, (l) => TEXT[l][which]({ amt: rupees(Number(r.amount)), item, why: String(r.reply ?? ""), code: String(r.code ?? ""), back, due: rupees(due), ref: String(r.refund_ref ?? "") }), `req-${r.id}`);
    return json({ sent });
  }

  if (body.kind === "bill") {
    if (app.notifyBill === false) return json({ sent: 0, why: "setting_off" });
    const { data: s } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "sales").eq("id", body.saleId).eq("deleted", false).maybeSingle();
    const sale = s?.data as { id: string; partyId?: string; billNo?: string; credit?: number; dueDate?: string; date?: string } | undefined;
    if (!sale || !sale.partyId || Number(sale.credit) <= 0.5 || !sale.dueDate || sale.dueDate <= (sale.date ?? "")) return json({ sent: 0, why: "not_a_credit_bill" });
    if (!(await claim(db, shopId, `bill:${sale.id}`))) return json({ sent: 0, why: "already_sent" });
    const bal = await partyBalance(db, shopId, sale.partyId);
    const subs = await subsFor(db, shopId, [sale.partyId]);
    const sent = await sendTo(db, shopId, subs, (l) => TEXT[l].bill({ no: shortNo(String(sale.billNo ?? "")), amt: rupees(Number(sale.credit)), date: niceDate(sale.dueDate!, l), bal: rupees(bal) }), `bill-${sale.id}`);
    return json({ sent });
  }

  if (body.kind === "payment") {
    if (app.notifyReceipt === false) return json({ sent: 0, why: "setting_off" });
    const { data: p } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "payments").eq("id", body.paymentId).eq("deleted", false).maybeSingle();
    const pay = p?.data as { id: string; partyId?: string; amount?: number } | undefined;
    if (!pay || !pay.partyId || Number(pay.amount) <= 0.5) return json({ sent: 0, why: "not_a_payment" });
    if (!(await claim(db, shopId, `pay:${pay.id}`))) return json({ sent: 0, why: "already_sent" });
    const bal = await partyBalance(db, shopId, pay.partyId);
    const subs = await subsFor(db, shopId, [pay.partyId]);
    const sent = await sendTo(db, shopId, subs, (l) => TEXT[l].receipt({ amt: rupees(Number(pay.amount)), bal: rupees(Math.max(bal, 0)) }), `pay-${pay.id}`);
    return json({ sent });
  }

  if (body.kind === "post") {
    if (app.notifyOffers === false) return json({ sent: 0, why: "setting_off" });
    const { data: p } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "posts").eq("id", body.postId).eq("deleted", false).maybeSingle();
    const post = p?.data as { id: string; title?: string; body?: string; status?: string; notify?: boolean; kind?: string } | undefined;
    if (!post || post.status !== "live" || !post.notify) return json({ sent: 0, why: "not_live_or_not_ticked" });
    // Only farmers who agreed to offers and news from the shop.
    const { data: parties } = await db.from("records").select("id,data").eq("shop_id", shopId).eq("table_name", "parties").eq("deleted", false).eq("data->>marketingOk", "1");
    const ids = (parties ?? []).map((x) => x.id as string);
    if (!ids.length) return json({ sent: 0, why: "no_one_agreed" });
    if (!(await claim(db, shopId, `post:${post.id}`))) return json({ sent: 0, why: "already_sent" });
    const subs = await subsFor(db, shopId, ids);
    const title = String(post.title ?? "").slice(0, 80);
    const text = String(post.body ?? "").slice(0, 160);
    const sent = await sendTo(db, shopId, subs, () => ({ title, body: text }), `post-${post.id}`);
    return json({ sent });
  }
  return json({ error: "bad_kind" }, 400);
}

/* ---------------- Daily bill-date reminders ---------------- */

function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
}
function addDays(d: string, n: number): string {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

async function rows(db: SupabaseClient, shopId: string, table: string, partyId: string) {
  const { data } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", table).eq("deleted", false).eq("data->>partyId", partyId);
  return (data ?? []).map((x) => x.data);
}

/** A farmer's current balance (what he owes), from his bills, payments, returns and adjustments. */
async function partyBalance(db: SupabaseClient, shopId: string, partyId: string): Promise<number> {
  const { data: pr } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "parties").eq("id", partyId).eq("deleted", false).maybeSingle();
  if (!pr) return 0;
  const today = todayIST();
  const [sales, payments, returns, adjustments] = await Promise.all(["sales", "payments", "returns", "adjustments"].map((t) => rows(db, shopId, t, partyId)));
  const party = { ...pr.data, type: "farmer", openingBalance: Number(pr.data.openingBalance ?? 0), createdAt: pr.data.createdAt ?? today };
  const docs = openDocsFrom(party, { sales, payments, returns, adjustments, purchases: [] });
  return docs.reduce((s, d) => s + d.due, 0);
}

async function onCron(db: SupabaseClient) {
  await setupKeys(db);
  const today = todayIST();
  const soon = addDays(today, 3);
  // The hourly job only sends a shop's daily batch at that shop's chosen hour (IST).
  const istNow = new Date(Date.now() + 5.5 * 3600000);
  const nowHour = istNow.getUTCHours();
  const nowMonth = istNow.getUTCMonth() + 1; // 1-12
  const nowDom = istNow.getUTCDate();
  const DEFAULT_HOUR = 19;
  // Orders nobody picked up (or answered) for 3 days close, whatever the hour; the farmer is told.
  let closed = 0;
  const { data: gone, error: goneErr } = await db.rpc("kisan_expire_orders");
  if (goneErr) console.error("expire orders", goneErr.message);
  for (const o of (gone ?? []) as { id: string; shop_id: string; party_id: string; item: string }[]) {
    closed++;
    const app = await shopApp(db, o.shop_id);
    if (!app || app.notifyRequests === false || !(await claim(db, o.shop_id, `req:${o.id}:expired`))) continue;
    await sendTo(db, o.shop_id, await subsFor(db, o.shop_id, [o.party_id]), (l) => TEXT[l].orderExpired({ item: o.item }), `req-${o.id}`);
  }
  const { data: all, error } = await db.from("push_subs").select("endpoint,p256dh,auth,lang,party_id,shop_id");
  if (error) throw error;
  const byShop = new Map<string, Map<string, Sub[]>>();
  for (const s of all ?? []) {
    const m = byShop.get(s.shop_id) ?? new Map<string, Sub[]>();
    m.set(s.party_id, [...(m.get(s.party_id) ?? []), s as Sub]);
    byShop.set(s.shop_id, m);
  }
  let sent = 0;
  for (const [shopId, parties] of byShop) {
    const app = await shopApp(db, shopId);
    if (!app) continue;
    // Each shop's time-based reminders go out once a day, at the hour it chose.
    const hour = Number.isInteger(app.notifyHour) ? Number(app.notifyHour) : DEFAULT_HOUR;
    if (hour !== nowHour) continue;
    for (const [partyId, subs] of parties) {
      const { data: pr } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "parties").eq("id", partyId).eq("deleted", false).maybeSingle();
      if (!pr) continue;
      const [sales, payments, returns, adjustments] = await Promise.all(["sales", "payments", "returns", "adjustments"].map((t) => rows(db, shopId, t, partyId)));
      const party = { ...pr.data, type: "farmer", openingBalance: Number(pr.data.openingBalance ?? 0), createdAt: pr.data.createdAt ?? today };
      const docs = openDocsFrom(party, { sales, payments, returns, adjustments, purchases: [] });
      const saleById = new Map(sales.map((s: { id: string }) => [s.id, s]));
      let lateAmt = 0;
      let oldest = "";
      for (const d of docs) {
        const sale = saleById.get(d.docId) as { dueDate?: string; date: string } | undefined;
        if (!sale || !sale.dueDate || sale.dueDate <= sale.date || d.due <= 0.5 || d.dueDate >= today) continue;
        lateAmt += d.due;
        if (!oldest || d.dueDate < oldest) oldest = d.dueDate;
      }
      const balance = docs.reduce((s, d) => s + Math.max(d.due, 0), 0);
      const promised = String(pr.data.followUpDate ?? "");
      // On an instalment plan: only instalments that fell due count as late, not the old bills.
      const plan = pr.data.plan as { start: string; parts: { date: string; amount: number }[] } | undefined;
      if (plan?.parts?.length) {
        const future = plan.parts.filter((x) => x.date > today).reduce((s, x) => s + Number(x.amount || 0), 0);
        const newNotDue = docs.filter((d) => d.due > 0.5 && d.date >= plan.start && (!d.dueDate || d.dueDate >= today)).reduce((s, d) => s + d.due, 0);
        const ask = Math.round((balance - future - newNotDue) * 100) / 100;
        lateAmt = ask > 0.5 ? ask : 0;
        oldest = plan.parts.filter((x) => x.date < today).map((x) => x.date).sort()[0] ?? "";
        if (!oldest) lateAmt = 0;
      }

      // Bill-date reminders (3 days before, on the day) and the weekly "still due" note.
      if (app.notifyDue !== false) {
        // A farmer who promised a later date is left alone until then.
        if (lateAmt > 0.5 && !(promised && promised > today)) {
          const days = Math.round((Date.parse(today) - Date.parse(oldest)) / 86400000);
          const slot = days <= 56 ? `w${Math.floor((days - 1) / 7)}` : `m${Math.floor(days / 30)}`;
          if (await claim(db, shopId, `late:${partyId}:${slot}`)) {
            sent += await sendTo(db, shopId, subs, (l) => TEXT[l].late({ amt: rupees(lateAmt), days: String(days) }), `late-${partyId}`);
          }
        }
        for (const d of docs) {
          const sale = saleById.get(d.docId) as { dueDate?: string; date: string } | undefined;
          // Only bills given on udhaar with a real later date (not cash-day bills).
          if (!sale || !sale.dueDate || sale.dueDate <= sale.date || d.due <= 0.5) continue;
          const stage = d.dueDate === soon ? "dueSoon" : d.dueDate === today ? "dueToday" : "";
          if (!stage) continue;
          if (!(await claim(db, shopId, `due:${d.docId}:${stage}`))) continue;
          sent += await sendTo(db, shopId, subs, (l) => TEXT[l][stage]({ no: shortNo(d.no), amt: rupees(d.due), date: niceDate(d.dueDate, l) }), `due-${d.docId}`);
        }
      }

      // Instalment due on its day.
      if (app.notifyPlan !== false && plan?.parts?.length) {
        const part = plan.parts.find((x) => x.date === today && Number(x.amount) > 0.5);
        if (part && balance > 0.5 && await claim(db, shopId, `plan:${partyId}:${today}`)) {
          sent += await sendTo(db, shopId, subs, (l) => TEXT[l].plan({ amt: rupees(Number(part.amount)) }), `plan-${partyId}`);
        }
      }

      // The day the farmer promised to pay.
      if (app.notifyPromise !== false && promised === today && balance > 0.5) {
        if (await claim(db, shopId, `promise:${partyId}:${today}`)) {
          const amt = Number(pr.data.promiseAmount) > 0.5 ? Number(pr.data.promiseAmount) : balance;
          sent += await sendTo(db, shopId, subs, (l) => TEXT[l].promise({ amt: rupees(amt) }), `promise-${partyId}`);
        }
      }

      // A soft nudge on the 10th of a harvest month (off by default).
      if (app.notifyHarvest === true && nowDom === 10 && balance > 0.5) {
        const months = (pr.data.harvestMonths ?? []) as number[];
        if (Array.isArray(months) && months.includes(nowMonth) && !(promised && promised > today)) {
          if (await claim(db, shopId, `harvest:${partyId}:${today.slice(0, 7)}`)) {
            const shopName = String((app.name as string) || "");
            sent += await sendTo(db, shopId, subs, (l) => TEXT[l].harvest({ amt: rupees(balance), shop: shopName }), `harvest-${partyId}`);
          }
        }
      }
    }
  }
  return json({ sent, today, hour: nowHour, closed });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "post_only" }, 405);
  const db = createClient(URL_, SERVICE, { auth: { persistSession: false } });
  let body: Record<string, string> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  try {
    if (body.mode === "cron") {
      const { data: key } = await db.rpc("kisan_secret", { p_name: "kisan_cron_key" });
      if (!key || body.key !== key) return json({ error: "not_allowed" }, 403);
      return await onCron(db);
    }
    if (body.mode === "selftest") {
      // The farmer taps "Send a test from the server" on his phone: only to that phone, at most once a minute.
      const { data: who } = await db.rpc("kisan_auth", { p_token: body.token ?? "", p_pin: body.pin || null });
      const a = (who ?? [])[0] as { shop_id?: string; party?: { id?: string }; err?: string } | undefined;
      if (!a?.shop_id || a.err) return json({ error: "not_allowed" }, 403);
      const { data: sub } = await db.from("push_subs").select("endpoint,p256dh,auth,lang,party_id").eq("endpoint", body.endpoint ?? "").eq("shop_id", a.shop_id).maybeSingle();
      if (!sub || sub.party_id !== a.party?.id) return json({ error: "not_subscribed" }, 404);
      if (!(await claim(db, a.shop_id, `selftest:${sub.party_id}:${new Date().toISOString().slice(0, 16)}`))) return json({ error: "wait" }, 429);
      await setupKeys(db);
      const lang = (sub.lang as Lang) ?? "mr";
      const msg: Record<Lang, Msg> = {
        en: { title: "Test notification", body: "Notifications work on this phone." },
        hi: { title: "टेस्ट नोटिफिकेशन", body: "इस फोन पर नोटिफिकेशन चल रहे हैं।" },
        mr: { title: "टेस्ट नोटिफिकेशन", body: "या फोनवर नोटिफिकेशन चालू आहेत." },
      };
      await sendTo(db, a.shop_id, [sub as Sub], () => msg[lang] ?? msg.en, "selftest");
      return json({ results: lastResults });
    }
    if (body.mode === "test") {
      // Server-only check: send a test notification to one farmer's phones and report what the push service said.
      const { data: key } = await db.rpc("kisan_secret", { p_name: "kisan_cron_key" });
      if (!key || body.key !== key) return json({ error: "not_allowed" }, 403);
      await setupKeys(db);
      const subs = await subsFor(db, body.shopId, [body.partyId]);
      const sent = await sendTo(db, body.shopId, subs, () => ({ title: "Test notification", body: "If you can see this, notifications work on this phone." }), "test");
      return json({ sent, results: lastResults });
    }
    return await onEvent(req, db, body);
  } catch (e) {
    console.error(e);
    return json({ error: "server" }, 500);
  }
});
