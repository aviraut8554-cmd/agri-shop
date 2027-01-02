// Kisan app (farmer PWA): talking to the cloud, from both sides.
// Farmer side: two public functions that take the farmer's link token.
// Shop side: read and answer what farmers sent, and make a farmer's link.
import { supa, syncNow } from "./cloud";
import { db, nowIso } from "./db";
import type { Adjustment, Feature, KisanAppSettings, Party, Payment, Post, Product, Return, Sale, Shop } from "./types";

/* ---------------- Farmer side ---------------- */

/** One line of an order; name, unit and rate are written by the server from the shop's own records. */
export interface OrderItem {
  id: string;
  name: string;
  unit: string;
  qty: number;
  rate: number | null;
}
/** What the shop could pack of one line, when some of it was short. */
export interface OrderGiven {
  id: string;
  qty: number;
}
/** The day (in India) of a moment saved in UTC: "2026-12-29T20:10Z" is already the 30th here. */
export function indiaDate(iso: string): string {
  return new Date(Date.parse(iso) + 5.5 * 3600000).toISOString().slice(0, 10);
}
/** An order not picked up (or not answered) closes by itself after this many days. */
export const ORDER_DAYS = 3;

export interface PortalRequest {
  id: string;
  kind: "payment" | "booking" | "order";
  status: RequestStatus;
  amount: number;
  ref: string;
  note: string;
  item: string;
  qty: number;
  advance: number;
  reply: string;
  postId: string;
  items?: OrderItem[];
  answerItems?: OrderGiven[];
  // Orders paid in the app (amount > 0: what he sends by UPI)
  total?: number; // value of the order; more than amount when only a token was paid
  refund?: number; // to give back to the farmer: short or refused items
  refunded?: number; // given back so far
  refundRef?: string;
  paidAt?: string | null; // when the shop found the money
  code?: string; // pick-up code, only once the order is packed
  createdAt: string;
  updatedAt: string;
}
/** "unpaid": the farmer is still paying; the shop does not see it yet. */
export type RequestStatus = "unpaid" | "new" | "received" | "not_received" | "accepted" | "ready" | "done" | "rejected" | "cancelled" | "expired";

/** One product as the farmer sees it. */
export interface ShopItem {
  id: string;
  name: string;
  unit?: string;
  rate: number | null; // null = the shop has not set one
  inStock: boolean;
  nameLocal?: string;
  company?: string;
  category?: string;
  technical?: string;
  photo?: string; // path in the product-photos bucket, without the size ending
  mrp?: number | null;
  few?: number | null; // only when 5 or fewer are left
  hot?: number | null; // 1 = on the most bills in the last 30 days
}

export interface PortalData {
  shop: { id: string; name: string; phone: string; address: string; upiId: string; app: KisanAppSettings };
  party: Party;
  sales: Sale[];
  payments: Payment[];
  returns: Return[];
  adjustments: Adjustment[];
  posts: Post[];
  stock: ShopItem[];
  requests: PortalRequest[];
}
export type PinReason = "pin_needed" | "pin_wrong" | "pin_locked" | "pin_not_set";
export interface PinShop {
  id?: string;
  name: string;
  phone: string;
  logo?: string;
  color?: string;
  lang?: string;
}
export type PortalResult =
  | { ok: true; data: PortalData }
  | { ok: false; error: string; reason?: PinReason; shop?: PinShop; party?: { name: string } };

export async function loadPortal(token: string, installed: boolean, pin = ""): Promise<PortalResult> {
  const { data, error } = await supa().rpc("farmer_portal", { p_token: token, p_installed: installed, p_pin: pin || null });
  if (error) throw error;
  const d = data as PortalData & { error?: string; reason?: PinReason; shop?: PinShop; party?: { name: string } };
  if (d.error) return { ok: false, error: d.error, reason: d.reason, shop: d.shop, party: d.party };
  return { ok: true, data: d };
}

/** Public key for phone notifications (the private one stays on the server). */
export const PUSH_PUBLIC_KEY = "BKfirI8LrW-_uQje5AHSQf68SNkQrSM4q78sY80suUWIHUGdARdasurwIYinvmGgI3JtbJ1U9EQTKlJHQLn-_-A";

