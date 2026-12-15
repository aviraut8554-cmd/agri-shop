"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SYNC_TABLES, db, dropRowCache, getSetting, markRemote, nowIso, setSetting, stamp } from "./db";
import type { Role } from "./types";
import { noteUsedNumber } from "./ops";

// Public values (the publishable key is meant to be in the browser).
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://ifkxdgfciesiwkycicmy.supabase.co";
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_LVYlAFkZWukjDL3IfJIlqw_Y1U2vB_H";

let client: SupabaseClient | null = null;
/** Tests replace the cloud client with an in-memory fake. */
export function setClientForTests(c: unknown) {
  client = c as SupabaseClient;
}
export function supa(): SupabaseClient {
  if (!client) client = createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  return client;
}

export interface Membership {
  shopId: string;
  shopName: string;
  role: Role;
  displayName: string;
  email: string;
  discountLimitPct: number;
  userId: string;
  active: boolean;
  plan: string;
  trialEndsAt: string;
  paidUntil: string;
  supportAccess: boolean;
  contactNote: string;
}

/** Last day the shop can be used ("" = no end), and whether it is usable now. */
export function accessInfo(m: Membership): { endsOn: string; usable: boolean; daysLeft: number | null } {
  const plan = m.plan || "trial";
  const end = plan === "trial" ? (m.trialEndsAt || "").slice(0, 10) : m.paidUntil || "";
  const td = new Date().toISOString().slice(0, 10);
  const daysLeft = end ? Math.round((Date.parse(end) - Date.parse(td)) / 86400000) : null;
  return { endsOn: end, usable: m.active !== false && (daysLeft === null || daysLeft >= 0), daysLeft };
}

export async function amIPlatformAdmin(): Promise<boolean> {
  const { data, error } = await supa().rpc("is_platform_admin");
  return !error && data === true;
}

export async function setSupportAccess(shopId: string, on: boolean) {
  const { error } = await supa().from("shops").update({ support_access: on }).eq("id", shopId);
  if (error) throw error;
}

const MEMBER_KEY = "cloudMember";

export async function cachedMember(): Promise<Membership | null> {
  const v = await getSetting(MEMBER_KEY);
  return v ? (JSON.parse(v) as Membership) : null;
}
export async function setCachedMember(m: Membership | null) {
  await setSetting(MEMBER_KEY, m ? JSON.stringify(m) : "");
}

export async function myMemberships(): Promise<Membership[]> {
  const { data: u } = await supa().auth.getUser();
  if (!u.user) return [];
  const { data, error } = await supa()
    .from("shop_members")
    .select("shop_id, role, display_name, email, discount_limit_pct, user_id, shops(name, active, plan, trial_ends_at, paid_until, support_access, contact_note)")
    .eq("user_id", u.user.id);
  if (error) throw error;
  return (data ?? []).map((r) => {
    const shop = (Array.isArray(r.shops) ? r.shops[0] : r.shops) as { name: string; active: boolean; plan: string; trial_ends_at: string; paid_until: string | null; support_access: boolean; contact_note: string } | null;
    return {
      shopId: r.shop_id,
      shopName: shop?.name ?? "",
      role: r.role as Role,
      displayName: r.display_name || r.email,
      email: r.email,
      discountLimitPct: Number(r.discount_limit_pct),
      userId: r.user_id,
      active: shop?.active ?? true,
      plan: shop?.plan ?? "trial",
      trialEndsAt: shop?.trial_ends_at ?? "",
      paidUntil: shop?.paid_until ?? "",
      supportAccess: !!shop?.support_access,
      contactNote: shop?.contact_note ?? "",
    };
  });
}

export async function createCloudShop(id: string, name: string): Promise<void> {
  const { data: u } = await supa().auth.getUser();
  if (!u.user) throw new Error("errNotSignedIn");
  const { error } = await supa().from("shops").insert({ id, name, owner_id: u.user.id });
  if (error) throw error;
}

/* ---------------- Sync ---------------- */

type Row = Record<string, unknown> & { id: string; _dirty?: number; updatedAt?: string; at?: string };

const CHUNK = 300;

/** Number of local changes not yet in the cloud. */
/** When the oldest change still waiting for the cloud was made ("" if none). */
export async function oldestPending(): Promise<string> {
  let oldest = "";
  for (const t of SYNC_TABLES) {
    await db.table(t).filter((r: Row) => r._dirty !== 0).each((r: Row) => {
      const at = String((r as { updatedAt?: string }).updatedAt ?? "");
      if (at && (!oldest || at < oldest)) oldest = at;
    });
  }
  return oldest;
}

export async function pendingCount(): Promise<number> {
  let n = 0;
  for (const t of SYNC_TABLES) n += await db.table(t).filter((r: Row) => r._dirty !== 0).count();
  return n;
}

async function push(shopId: string): Promise<number> {
  let sent = 0;
  for (const t of SYNC_TABLES) {
    const rows = (await db.table(t).filter((r: Row) => r._dirty !== 0).toArray()) as Row[];
    for (let i = 0; i < rows.length; i += CHUNK) {
      const part = rows.slice(i, i + CHUNK);
      const payload = part.map((r) => {
        const data = { ...r };
        delete data._dirty;
        return {
          shop_id: shopId,
          table_name: t,
          id: r.id,
          data,
          deleted: !!r.deleted,
          client_updated_at: (r.updatedAt as string) || (r.at as string) || nowIso(),
        };
      });
      const { error } = await supa().from("records").upsert(payload, { onConflict: "shop_id,table_name,id" });
      if (error) {
        // A permission rule refused something (e.g. staff changing a price):
        // send row by row, and put the cloud version back for refused rows.
        if (!isRefusal(error)) throw error;
        for (const row of payload) {
          const { error: e1 } = await supa().from("records").upsert([row], { onConflict: "shop_id,table_name,id" });
          if (!e1) continue;
          if (!isRefusal(e1)) throw e1;
          await revertRow(shopId, t, row.id, e1.message);
        }
      }
      // Clear the dirty flag only if the record did not change meanwhile.
      await db.transaction("rw", db.table(t), async () => {
        markRemote();
        for (const r of part) {
          const cur = (await db.table(t).get(r.id)) as Row | undefined;
          if (cur && (cur.updatedAt ?? cur.at) === (r.updatedAt ?? r.at)) await db.table(t).update(r.id, { _dirty: 0 });
        }
      });
      sent += part.length;
    }
  }
  return sent;
}

