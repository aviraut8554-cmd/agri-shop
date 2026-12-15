"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { Session } from "@supabase/supabase-js";
import { SHOP_ID_KEY, db, getSetting, nowIso, setSetting, setWriteLock, stamp, today } from "@/lib/db";
import { accessMode, normalPlan, oneDeviceOnly, planIncludes, type AccessMode } from "@/lib/plans";
import { translate } from "@/lib/i18n";
import type { Lang, Role, Shop, User, Feature } from "@/lib/types";
import { INDIAN_STATES } from "@/lib/calc";
import {
  cachedMember, clearLocalShopData, createCloudShop, myMemberships, pendingCount, oldestPending,
  registerDevice, setCachedMember, supa, syncNow, type Membership, accessInfo, amIPlatformAdmin,
} from "@/lib/cloud";
import { Button, Field, Input, Select } from "./ui";
import { seedDemo } from "@/lib/demo";

export interface SyncState {
  state: "idle" | "syncing" | "error" | "offline";
  pending: number; // -1 = not counted yet
  oldestPending?: string; // when the oldest unsent change was made
  stale?: boolean; // something has waited more than a day to reach the cloud
  lastSync: string;
  error: string;
}

interface AppCtx {
  shop: Shop;
  user: User;
  member: Membership;
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: string) => string;
  ctx: { shopId: string; user: string };
  can: (action: Perm) => boolean;
  has: (f: Feature) => boolean;
  /** What the plan allows on this device today (see lib/plans). */
  access: Access;
  isAdmin: boolean;
  logout: () => void;
  online: boolean;
  sync: SyncState;
  runSync: () => void;
}

export interface Access {
  mode: AccessMode;
  reason: "" | "ended" | "offlineTooLong" | "otherDevice" | "inactive";
  plan: string;
  daysLeft: number | null;
  endsOn: string;
  mainDeviceName: string;
  /** Owner on a one-device plan: make this device the shop's device. */
  useThisDevice: () => Promise<void>;
}

const isStale = (o: string) => !!o && Date.now() - Date.parse(o) > 24 * 3600 * 1000;
async function pendingAge() {
  const o = await oldestPending();
  return { oldestPending: o, stale: isStale(o) };
}

export type Perm = "editBills" | "settings" | "seeCost" | "payments" | "prices" | "allReports" | "purchase";

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside provider");
  return c;
}

const PERMS: Record<Role, string[]> = {
  owner: ["editBills", "settings", "seeCost", "payments", "prices", "allReports", "purchase"],
  accountant: ["seeCost", "payments", "allReports", "purchase"],
  staff: ["purchase"],
};

type Phase = "loading" | "auth" | "pick" | "opening" | "ready";

let syncBusy = false;