/** The farmer asks the server to send a test notification to this phone; returns the push service's answer. */
export async function farmerPushTest(token: string, pin: string, endpoint: string): Promise<{ ok: boolean; status: string }> {
  const { data, error } = await supa().functions.invoke("kisan-push", { body: { mode: "selftest", token, pin, endpoint } });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const body = ctx ? await ctx.json().catch(() => ({})) : {};
    return { ok: false, status: String((body as { error?: string }).error ?? error.message) };
  }
  const r = ((data as { results?: { status: number | string }[] })?.results ?? [])[0];
  return { ok: r?.status === 201 || r?.status === 200, status: String(r?.status ?? "none") };
}

/** The farmer turns notifications on (or off) for this phone. */
export async function farmerPush(token: string, pin: string, sub: PushSubscriptionJSON, on: boolean, lang: string): Promise<void> {
  const { data, error } = await supa().rpc("farmer_push", { p_token: token, p_pin: pin || null, p_sub: sub, p_on: on, p_lang: lang });
  if (error) throw error;
  const d = data as { ok?: boolean; error?: string };
  if (d.error) throw new Error(d.error);
}

export async function submitRequest(token: string, pin: string, r: { kind: "payment" | "booking"; amount: number; ref: string; note: string; screenshot: string | null; postId?: string; qty?: number }): Promise<string> {
  const { data, error } = await supa().rpc("farmer_submit", {
    p_token: token,
    p_kind: r.kind,
    p_amount: r.amount,
    p_ref: r.ref,
    p_note: r.note,
    p_screenshot: r.screenshot,
    p_post_id: r.postId ?? "",
    p_qty: r.qty ?? 0,
    p_pin: pin || null,
  });
  if (error) throw error;
  const d = data as { id?: string; error?: string };
  if (d.error) throw new Error(d.error);
  return d.id ?? "";
}

/**
 * Check the cart on the server and fix its rates. amount > 0: pay exactly this by UPI, then payOrder().
 * amount 0 (the shop has no UPI ID): the order has gone to the shop and is paid there.
 */
export async function checkout(token: string, pin: string, items: { id: string; qty: number }[], note: string): Promise<{ id: string; amount: number; total: number }> {
  const { data, error } = await supa().rpc("farmer_checkout", { p_token: token, p_items: items, p_note: note, p_pin: pin || null });
  if (error) throw error;
  const d = data as { id?: string; amount?: number; total?: number; error?: string; name?: string; left?: number };
  if (d.error) throw new Error([d.error, d.name, d.left].filter((x) => x !== undefined).join("|"));
  return { id: d.id ?? "", amount: Number(d.amount ?? 0), total: Number(d.total || d.amount || 0) };
}

/** Before paying: the full amount, or only the shop's token now (the rest at the counter). */
export async function planOrder(token: string, pin: string, id: string, part: boolean): Promise<{ amount: number; total: number }> {
  const { data, error } = await supa().rpc("farmer_order_plan", { p_token: token, p_id: id, p_part: part, p_pin: pin || null });
  if (error) throw error;
  const d = data as { amount?: number; total?: number; error?: string };
  if (d.error) throw new Error(d.error);
  return { amount: Number(d.amount), total: Number(d.total) };
}

/** The token for an order of this value, as the server counts it; null when the shop takes none. */
export function tokenOf(total: number, pct: number | undefined): number | null {
  if (!pct || !Number.isInteger(pct) || pct < 1 || pct > 99) return null;
  const tok = Math.ceil((total * pct) / 100);
  return tok >= 1 && tok < total ? tok : null;
}