function isRefusal(e: { code?: string; message?: string }) {
  // An ended subscription refuses every write: keep local changes and retry later.
  if (/subscription has ended/i.test(e.message ?? "")) return false;
  return e.code === "P0001" || e.code === "42501";
}

/** Replace a refused local change with the cloud copy (or park it if there is none). */
async function revertRow(shopId: string, table: string, id: string, message: string) {
  const { data } = await supa().from("records").select("data").eq("shop_id", shopId).eq("table_name", table).eq("id", id).maybeSingle();
  await db.transaction("rw", db.table(table), async () => {
    markRemote();
    if (data?.data) await db.table(table).put({ ...(data.data as Row), _dirty: 0 });
    else await db.table(table).update(id, { _dirty: 0 });
  });
  await setSetting("syncRefused", `${new Date().toISOString()} ${table}: ${message}`);
}

async function pull(shopId: string): Promise<number> {
  const key = `lastPull:${shopId}`;
  const since = (await getSetting(key)) || "1970-01-01T00:00:00Z";
  let offset = 0;
  let maxSeen = since;
  let got = 0;
  for (;;) {
    const { data, error } = await supa()
      .from("records")
      .select("table_name, id, data, server_updated_at")
      .eq("shop_id", shopId)
      .gt("server_updated_at", since)
      .order("server_updated_at", { ascending: true })
      .order("table_name", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw error;
    if (!data?.length) break;
    const byTable = new Map<string, Row[]>();
    for (const r of data) {
      if (!(SYNC_TABLES as readonly string[]).includes(r.table_name)) continue;
      const list = byTable.get(r.table_name) ?? [];
      list.push({ ...(r.data as Row), _dirty: 0 });
      byTable.set(r.table_name, list);
      if (r.server_updated_at > maxSeen) maxSeen = r.server_updated_at;
    }
    for (const r of byTable.get("sales") ?? []) await noteUsedNumber(String(r.billNo ?? ""));
    for (const r of byTable.get("returns") ?? []) if (r.creditNoteNo) await noteUsedNumber(String(r.creditNoteNo));
    for (const [t, rows] of byTable) {
      await db.transaction("rw", db.table(t), async () => {
        markRemote();
        for (const r of rows) {
          const local = (await db.table(t).get(r.id)) as Row | undefined;
          if (local && local._dirty === 1) continue; // local change wins; it is pushed next round
          await db.table(t).put(r);
        }
      });
    }
    got += data.length;
    if (data.length < 1000) break;
    offset += 1000;
  }
  // Re-read the last minute next time: rows committed late with an earlier
  // timestamp are not missed (re-applying a row is harmless).
  if (maxSeen !== since) {
    const back = new Date(new Date(maxSeen).getTime() - 60_000).toISOString();
    await setSetting(key, back > since ? back : since);
  }
  return got;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  at: string;
}

let running: Promise<SyncResult> | null = null;

/** Push local changes, then pull changes from other devices. */
export function syncNow(shopId: string): Promise<SyncResult> {
  if (running) return running;
  running = (async () => {
    try {
      const pushed = await push(shopId);
      const pulled = await pull(shopId);
      const at = nowIso();
      await setSetting("lastSync", at);
      return { pushed, pulled, at };
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Remove all shop data from this device (used when switching to another shop). */
export async function clearLocalShopData() {
  await db.transaction("rw", [...SYNC_TABLES.map((t) => db.table(t)), db.users, db.outbox, db.settings], async () => {
    for (const t of SYNC_TABLES) await db.table(t).clear();
    dropRowCache();
    await db.users.clear();
    await db.outbox.clear();
    const keys = (await db.settings.toArray()).map((s) => s.key).filter((k) => k.startsWith("lastPull:") || k.startsWith("seq:") || ["shopId", MEMBER_KEY, "deviceId", "devicePrefix", "lastSync", "currentUser"].includes(k));
    await db.settings.bulkDelete(keys);
  });
}

/** Register this device with a bill prefix no other device of the shop uses. */
export async function registerDevice(shopId: string, user: string): Promise<string> {
  const mine = await getSetting("deviceId");
  if (mine) {
    const d = await db.devices.get(mine);
    if (d && !d.deleted) {
      await setSetting("devicePrefix", d.prefix);
      return d.prefix;
    }
  }
  const used = new Set<string>();
  await db.devices.each((d) => {
    if (!d.deleted) used.add(d.prefix);
  });
  await db.sales.each((s) => used.add(s.billNo.split("/")[0]));
  let prefix = "";
  for (const c of "ABCDEFGHJKLMNPQRSTUVWXYZ") if (!used.has(c)) { prefix = c; break; }
  if (!prefix) prefix = "Z" + Math.floor(10 + Math.random() * 89);
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const name = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows PC" : "Device";
  const d = stamp(shopId, user, { name: `${name} ${prefix}`, prefix });
  await db.devices.add(d);
  await setSetting("deviceId", d.id);
  await setSetting("devicePrefix", prefix);
  return prefix;
}