export function AppProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [member, setMember] = useState<Membership | null>(null);
  const [lang, setLangState] = useState<Lang>("en");
  const [online, setOnline] = useState(true);
  const [sync, setSync] = useState<SyncState>({ state: "idle", pending: -1, lastSync: "", error: "" });
  const [openMsg, setOpenMsg] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const planCheckedAt = useLiveQuery(() => getSetting("planCheckedAt"), []) ?? "";
  const myDeviceId = useLiveQuery(() => getSetting("deviceId"), []) ?? "";
  const devices = useLiveQuery(() => db.devices.toArray(), []);
  const t = useCallback((k: string) => translate(lang, k), [lang]);

  // Start-up: language, saved session, cached shop membership (works offline).
  useEffect(() => {
    (async () => {
      setLangState(((await getSetting("lang", "en")) as Lang) || "en");
      const { data } = await supa().auth.getSession();
      setSession(data.session);
      const m = await cachedMember();
      const shopId = await getSetting(SHOP_ID_KEY);
      // Offline with a cached shop: open it even if the saved login cannot be refreshed now.
      if (m && shopId === m.shopId && (data.session || !navigator.onLine)) {
        setMember(m);
        setPhase("ready");
      } else if (!data.session) setPhase("auth");
      else setPhase("pick");
    })();
    const { data: sub } = supa().auth.onAuthStateChange((e, s) => {
      setSession(s);
      if (e === "SIGNED_OUT") setPhase("auth");
    });
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    return () => {
      sub.subscription.unsubscribe();
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);

  // The result carries the shop id it was read for, so a result from before the
  // member was known is never mistaken for "this shop has no record".
  const shopRead = useLiveQuery(async () => (member ? { forId: member.shopId, shop: (await db.shops.get(member.shopId)) ?? null } : null), [member]);
  const shop = shopRead && member && shopRead.forId === member.shopId ? shopRead.shop : undefined;

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    setSetting("lang", l);
  }, []);

  // Background sync: push local changes, pull other devices' changes.
  const runSync = useCallback(async () => {
    if (!member || syncBusy) return;
    if (!navigator.onLine) {
      const pending = await pendingCount();
      setSync((s) => ({ ...s, state: "offline", pending, oldestPending: "" }));
      oldestPending().then((o) => setSync((s) => ({ ...s, oldestPending: o, stale: isStale(o) })));
      return;
    }
    syncBusy = true;
    setSync((s) => ({ ...s, state: "syncing" }));
    pendingCount().then((n) => setSync((s) => (s.state === "syncing" ? { ...s, pending: n } : s)));
    try {
      const r = await syncNow(member.shopId);
      const list = await myMemberships();
      const fresh = list.find((x) => x.shopId === member.shopId);
      if (!fresh) throw new Error("errNotMember");
      await setSetting("planCheckedAt", nowIso());
      if (JSON.stringify(fresh) !== JSON.stringify(member)) {
        await setCachedMember(fresh);
        setMember(fresh);
      }
      setSync({ state: "idle", pending: await pendingCount(), ...(await pendingAge()), lastSync: r.at, error: "" });
      if (fresh.role === "owner" && accessInfo(fresh).usable) {
        import("@/lib/backup").then((b) => b.dailyCloudBackup(fresh.shopId)).catch(() => {});
      }
    } catch (e) {
      const msg = (e as Error).message || String(e);
      const network = /fetch|network|timeout/i.test(msg);
      setSync({ state: network ? "offline" : "error", pending: await pendingCount(), ...(await pendingAge()), lastSync: await getSetting("lastSync"), error: network ? "" : msg });
    } finally {
      syncBusy = false;
    }
  }, [member]);

  useEffect(() => {
    if (phase !== "ready") return;
    const first = setTimeout(runSync, 500);
    const timer = setInterval(runSync, 20_000);
    const vis = () => {
      if (document.visibilityState === "visible") runSync();
    };
    window.addEventListener("online", runSync);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", runSync);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [phase, runSync]);

  useEffect(() => {
    if (phase === "ready" && navigator.onLine) amIPlatformAdmin().then(setIsAdmin);
  }, [phase]);

  // Backup layers 1 and 2: keep browser storage, and write the daily file to the chosen folder.
  const shopName = shop?.name ?? "";
  const isOwner = member?.role === "owner";
  useEffect(() => {
    if (phase !== "ready" || !shopName) return;
    import("@/lib/backup").then(async (b) => {
      await b.keepStorage();
      if (isOwner) await b.folderBackup(shopName).catch(() => {});
    });
    const timer = setInterval(() => {
      if (isOwner) import("@/lib/backup").then((b) => b.folderBackup(shopName).catch(() => {}));
    }, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, [phase, shopName, isOwner]);

  // The shop record must exist locally (first device, or older cloud shops).
  useEffect(() => {
    if (phase === "ready" && member && member.role === "owner" && shop === null) {
      // Only create it when it is really missing (never overwrite a saved profile).
      db.shops.get(member.shopId).then((cur) => {
        if (!cur) db.shops.add(defaultShop(member.shopId, member.shopName, member.displayName, lang, "Maharashtra")).catch(() => {});
      });
    }
  }, [phase, member, shop, lang]);

  const logout = useCallback(async () => {
    const pending = await pendingCount();
    if (pending > 0 && !confirm(translate(lang, "unsyncedSignOut").replace("{n}", String(pending)))) return;
    await supa().auth.signOut();
    setMember(null);
    setPhase("auth");
  }, [lang]);

  /** Open a shop on this device: clear another shop's data, pull, register device. */
  const openShop = useCallback(
    async (m: Membership) => {
      setPhase("opening");
      try {
        const current = await getSetting(SHOP_ID_KEY);
        const localShop = current ? await db.shops.get(current) : undefined;
        if (current && current !== m.shopId && localShop) {
          const pending = await pendingCount();
          if (pending > 0 && !confirm(translate(lang, "unsyncedOtherShop").replace("{n}", String(pending)))) {
            setPhase("pick");
            return;
          }
          await clearLocalShopData();
        }
        await setSetting(SHOP_ID_KEY, m.shopId);
        setOpenMsg(translate(lang, "syncing"));
        await syncNow(m.shopId);
        await registerDevice(m.shopId, m.displayName);
        await setCachedMember(m);
        setMember(m);
        setPhase("ready");
      } catch (e) {
        alert(translate(lang, (e as Error).message));
        setPhase("pick");
      }
    },
    [lang],
  );

  const access = useMemo<Access | null>(() => {
    if (!shop || !member) return null;
    const info = accessInfo(member);
    const base = accessMode({ usable: info.usable, lastOnlineCheck: planCheckedAt, todayIso: today() });
    let reason: Access["reason"] = base.reason;
    if (member.active === false) reason = "inactive";
    // One-device plan: the shop's chosen device, else the first one registered.
    const live = (devices ?? []).filter((d) => !d.deleted).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const main = live.find((d) => d.id === shop.mainDeviceId) ?? live[0];
    if (!reason && oneDeviceOnly(member.plan) && main && myDeviceId && main.id !== myDeviceId) reason = "otherDevice";
    return {
      mode: reason ? "readOnly" : "full",
      reason,
      plan: normalPlan(member.plan),
      daysLeft: info.daysLeft,
      endsOn: info.endsOn,
      mainDeviceName: main?.name ?? "",
      useThisDevice: async () => {
        if (!myDeviceId) return;
        await db.shops.update(shop.id, { mainDeviceId: myDeviceId, updatedAt: nowIso() });
      },
    };
  }, [shop, member, planCheckedAt, devices, myDeviceId]);

  // Keep the database lock in step with the plan.
  useEffect(() => {
    setWriteLock(access && access.mode === "readOnly" ? access.reason : "");
  }, [access]);

  const value = useMemo<AppCtx | null>(() => {
    if (!shop || !member || !access) return null;
    const user: User = {
      id: member.userId,
      shopId: member.shopId,
      createdAt: "",
      updatedAt: "",
      name: member.displayName,
      role: member.role,
      pin: "",
      discountLimitPct: member.discountLimitPct,
      active: 1,
    };
    return {
      shop,
      user,
      member,
      lang,
      setLang,
      t,
      ctx: { shopId: shop.id, user: member.displayName },
      can: (a) => PERMS[member.role].includes(a) && !(a === "purchase" && member.role === "staff" && shop.staffCanPurchase === 0),
      has: (f) => planIncludes(member.plan, f) && shop.features?.[f] !== 0,
      access,
      isAdmin,
      logout,
      online,
      sync,
      runSync,
    };
  }, [shop, member, access, lang, setLang, t, logout, online, sync, runSync, isAdmin]);

  if (phase === "loading") return <Splash />;
  if (phase === "auth" || (!session && phase === "pick")) return <AuthScreen lang={lang} setLang={setLang} onDone={() => setPhase("pick")} />;
  if (phase === "pick") return <ShopPicker lang={lang} onOpen={openShop} onLogout={logout} />;
  if (phase === "opening") return <Splash text={openMsg} />;
  if (!value || !member) return <Splash />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function defaultShop(id: string, name: string, owner: string, lang: Lang, state: string): Shop {
  return {
    ...stamp(id, owner, {
      name,
      address: "",
      phone: "",
      gstin: "",
      state,
      billFooter: "Goods once sold will be taken back only as per rules. Use as per label.",
      paperSize: "80mm" as const,
      billLang: lang,
      // A new shop starts simple; the owner switches more on in Settings.
      features: { estimates: 0, orders: 0, schemes: 0, interest: 0, insights: 1, compliance: 1 },
    }),
    id,
  };
}

function Splash({ text = "…" }: { text?: string }) {
  return <div className="flex min-h-screen items-center justify-center p-6 text-center text-slate-500">{text}</div>;
}

function LangPicker({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="flex gap-1">
      {(["en", "hi", "mr"] as Lang[]).map((l) => (
        <button key={l} onClick={() => setLang(l)} className={`rounded-md px-3 py-1 text-sm ${lang === l ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
          {l === "en" ? "English" : l === "hi" ? "हिंदी" : "मराठी"}
        </button>
      ))}
    </div>
  );
}

function AuthScreen({ lang, setLang, onDone }: { lang: Lang; setLang: (l: Lang) => void; onDone: () => void }) {
  const t = (k: string) => translate(lang, k);
  const [mode, setMode] = useState<"in" | "up">("in");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setMsg("");
    if (!f.email.includes("@") || f.password.length < 6) return setMsg(t("authInvalid"));
    setBusy(true);
    try {
      if (mode === "in") {
        const { error } = await supa().auth.signInWithPassword({ email: f.email.trim(), password: f.password });
        if (error) throw error;
        onDone();
      } else {
        const { data, error } = await supa().auth.signUp({
          email: f.email.trim(),
          password: f.password,
          options: { data: { name: f.name.trim() }, emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (data.session) onDone();
        else {
          setMsg(t("checkEmail"));
          setMode("in");
        }
      }
    } catch (e) {
      setMsg(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-4">
      <LangPicker lang={lang} setLang={setLang} />
      <h1 className="text-2xl font-bold">{t("appName")}</h1>
      <div className="flex gap-2">
        <button onClick={() => setMode("in")} className={`flex-1 rounded-lg py-2 text-sm font-semibold ${mode === "in" ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>{t("signIn")}</button>
        <button onClick={() => setMode("up")} className={`flex-1 rounded-lg py-2 text-sm font-semibold ${mode === "up" ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>{t("signUp")}</button>
      </div>
      {mode === "up" && <Field label={t("name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>}
      <Field label={t("email")}><Input type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label={t("password")}>
        <Input type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} onKeyDown={(e) => e.key === "Enter" && submit()} />
      </Field>
      {msg && <p className="text-sm text-amber-700">{msg}</p>}
      <Button onClick={submit} disabled={busy}>{mode === "in" ? t("signIn") : t("signUp")}</Button>
      {mode === "in" && (
        <button
          className="text-sm text-emerald-800 underline"
          onClick={async () => {
            if (!f.email.includes("@")) return setMsg(t("enterEmail"));
            const { error } = await supa().auth.resetPasswordForEmail(f.email.trim(), { redirectTo: window.location.origin });
            setMsg(error ? t(error.message) : t("checkEmail"));
          }}
        >
          {t("forgotPassword")}
        </button>
      )}
    </div>
  );
}

function ShopPicker({ lang, onOpen, onLogout }: { lang: Lang; onOpen: (m: Membership) => void; onLogout: () => void }) {
  const t = (k: string) => translate(lang, k);
  const [list, setList] = useState<{ shops: Membership[]; err: string } | null>(null);
  const [localShop, setLocalShop] = useState<Shop | null>(null);
  const [create, setCreate] = useState(false);
  const [f, setF] = useState({ name: "", state: "Maharashtra" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [prog, setProg] = useState("");

  useEffect(() => {
    amIPlatformAdmin().then(setAdmin).catch(() => setAdmin(false));
  }, []);

  useEffect(() => {
    myMemberships()
      .then((shops) => setList({ shops, err: "" }))
      .catch((e: Error) => setList({ shops: [], err: e.message }));
    db.shops
      .toCollection()
      .first()
      .then((s) => setLocalShop(s ?? null));
  }, []);

  const shops = list?.shops ?? [];
  const linked = shops.some((s) => s.shopId === localShop?.id);

  const newShop = async (upload: boolean, demo = false) => {
    setErr("");
    setBusy(true);
    try {
      const { data } = await supa().auth.getUser();
      const meta = (data.user?.user_metadata ?? {}) as { name?: string };
      const ownerName = meta.name || data.user?.email?.split("@")[0] || "Owner";
      let shopId: string;
      if (upload && localShop) {
        shopId = localShop.id;
        await createCloudShop(shopId, localShop.name);
        await setSetting(SHOP_ID_KEY, shopId);
      } else {
        const name = demo ? "Demo Krishi Kendra" : f.name.trim();
        if (!name) throw new Error("enterShopName");
        if (localShop && !linked && !confirm(t("unsyncedOtherShop").replace("{n}", localShop.name))) {
          setBusy(false);
          return;
        }
        shopId = crypto.randomUUID();
        await createCloudShop(shopId, name);
        await clearLocalShopData();
        await db.shops.add(defaultShop(shopId, name, ownerName, lang, f.state));
        await setSetting(SHOP_ID_KEY, shopId);
        if (demo) {
          await registerDevice(shopId, ownerName);
          await seedDemo({ shopId, user: ownerName });
        }
      }
      const m = (await myMemberships()).find((x) => x.shopId === shopId);
      if (!m) throw new Error("errShopOpen");
      onOpen(m);
    } catch (e) {
      setErr(t((e as Error).message));
      setBusy(false);
    }
  };

  /** Platform admin only: a separate test shop with two years of a busy shop's data. */
  const bigShop = async () => {
    if (!confirm(t("bigShopQ"))) return;
    setErr("");
    setBusy(true);
    try {
      if ((await pendingCount()) > 0 && !confirm(t("unsyncedOtherShop").replace("{n}", String(await pendingCount())))) {
        setBusy(false);
        return;
      }
      const { data } = await supa().auth.getUser();
      const meta = (data.user?.user_metadata ?? {}) as { name?: string };
      const ownerName = meta.name || data.user?.email?.split("@")[0] || "Owner";
      const { generateBigShop, BIG_SHOP_NAME } = await import("@/lib/bigdemo");
      const shopId = crypto.randomUUID();
      await createCloudShop(shopId, BIG_SHOP_NAME);
      await clearLocalShopData();
      await setSetting(SHOP_ID_KEY, shopId);
      setProg(t("bigShopMaking"));
      await generateBigShop(shopId, today(), (m) => setProg(`${t("bigShopMaking")} ${m}`));
      await registerDevice(shopId, ownerName);
      const m = (await myMemberships()).find((x) => x.shopId === shopId);
      if (!m) throw new Error("errShopOpen");
      setProg(t("bigShopSending"));
      onOpen(m);
    } catch (e) {
      setErr(t((e as Error).message) || String(e));
      setProg("");
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-4">
      <h1 className="text-2xl font-bold">{t("chooseShop")}</h1>
      {!list && <p className="text-slate-500">…</p>}
      {list?.err && <p className="text-sm text-red-600">{t(list.err)} ({t("needInternet")})</p>}
      {shops.map((m) => (
        <button key={m.shopId} onClick={() => onOpen(m)} className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-emerald-500">
          <div className="font-semibold">{m.shopName}</div>
          <div className="text-sm text-slate-500">{t(m.role)}</div>
        </button>
      ))}
      {list && !list.err && shops.length === 0 && <p className="text-sm text-slate-600">{t("noShopYet")}</p>}
      {localShop && !linked && list && !list.err && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="mb-2">{t("uploadLocalHint").replace("{shop}", localShop.name)}</p>
          <Button disabled={busy} onClick={() => newShop(true)}>{t("uploadLocal")}</Button>
        </div>
      )}
      {create ? (
        <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <Field label={t("name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t("state")}>
            <Select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
              {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
          <Button disabled={busy} onClick={() => newShop(false)}>{t("createShop")}</Button>
        </div>
      ) : (
        list && !list.err && (
          <>
            <Button variant="secondary" onClick={() => setCreate(true)}>+ {t("createShop")}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => newShop(false, true)}>{t("createDemoShop")}</Button>
            {admin && (
              <Button id="big-shop" variant="ghost" disabled={busy} onClick={bigShop}>{t("bigShopBtn")}</Button>
            )}
          </>
        )
      )}
      {prog && <p id="big-shop-progress" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{prog}</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
      <p className="text-xs text-slate-500">{t("staffHint")}</p>
      <button className="text-sm text-slate-600 underline" onClick={onLogout}>{t("signOut")}</button>
    </div>
  );
}