/** The value of the order: what he pays in all. */
export const orderTotal = (r: { amount: number; total?: number }) => Number(r.total) > 0 ? Number(r.total) : Number(r.amount);
/** Only a token was paid by UPI. */
export const isToken = (r: { amount: number; total?: number }) => Number(r.amount) > 0 && orderTotal(r) > Number(r.amount);
/** Goods the shop gives (after short items), in whole rupees. */
export function givenValue(items: OrderItem[], given: OrderGiven[]): number {
  return Math.round(orderLines({ items, answer_items: given }).reduce((s, i) => s + (i.rate ?? 0) * i.qty, 0) + 1e-9);
}
/** What is still to be paid at the counter on a token order. */
export const dueAtShop = (items: OrderItem[], given: OrderGiven[], paidNow: number) => Math.max(givenValue(items, given) - Number(paidNow), 0);

/** The farmer has paid: send his UPI number (or a screenshot) so the shop can find the money. */
export async function payOrder(token: string, pin: string, id: string, ref: string, screenshot: string | null): Promise<void> {
  const { data, error } = await supa().rpc("farmer_order_pay", { p_token: token, p_id: id, p_ref: ref, p_screenshot: screenshot, p_pin: pin || null });
  if (error) throw error;
  const d = data as { error?: string };
  if (d.error) throw new Error(d.error);
}

export async function cancelOrder(token: string, pin: string, id: string): Promise<void> {
  const { data, error } = await supa().rpc("farmer_order_cancel", { p_token: token, p_id: id, p_pin: pin || null });
  if (error) throw error;
  const d = data as { error?: string };
  if (d.error) throw new Error(d.error);
}

/** UPI reference numbers are 12 digits; some apps show letters too. */
export function cleanRef(s: string): string {
  return s.replace(/\s/g, "");
}
export function refLooksRight(s: string): boolean {
  return /^[A-Za-z0-9]{6,40}$/.test(cleanRef(s));
}

/* ---------------- Shop side ---------------- */

/** A long random secret: whoever has the link sees this farmer's khata, so it must not be guessable. */
function newToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b % 56]).join("") + Date.now().toString(36).slice(-4);
}

/**
 * The farmer app lives on its own website, apart from the shop's billing app: phones then never mix the
 * two apps (or their notifications), even when the dealer opens a farmer's link on his own phone.
 */
export const KISAN_SITE: Record<string, string> = { "agri-shop-psi.vercel.app": "https://kisan-dukan.vercel.app" };

/** Every shop's farmer app has its own address, so two shops on one phone are two separate apps. */
export function farmerAppUrl(shopId: string, token: string): string {
  const base = typeof window !== "undefined" ? (KISAN_SITE[window.location.hostname] ?? window.location.origin) : "";
  return `${base}/s/${encodeURIComponent(shopId)}/#${token}`;
}

/** The link works only once the farmer's record reaches the cloud, so send it now (waiting up to 5 seconds). */
async function pushSoon(shopId: string) {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  await Promise.race([syncNow(shopId).catch(() => undefined), new Promise((r) => setTimeout(r, 5000))]);
}

/** The farmer's app link, making his secret the first time. */
export async function farmerLink(party: Party): Promise<string> {
  let token = party.portalToken;
  if (!token) {
    token = newToken();
    await db.parties.update(party.id, { portalToken: token, updatedAt: nowIso() });
    await pushSoon(party.shopId);
  }
  return farmerAppUrl(party.shopId, token);
}

/** Make a new link; the old one stops working (for a lost or shared phone). */
export async function resetFarmerLink(party: Party): Promise<string> {
  const token = newToken();
  await db.parties.update(party.id, { portalToken: token, updatedAt: nowIso() });
  await pushSoon(party.shopId);
  return farmerAppUrl(party.shopId, token);
}

export interface FarmerRequest {
  id: string;
  shop_id: string;
  party_id: string;
  party_name: string;
  kind: "payment" | "booking" | "order";
  status: RequestStatus;
  amount: number;
  ref: string;
  note: string;
  screenshot: string | null;
  post_id: string;
  item: string;
  qty: number;
  advance: number;
  reply: string;
  payment_id: string;
  items: OrderItem[];
  answer_items: OrderGiven[];
  sale_id: string;
  total: number; // value of the order; more than amount when only a token was paid
  code: string;
  paid_at: string | null;
  refund: number;
  refunded: number;
  refund_due: number;
  refund_ref: string;
  created_at: string;
  updated_at: string;
}

