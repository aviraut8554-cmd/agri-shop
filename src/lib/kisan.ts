// Kisan app (farmer PWA): talking to the cloud, from both sides.
// Farmer side: two public functions that take the farmer's link token.
// Shop side: read and answer what farmers sent, and make a farmer's link.
import { supa, syncNow } from "./cloud";
import { db, nowIso } from "./db";
import type { Adjustment, KisanAppSettings, Party, Payment, Post, Return, Sale } from "./types";

/* ---------------- Farmer side ---------------- */

export interface PortalRequest {
  id: string;
  kind: "payment" | "booking";
  status: RequestStatus;
  amount: number;
  ref: string;
  note: string;
  item: string;
  qty: number;
  advance: number;
  reply: string;
  postId: string;
  createdAt: string;
  updatedAt: string;
}
export type RequestStatus = "new" | "received" | "not_received" | "accepted" | "ready" | "done" | "rejected";

export interface PortalData {
  shop: { name: string; phone: string; address: string; upiId: string; app: KisanAppSettings };
  party: Party;
  sales: Sale[];
  payments: Payment[];
  returns: Return[];
  adjustments: Adjustment[];
  posts: Post[];
  stock: { id: string; name: string; rate: number | null; inStock: boolean }[];
  requests: PortalRequest[];
}
export type PortalResult = { ok: true; data: PortalData } | { ok: false; error: string; shop?: { name: string; phone: string } };

export async function loadPortal(token: string, installed: boolean): Promise<PortalResult> {
  const { data, error } = await supa().rpc("farmer_portal", { p_token: token, p_installed: installed });
  if (error) throw error;
  const d = data as PortalData & { error?: string; shop?: { name: string; phone: string } };
  if (d.error) return { ok: false, error: d.error, shop: d.shop };
  return { ok: true, data: d };
}

export async function submitRequest(token: string, r: { kind: "payment" | "booking"; amount: number; ref: string; note: string; screenshot: string | null; postId?: string; qty?: number }): Promise<string> {
  const { data, error } = await supa().rpc("farmer_submit", {
    p_token: token,
    p_kind: r.kind,
    p_amount: r.amount,
    p_ref: r.ref,
    p_note: r.note,
    p_screenshot: r.screenshot,
    p_post_id: r.postId ?? "",
    p_qty: r.qty ?? 0,
  });
  if (error) throw error;
  const d = data as { id?: string; error?: string };
  if (d.error) throw new Error(d.error);
  return d.id ?? "";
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

export function farmerAppUrl(token: string): string {
  const base = typeof window !== "undefined" ? window.location.origin : "";
  return `${base}/k/#${token}`;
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
  return farmerAppUrl(token);
}

/** Make a new link; the old one stops working (for a lost or shared phone). */
export async function resetFarmerLink(party: Party): Promise<string> {
  const token = newToken();
  await db.parties.update(party.id, { portalToken: token, updatedAt: nowIso() });
  await pushSoon(party.shopId);
  return farmerAppUrl(token);
}

export interface FarmerRequest {
  id: string;
  shop_id: string;
  party_id: string;
  party_name: string;
  kind: "payment" | "booking";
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
  created_at: string;
  updated_at: string;
}

const LIST_COLS = "id, shop_id, party_id, party_name, kind, status, amount, ref, note, post_id, item, qty, advance, reply, payment_id, created_at, updated_at";

/** Requests still waiting for the shop (new payments and bookings, accepted bookings not yet ready). */
export async function openRequests(shopId: string): Promise<FarmerRequest[]> {
  const { data, error } = await supa()
    .from("farmer_requests")
    .select(LIST_COLS + ", has_screenshot")
    .eq("shop_id", shopId)
    .in("status", ["new", "accepted", "ready"])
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
