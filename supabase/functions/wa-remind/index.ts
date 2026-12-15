// WhatsApp Business API udhaar reminders (Pro Max).
// The shop app picks today's farmers (it has the khata); this function only sends.
// Sending goes through our platform number, or the shop's own number when it has set one up.
// - mode "status": what is set up and how many went today.
// - mode "send":   items [{ partyId, amount, days }] → one template message each, up to the daily cap.
// - mode "test":   one message with sample values to a phone the owner types.
// Every attempt is written to wa_log. The shop's own token never leaves the server.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
/** Template values may not hold new lines, tabs or runs of spaces. */
const clean = (s: string, max = 60) => String(s ?? "").replace(/[\n\r\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max) || "-";
function phone91(p: string): string {
  const d = String(p ?? "").replace(/\D/g, "");
  if (d.length === 10) return "91" + d;
  if (d.length === 12 && d.startsWith("91")) return d;
  return "";
}
function startOfTodayIST(): string {
  const now = new Date(Date.now() + 5.5 * 3600000);
  const d = now.toISOString().slice(0, 10);
  return new Date(Date.parse(d + "T00:00:00Z") - 5.5 * 3600000).toISOString();
}

interface Sender { via: "platform" | "own"; phoneId: string; token: string; template: string; lang: string; version: string }

async function secret(db: SupabaseClient, name: string): Promise<string> {
  const { data } = await db.rpc("kisan_secret", { p_name: name });
  return (data as string | null) ?? "";
}

async function sender(db: SupabaseClient, shopId: string): Promise<{ s: Sender | null; settings: Record<string, unknown>; platformReady: boolean; ownReady: boolean }> {
  const { data: st } = await db.from("wa_settings").select("*").eq("shop_id", shopId).maybeSingle();
  const settings = (st ?? { mode: "platform", daily_cap: 25, own_phone_id: "", own_template: "", own_lang: "hi", own_token_set: false }) as Record<string, unknown>;
  const [pid, ptok, ptpl, plang, ver] = await Promise.all(["wa_platform_phone_id", "wa_platform_token", "wa_platform_template", "wa_platform_lang", "wa_graph_version"].map((n) => secret(db, n)));
  const version = ver || "v23.0";
  const platformReady = !!(pid && ptok && ptpl);
  const { data: tok } = await db.from("wa_tokens").select("token").eq("shop_id", shopId).maybeSingle();
  const ownReady = !!(settings.own_phone_id && settings.own_template && tok?.token);
  let s: Sender | null = null;
  if (settings.mode === "own" && ownReady) {
    s = { via: "own", phoneId: String(settings.own_phone_id), token: String(tok!.token), template: String(settings.own_template), lang: String(settings.own_lang || "hi"), version };
  } else if (settings.mode !== "own" && platformReady) {
    s = { via: "platform", phoneId: pid, token: ptok, template: ptpl, lang: plang || "hi", version };
  }
  return { s, settings, platformReady, ownReady };
}

async function sendOne(s: Sender, to: string, values: string[]): Promise<{ ok: boolean; id: string; error: string }> {
  try {
    const r = await fetch(`https://graph.facebook.com/${s.version}/${s.phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${s.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: { name: s.template, language: { code: s.lang }, components: [{ type: "body", parameters: values.map((text) => ({ type: "text", text })) }] },
      }),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, id: "", error: String(b?.error?.message ?? `HTTP ${r.status}`).slice(0, 300) };
    return { ok: true, id: String(b?.messages?.[0]?.id ?? ""), error: "" };
  } catch (e) {
    return { ok: false, id: "", error: String(e).slice(0, 300) };
  }
}

/** Pro Max (or a running trial) only. */
async function planOk(db: SupabaseClient, shopId: string): Promise<boolean> {
  const { data } = await db.from("shops").select("plan, active, trial_ends_at, paid_until").eq("id", shopId).maybeSingle();
  if (!data || data.active === false) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (data.plan === "promax") return !data.paid_until || data.paid_until >= today;
  if (data.plan === "trial") return !data.trial_ends_at || data.trial_ends_at >= new Date().toISOString();
  return false;
}

async function sentToday(db: SupabaseClient, shopId: string): Promise<number> {
  const { count } = await db.from("wa_log").select("id", { count: "exact", head: true }).eq("shop_id", shopId).eq("status", "sent").gte("sent_at", startOfTodayIST());
  return count ?? 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "post_only" }, 405);
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const db = createClient(URL_, SERVICE, { auth: { persistSession: false } });
  const shopId = String(body.shopId ?? "");
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!shopId || !jwt) return json({ error: "bad_request" }, 400);
  // Only the shop's owner may send.
  const user = createClient(URL_, ANON, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: u } = await user.auth.getUser();
  if (!u?.user) return json({ error: "not_signed_in" }, 401);
  const { data: m } = await db.from("shop_members").select("role").eq("shop_id", shopId).eq("user_id", u.user.id).maybeSingle();
  if (m?.role !== "owner") return json({ error: "owner_only" }, 403);
  if (!(await planOk(db, shopId))) return json({ error: "plan" }, 403);

  try {
    const { s, settings, platformReady, ownReady } = await sender(db, shopId);
    const cap = Number(settings.daily_cap ?? 25);
    const done = await sentToday(db, shopId);
    if (body.mode === "status") {
      return json({ mode: settings.mode ?? "platform", cap, sentToday: done, platformReady, ownReady, ready: !!s, via: s?.via ?? "" });
    }
    if (!s) return json({ error: settings.mode === "own" ? "own_not_ready" : "platform_not_ready" }, 409);

    const { data: shopRec } = await db.from("records").select("data").eq("shop_id", shopId).eq("table_name", "shops").eq("id", shopId).maybeSingle();
    const shop = (shopRec?.data ?? {}) as { name?: string; upiId?: string; phone?: string };
    const payTo = clean(shop.upiId || shop.phone || "-", 60);
    const shopName = clean(shop.name || "Shop", 60);

    if (body.mode === "test") {
      const to = phone91(String(body.phone ?? ""));
      if (!to) return json({ error: "bad_phone" }, 400);
      const r = await sendOne(s, to, ["Test", shopName, rupees(100), payTo]);
      await db.from("wa_log").insert({ shop_id: shopId, phone: to, via: s.via, status: r.ok ? "test" : "failed", error: r.error, wamid: r.id, amount: 100 });
      return json({ ok: r.ok, error: r.error });
    }

    if (body.mode === "send") {
      const items = (Array.isArray(body.items) ? body.items : []) as { partyId: string; amount: number }[];
      const room = Math.max(0, cap - done);
      if (room === 0) return json({ results: [], capReached: true, cap, sentToday: done });
      const ids = items.slice(0, room).map((x) => String(x.partyId));
      const { data: prs } = await db.from("records").select("id, data").eq("shop_id", shopId).eq("table_name", "parties").eq("deleted", false).in("id", ids);
      const byId = new Map((prs ?? []).map((p) => [p.id as string, p.data as { name?: string; phone?: string; type?: string }]));
      // Never twice to the same farmer on one day.
      const { data: todayLog } = await db.from("wa_log").select("party_id").eq("shop_id", shopId).eq("status", "sent").gte("sent_at", startOfTodayIST()).in("party_id", ids);
      const already = new Set((todayLog ?? []).map((x) => x.party_id as string));
      const results: { partyId: string; ok: boolean; error: string }[] = [];
      for (const it of items.slice(0, room)) {
        const p = byId.get(String(it.partyId));
        const amount = Number(it.amount);
        if (!p || p.type !== "farmer") { results.push({ partyId: it.partyId, ok: false, error: "not_found" }); continue; }
        if (already.has(it.partyId)) { results.push({ partyId: it.partyId, ok: false, error: "already_today" }); continue; }
        const to = phone91(p.phone ?? "");
        if (!to || !(amount > 0)) { results.push({ partyId: it.partyId, ok: false, error: "bad_phone" }); continue; }
        const r = await sendOne(s, to, [clean(p.name ?? ""), shopName, rupees(amount), payTo]);
        await db.from("wa_log").insert({ shop_id: shopId, party_id: it.partyId, phone: to, via: s.via, status: r.ok ? "sent" : "failed", error: r.error, wamid: r.id, amount });
        results.push({ partyId: it.partyId, ok: r.ok, error: r.error });
        // Stop early when Meta refuses everything (wrong token, template not approved…).
        if (!r.ok && results.length >= 3 && results.slice(-3).every((x) => !x.ok && x.error !== "already_today" && x.error !== "bad_phone")) break;
      }
      return json({ results, cap, sentToday: await sentToday(db, shopId) });
    }
    return json({ error: "bad_mode" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "server" }, 500);
  }
});