const LIST_COLS = "id, shop_id, party_id, party_name, kind, status, amount, ref, note, post_id, item, qty, advance, reply, payment_id, items, answer_items, sale_id, code, total, paid_at, refund, refunded, refund_due, refund_ref, created_at, updated_at";

/** Waiting for the shop: new payments, bookings and orders, goods not yet picked up, and money to give back. */
export async function openRequests(shopId: string): Promise<FarmerRequest[]> {
  const { data, error } = await supa()
    .from("farmer_requests")
    .select(LIST_COLS + ", has_screenshot")
    .eq("shop_id", shopId)
    .or("status.in.(new,accepted,ready),and(kind.eq.order,status.eq.received),refund_due.gt.0")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as unknown as (FarmerRequest & { has_screenshot: boolean })[]).map((r) => ({ ...r, screenshot: r.has_screenshot ? "yes" : null }));
}

export async function recentRequests(shopId: string, days = 30): Promise<FarmerRequest[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await supa()
    .from("farmer_requests")
    .select(LIST_COLS)
    .eq("shop_id", shopId)
    .neq("status", "unpaid") // the farmer is still paying
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...(r as unknown as FarmerRequest), screenshot: null }));
}

export async function requestScreenshot(id: string): Promise<string> {
  const { data, error } = await supa().from("farmer_requests").select("screenshot").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data?.screenshot as string) ?? "";
}

export async function answerRequest(id: string, status: RequestStatus, reply = "", paymentId = ""): Promise<void> {
  await saveAnswer(id, status, reply, paymentId);
  // Tell the farmer on his phone (if he allowed notifications). Never blocks the shop.
  if (status === "received" || status === "accepted" || status === "ready") void notifyFarmers({ kind: "request", requestId: id }).catch(() => undefined);
}

