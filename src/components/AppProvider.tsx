"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CURRENT_USER_KEY, SHOP_ID_KEY, db, getSetting, setSetting, stamp } from "@/lib/db";
import { translate } from "@/lib/i18n";
import type { Lang, Role, Shop, User } from "@/lib/types";
import { INDIAN_STATES } from "@/lib/calc";
import { Button, Field, Input, Select } from "./ui";

interface AppCtx {
  shop: Shop;
  user: User;
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: string) => string;
  ctx: { shopId: string; user: string };
  can: (action: "editBills" | "settings" | "seeCost" | "payments" | "prices") => boolean;
  logout: () => void;
  online: boolean;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside provider");
  return c;
}

const PERMS: Record<Role, string[]> = {
  owner: ["editBills", "settings", "seeCost", "payments", "prices"],
  accountant: ["seeCost", "payments"],
  staff: [],
};

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [shopId, setShopId] = useState("");
  const [userId, setUserId] = useState("");
  const [lang, setLangState] = useState<Lang>("en");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    (async () => {
      setShopId(await getSetting(SHOP_ID_KEY));
      setUserId(sessionStorageGet(CURRENT_USER_KEY) || (await getSetting(CURRENT_USER_KEY)));
      setLangState(((await getSetting("lang", "en")) as Lang) || "en");
      setReady(true);
    })();
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);

  const shop = useLiveQuery(async () => (shopId ? (await db.shops.get(shopId)) ?? null : null), [shopId]);
  const user = useLiveQuery(async () => (userId ? (await db.users.get(userId)) ?? null : null), [userId]);
  const t = useCallback((k: string) => translate(lang, k), [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    setSetting("lang", l);
  }, []);

  const logout = useCallback(() => {
    setUserId("");
    setSetting(CURRENT_USER_KEY, "");
    sessionStorageSet(CURRENT_USER_KEY, "");
  }, []);

  const value = useMemo<AppCtx | null>(() => {
    if (!shop || !user) return null;
    return {
      shop,
      user,
      lang,
      setLang,
      t,
      ctx: { shopId: shop.id, user: user.name },
      can: (a) => PERMS[user.role].includes(a),
      logout,
      online,
    };
  }, [shop, user, lang, setLang, t, logout, online]);

  if (!ready) return <Splash />;
  if (!shopId || shop === null) return <Setup lang={lang} setLang={setLang} onDone={(s, u) => { setShopId(s); setUserId(u); }} />;
  if (shop === undefined || (userId && user === undefined)) return <Splash />;
  if (!userId || !user || !user.active) {
    return (
      <Login
        lang={lang}
        onLogin={(id) => {
          setUserId(id);
          setSetting(CURRENT_USER_KEY, id);
          sessionStorageSet(CURRENT_USER_KEY, id);
        }}
      />
    );
  }
  if (!value) return <Splash />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function sessionStorageGet(k: string) {
  try {
    return sessionStorage.getItem(k) ?? "";
  } catch {
    return "";
  }
}
function sessionStorageSet(k: string, v: string) {
  try {
    sessionStorage.setItem(k, v);
  } catch {}
}

function Splash() {
  return <div className="flex min-h-screen items-center justify-center text-slate-500">…</div>;
}

function LangPicker({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  return (
    <div className="flex gap-1">
      {(["en", "hi", "mr"] as Lang[]).map((l) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          className={`rounded-md px-3 py-1 text-sm ${lang === l ? "bg-emerald-700 text-white" : "bg-slate-100"}`}
        >
          {l === "en" ? "English" : l === "hi" ? "हिंदी" : "मराठी"}
        </button>
      ))}
    </div>
  );
}

function Setup({ lang, setLang, onDone }: { lang: Lang; setLang: (l: Lang) => void; onDone: (shopId: string, userId: string) => void }) {
  const t = (k: string) => translate(lang, k);
  const [f, setF] = useState({ name: "", address: "", phone: "", gstin: "", state: "Maharashtra", owner: "", pin: "" });
  const [err, setErr] = useState("");
  const submit = async () => {
    if (!f.name.trim() || !f.owner.trim() || !/^\d{4}$/.test(f.pin)) {
      setErr("Shop name, owner name and a 4-digit PIN are required");
      return;
    }
    const shopId = crypto.randomUUID();
    const shop: Shop = {
      ...stamp(shopId, f.owner, {
        name: f.name.trim(),
        address: f.address.trim(),
        phone: f.phone.trim(),
        gstin: f.gstin.trim().toUpperCase(),
        state: f.state,
        billFooter: "Goods once sold will be taken back only as per rules. Use as per label.",
        paperSize: "80mm" as const,
        billLang: lang,
      }),
      id: shopId,
    };
    const owner = stamp(shopId, f.owner, {
      name: f.owner.trim(),
      role: "owner" as const,
      pin: f.pin,
      discountLimitPct: 100,
      active: 1 as const,
    });
    await db.transaction("rw", [db.shops, db.users, db.settings], async () => {
      await db.shops.add(shop);
      await db.users.add(owner);
      await setSetting(SHOP_ID_KEY, shopId);
      await setSetting(CURRENT_USER_KEY, owner.id);
      await setSetting("devicePrefix", "A");
    });
    sessionStorageSet(CURRENT_USER_KEY, owner.id);
    onDone(shopId, owner.id);
  };
  return (
    <div className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 p-4">
      <LangPicker lang={lang} setLang={setLang} />
      <h1 className="text-2xl font-bold">{t("setupTitle")}</h1>
      <p className="text-sm text-slate-600">{t("setupHint")}</p>
      <Field label={t("name")}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={t("address")}><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("phone")}><Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t("gstin")}><Input value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} /></Field>
      </div>
      <Field label={t("state")}>
        <Select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value })}>
          {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={`${t("owner")} — ${t("name")}`}><Input value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></Field>
        <Field label={`${t("pin")} (4)`}><Input inputMode="numeric" maxLength={4} type="password" value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} /></Field>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <Button onClick={submit}>{t("start")}</Button>
    </div>
  );
}

function Login({ lang, onLogin }: { lang: Lang; onLogin: (id: string) => void }) {
  const t = (k: string) => translate(lang, k);
  const users = useLiveQuery(() => db.users.toArray(), []);
  const [sel, setSel] = useState("");
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const active = (users ?? []).filter((u) => u.active && !u.deleted);
  const go = () => {
    const u = active.find((x) => x.id === sel);
    if (u && u.pin === pin) onLogin(u.id);
    else setErr("Wrong PIN");
  };
  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-4">
      <h1 className="text-2xl font-bold">{t("login")}</h1>
      <Field label={t("name")}>
        <Select value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="">—</option>
          {active.map((u) => <option key={u.id} value={u.id}>{u.name} ({t(u.role === "staff" ? "staff" : u.role)})</option>)}
        </Select>
      </Field>
      <Field label={t("pin")}>
        <Input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} onKeyDown={(e) => e.key === "Enter" && go()} />
      </Field>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <Button onClick={go}>{t("login")}</Button>
    </div>
  );
}