/** An order paid in the app: the shop looked in its UPI app and found the money, or did not. */
export async function answerOrderPayment(id: string, found: boolean, reply = ""): Promise<void> {
  const { data, error } = await supa()
    .from("farmer_requests")
    .update({ status: found ? "received" : "not_received", reply, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "new")
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("ordClosed");
  void notifyFarmers({ kind: "request", requestId: id }).catch(() => undefined);
}

/** The shop sent the farmer's money back (short or refused items). updated_at stays: it is the day the order was packed. */
export async function refundSent(r: Pick<FarmerRequest, "id" | "refund">, ref: string): Promise<void> {
  const { error } = await supa()
    .from("farmer_requests")
    .update({ refunded: r.refund, refund_ref: ref.trim().slice(0, 60), refunded_at: new Date().toISOString() })
    .eq("id", r.id);
  if (error) throw error;
  void notifyFarmers({ kind: "request", requestId: r.id, what: "refund" }).catch(() => undefined);
}

/** What the farmer has paid for this order, after what must go back to him. */
export function orderPaid(r: Pick<FarmerRequest, "amount" | "refund" | "paid_at">): number {
  return r.paid_at ? Math.max(0, Math.round((Number(r.amount) - Number(r.refund)) * 100) / 100) : 0;
}

/** Order: packed (short = only the lines the shop has less of), or not possible. Fails if the farmer cancelled meanwhile. */
export async function answerOrder(id: string, status: "ready" | "rejected", reply = "", given: OrderGiven[] = []): Promise<void> {
  const { data, error } = await supa()
    .from("farmer_requests")
    .update({ status, reply, answer_items: given, updated_at: new Date().toISOString() })
    .eq("id", id)
    .in("status", ["new", "received", "ready"])
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("ordClosed");
  void notifyFarmers({ kind: "request", requestId: id }).catch(() => undefined);
}

/** The bill for the order is made: the order is picked up. */
export async function orderBilled(id: string, saleId: string): Promise<void> {
  const { error } = await supa().from("farmer_requests").update({ status: "done", sale_id: saleId, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function getRequest(id: string): Promise<FarmerRequest | null> {
  const { data, error } = await supa().from("farmer_requests").select(LIST_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? { ...(data as unknown as FarmerRequest), screenshot: null } : null;
}

/** The bill already made from an order on this device (or synced to it), if any. */
export async function saleForOrder(partyId: string, orderId: string): Promise<Sale | undefined> {
  return db.sales.where("partyId").equals(partyId).filter((s) => !s.deleted && s.status === "active" && s.orderId === orderId).first();
}

/** What to put on the bill: the packed quantity where the shop said an item was short, else what was asked. */
export function orderLines(r: { items: OrderItem[]; answer_items: OrderGiven[] }): OrderItem[] {
  const given = new Map((r.answer_items ?? []).map((g) => [g.id, g.qty]));
  return (r.items ?? []).map((i) => ({ ...i, qty: given.get(i.id) ?? i.qty })).filter((i) => i.qty > 0);
}

async function saveAnswer(id: string, status: RequestStatus, reply: string, paymentId: string): Promise<void> {
  const { data: u } = await supa().auth.getUser();
  const patch: Record<string, string> = { status, updated_at: new Date().toISOString(), updated_by: u.user?.id ?? "" };
  if (reply) patch.reply = reply;
  if (paymentId) patch.payment_id = paymentId;
  if (!patch.updated_by) delete patch.updated_by;
  const { error } = await supa().from("farmer_requests").update(patch).eq("id", id);
  if (error) throw error;
}

export interface SeenStats {
  opened: number;
  installed: number;
  lastWeek: number;
}
export async function seenStats(shopId: string): Promise<SeenStats> {
  const { data, error } = await supa().from("farmer_app_seen").select("last_seen, installed").eq("shop_id", shopId);
  if (error) throw error;
  const week = Date.now() - 7 * 86400000;
  const rows = data ?? [];
  return {
    opened: rows.length,
    installed: rows.filter((r) => r.installed).length,
    lastWeek: rows.filter((r) => Date.parse(r.last_seen as string) >= week).length,
  };
}

/** Marker kept in a payment's note so a confirmed request is never entered twice. */
/** A payment from the Kisan app was deleted on the khata: put the farmer's request back in "Waiting for you". */
export async function reopenRequestFor(paymentId: string): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const { error } = await supa()
    .from("farmer_requests")
    .update({ status: "new", payment_id: "", updated_at: new Date().toISOString() })
    .eq("payment_id", paymentId)
    .eq("status", "received");
  if (error) throw error;
}

export function requestTag(id: string): string {
  return `kisan:${id.slice(0, 8)}`;
}
export async function paymentForRequest(id: string): Promise<Payment | undefined> {
  const tag = requestTag(id);
  return db.payments.filter((p) => !p.deleted && (p.note ?? "").includes(tag)).first();
}

/* ---------------- Pictures ---------------- */

/** Shrink a photo to fit maxW x maxH and save as JPEG, stepping quality down until it is under maxBytes. */
export async function shrinkImage(file: Blob, maxW: number, maxH: number, maxBytes: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("errPicture"));
      i.src = url;
    });
    const scale = Math.min(1, maxW / img.width, maxH / img.height);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const g = c.getContext("2d");
    if (!g) throw new Error("errPicture");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.7, 0.58, 0.46, 0.36]) {
      const out = c.toDataURL("image/jpeg", q);
      if (out.length * 0.75 <= maxBytes) return out;
    }
    throw new Error("errPictureBig");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------------- Product photos ---------------- */

const PHOTOS = "product-photos";

/** Public address of a product photo: "s" for lists (about 15 KB), "l" for the product page. */
export function photoUrl(path: string, size: "s" | "l"): string {
  return supa().storage.from(PHOTOS).getPublicUrl(`${path}-${size}.jpg`).data.publicUrl;
}

const toBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

/** A very detailed photo may not fit at full size: make it smaller rather than refuse it. */
async function fitPhoto(file: Blob, px: number, maxBytes: number): Promise<string> {
  for (const k of [1, 0.75, 0.55]) {
    try {
      return await shrinkImage(file, px * k, px * k, maxBytes);
    } catch (e) {
      if ((e as Error).message !== "errPictureBig") throw e;
    }
  }
  throw new Error("errPictureBig");
}

/** Saves both sizes and puts the photo on the product. A new photo gets a new address, so phones never show an old one. */
export async function savePhoto(product: Pick<Product, "id" | "shopId" | "photo">, file: Blob): Promise<string> {
  const [small, large] = await Promise.all([fitPhoto(file, 360, 24_000), fitPhoto(file, 1000, 130_000)]);
  const path = `${product.shopId}/${product.id}/${Date.now().toString(36)}`;
  const box = supa().storage.from(PHOTOS);
  const opts = { contentType: "image/jpeg", cacheControl: "31536000" };
  for (const [size, img] of [["s", small], ["l", large]] as const) {
    const { error } = await box.upload(`${path}-${size}.jpg`, await toBlob(img), opts);
    if (error) throw error;
  }
  await db.products.update(product.id, { photo: path, updatedAt: nowIso() });
  void dropPhotoFiles(product.photo);
  void syncNow(product.shopId).catch(() => undefined);
  return path;
}

export async function removePhoto(product: Pick<Product, "id" | "shopId" | "photo">): Promise<void> {
  await db.products.update(product.id, { photo: "", updatedAt: nowIso() });
  void dropPhotoFiles(product.photo);
  void syncNow(product.shopId).catch(() => undefined);
}

async function dropPhotoFiles(path: string | undefined): Promise<void> {
  if (!path) return;
  await supa().storage.from(PHOTOS).remove([`${path}-s.jpg`, `${path}-l.jpg`]).catch(() => undefined);
}

/* ---------------- Pack sizes ---------------- */

const PACK = /^(.*\S)\s+(\d+(?:\.\d+)?)\s*(ml|ltr|litre|liter|l|kg|gms|gm|gram|g)\.?$/i;

/** "Coragen 60ml" -> { base: "Coragen", pack: "60ml", size: 60 }. Without a pack size at the end, the whole name is the base. */
export function packOf(name: string): { base: string; pack: string; size: number } {
  const m = name.trim().match(PACK);
  if (!m) return { base: name.trim(), pack: "", size: 0 };
  const n = Number(m[2]);
  return { base: m[1], pack: `${m[2]}${m[3]}`, size: /^(l|ltr|litre|liter|kg)$/i.test(m[3]) ? n * 1000 : n };
}

/** Pack sizes of the same product (same name, company and kind), smallest first. The shop keeps each size as its own product. */
export function groupPacks<I extends ShopItem>(items: I[]): I[][] {
  const by = new Map<string, I[]>();
  for (const x of items) {
    const p = packOf(x.name);
    const key = p.pack ? `${p.base}|${x.company ?? ""}|${x.category ?? ""}`.toLowerCase() : x.id;
    by.set(key, [...(by.get(key) ?? []), x]);
  }
  return [...by.values()].map((g) => g.sort((a, b) => packOf(a.name).size - packOf(b.name).size));
}

/** YouTube / Instagram links open in their own apps; this only checks it is a web link. */
export function okLink(s: string): boolean {
  return /^https:\/\/[^\s]+\.[^\s]+/.test(s.trim());
}

export function youtubeThumb(link: string): string {
  const m = link.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/);
  return m ? `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` : "";
}

/** When each farmer last opened the app (party id → ISO time). */
export async function seenByParty(shopId: string): Promise<Map<string, string>> {
  const { data, error } = await supa().from("farmer_app_seen").select("party_id, last_seen").eq("shop_id", shopId);
  if (error) throw error;
  return new Map((data ?? []).map((r) => [r.party_id as string, r.last_seen as string]));
}

/* ---------------- Phone notifications (shop side) ---------------- */

let lastShopId = "";
type NotifyEvent =
  | { kind: "request"; requestId: string; what?: "refund" }
  | { kind: "post"; postId: string; shopId: string }
  | { kind: "bill"; saleId: string; shopId: string }
  | { kind: "payment"; paymentId: string; shopId: string };

/** Ask the server to send a notification. The shop is taken from the request or from the event. */
export async function notifyFarmers(e: NotifyEvent): Promise<number> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return 0;
  let shopId = "shopId" in e ? e.shopId : lastShopId;
  if (e.kind === "request") {
    const { data } = await supa().from("farmer_requests").select("shop_id").eq("id", e.requestId).maybeSingle();
    shopId = (data?.shop_id as string) ?? "";
  }
  if (!shopId) return 0;
  lastShopId = shopId;
  // The record must reach the cloud before the server can read it.
  if (e.kind === "post" || e.kind === "bill" || e.kind === "payment") await pushSoon(shopId);
  const { data, error } = await supa().functions.invoke("kisan-push", { body: { mode: "event", shopId, ...e } });
  if (error) throw error;
  return Number((data as { sent?: number })?.sent ?? 0);
}

/** Fire a new-bill or payment-receipt notification, only if the Kisan app and that rule are on. Never blocks. */
export function notifyFarmerSoon(shop: Shop, has: (f: Feature) => boolean, e: { kind: "bill"; saleId: string } | { kind: "payment"; paymentId: string }): void {
  if (!has("kisanApp") || !shop.kisanApp) return;
  const on = e.kind === "bill" ? shop.kisanApp.notifyBill !== false : shop.kisanApp.notifyReceipt !== false;
  if (!on) return;
  void notifyFarmers({ ...e, shopId: shop.id }).catch(() => undefined);
}

/** How many farmers allowed notifications on at least one phone. */
export async function pushFarmerCount(shopId: string): Promise<number> {
  const { data, error } = await supa().from("push_subs").select("party_id").eq("shop_id", shopId);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.party_id as string)).size;
}

/** Farmers who allowed Kisan app notifications on at least one phone. */
export async function pushFarmerIds(shopId: string): Promise<Set<string>> {
  const { data, error } = await supa().from("push_subs").select("party_id").eq("shop_id", shopId);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.party_id as string));
}

/* ---------------- Farmer PIN ---------------- */

/** Only a hash is kept: sha256 of "<farmer id>:<pin>", checked on the server. */
export async function pinHash(partyId: string, pin: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${partyId}:${pin}`));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new random 4-digit PIN for the farmer; returns it once so the shop can tell him. */
export async function setFarmerPin(party: Party): Promise<string> {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  let pin = String(n[0] % 10000).padStart(4, "0");
  if (/^(\d)\1{3}$/.test(pin) || pin === "1234") pin = String((Number(pin) + 1379) % 10000).padStart(4, "0");
  await db.parties.update(party.id, { portalPin: await pinHash(party.id, pin), updatedAt: nowIso() });
  await pushSoon(party.shopId);
  return pin;
}

/* ---------------- Home-screen icon ---------------- */

/** Changes whenever the icon would look different (logo, name or colour). */
export function iconKey(name: string, color: string, logo: string): string {
  let h = 0;
  const s = `${name}|${color}|${logo}`;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}-${(h >>> 0).toString(36)}`;
}

/** Square PNG icons (192 and 512) from the shop's logo, or its initials on the shop colour. */
export async function makeAppIcons(name: string, color: string, logo?: string): Promise<{ s192: string; s512: string }> {
  let img: HTMLImageElement | null = null;
  if (logo) {
    img = await new Promise<HTMLImageElement | null>((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = logo;
    });
  }
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "K";
  const draw = (size: number) => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d")!;
    g.fillStyle = color || "#1f6f43";
    g.fillRect(0, 0, size, size);
    if (img) {
      // Logo centred with a margin, so round or square launcher masks never cut it.
      const box = size * 0.76;
      const k = Math.min(box / img.width, box / img.height);
      const w = img.width * k;
      const h = img.height * k;
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, size, size);
      g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    } else {
      g.fillStyle = "#ffffff";
      g.font = `700 ${Math.round(size * (initials.length > 1 ? 0.38 : 0.46))}px "Noto Sans", sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(initials, size / 2, size / 2 + size * 0.02);
    }
    return c.toDataURL("image/png");
  };
  return { s192: draw(192), s512: draw(512) };
}
