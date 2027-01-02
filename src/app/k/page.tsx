"use client";

// Kisan app: the farmer's app from his own shop, opened from a private link.
// Home is news from the shop (offers, new stock, bookings, videos); his bills and payments
// live in "My account". Reminders come as phone notifications, not as a tracker on screen.
// The link carries a long secret (after "#", so it never reaches any server log). The shop
// can also ask for a 4-digit PIN; it is checked on the server and kept on this phone.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { daysBetween, fmtDate, money } from "@/lib/calc";
import { ledgerFrom, openDocsFrom } from "@/lib/khata";
import {
  cleanRef,
  farmerAppUrl,
  farmerCropProfiles,
  saveFarmerCropProfile,
  farmerPush,
  farmerPushTest,
  loadPortal,
  PUSH_PUBLIC_KEY,
  refLooksRight,
  submitRequest,
  youtubeThumb,
  type PinReason,
  type PinShop,
  type FarmerCropProfile,
  type FarmerCropProfileInput,
  type PortalData,
  type PortalRequest,
} from "@/lib/kisan";
import { KTEXT, kt, type KKey, type KLang } from "@/lib/kisanText";
import { Icon, type IconName } from "@/components/icons";
import { upiUri } from "@/lib/ops2";
import type { Post, Sale } from "@/lib/types";
import { AUTH, Btn, Card, CART_KEY, pathShop, rs, Segs, sendError, shopColor, ShopLogo, Shot, StatusTag, store, when, type T } from "./parts";
import { CartBar, cartLines, CartPage, OrderList, orderOpen, OrderPage, PayPage, ProductPage, resetCart, ShopHome, ShopList, useCart, type ShopView } from "./Shop";

const TOKEN_KEY = "kisanToken";
const PIN_KEY = "kisanPin";
const DATA_KEY = "kisanData";
const LANG_KEY = "kisanLang";

type Tab = "home" | "book" | "account" | "pay" | "shop" | "about";
/** Where the farmer is: a tab, and inside the shop also which screen. Kept in the browser history, so "back" goes one screen back. */
interface Nav {
  tab: Tab;
  view: ShopView;
}
const START: Nav = { tab: "home", view: { v: "home" } };


function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
const isInstalled = () =>
  !!window.matchMedia?.("(display-mode: standalone)").matches ||
  !!(navigator as unknown as { standalone?: boolean }).standalone;

/** This shop's own background worker (it holds this shop's notifications). */
const workerScope = () => (pathShop() ? `/s/${pathShop()}/` : "/");
async function myWorker(): Promise<ServiceWorkerRegistration | undefined> {
  const reg = await navigator.serviceWorker.getRegistration(workerScope());
  return reg?.scope === window.location.origin + workerScope()
    ? reg
    : undefined;
}
async function readyWorker(): Promise<ServiceWorkerRegistration> {
  const reg =
    (await myWorker()) ??
    (await navigator.serviceWorker.register("/sw.js", {
      scope: workerScope(),
    }));
  for (let i = 0; !reg.active && i < 60; i++)
    await new Promise((r) => setTimeout(r, 250));
  if (!reg.active) throw new Error("worker not ready");
  return reg;
}


interface BeforeInstall extends Event {
  prompt: () => Promise<void>;
}
/** The browser may offer the install before the account has loaded: keep the offer for the install card. */
let installOffer: BeforeInstall | null = null;
let onInstallOffer: (() => void) | null = null;

/** What this app had saved before a link was opened, in case the link is another shop's. */
let savedBefore: [string, string][] = [];

/** The home-screen name and icon come from the shop (served per shop by the server). */
function useShopIdentity(shopId: string | undefined, name: string) {
  useEffect(() => {
    if (!shopId) return;
    const link = document.querySelector<HTMLLinkElement>(
      'link[rel="manifest"]',
    );
    const href = pathShop()
      ? `/s/${pathShop()}/app.webmanifest`
      : `/k/m/${encodeURIComponent(shopId)}.webmanifest`;
    if (link && link.getAttribute("href") !== href) link.href = href;
    let apple = document.querySelector<HTMLLinkElement>(
      'link[rel="apple-touch-icon"]',
    );
    if (!apple) {
      apple = document.createElement("link");
      apple.rel = "apple-touch-icon";
      document.head.appendChild(apple);
    }
    apple.href = `/k/i/${encodeURIComponent(shopId)}/192.png`;
    if (name) {
      document.title = name;
      let meta = document.querySelector<HTMLMetaElement>(
        'meta[name="apple-mobile-web-app-title"]',
      );
      if (!meta) {
        meta = document.createElement("meta");
        meta.name = "apple-mobile-web-app-title";
        document.head.appendChild(meta);
      }
      meta.content = name;
    }
  }, [shopId, name]);
}

export default function KisanApp() {
  const [token, setToken] = useState("");
  const [lang, setLang] = useState<KLang>("mr");
  const [data, setData] = useState<PortalData | null>(null);
  const [savedAt, setSavedAt] = useState("");
  const [state, setState] = useState<
    "loading" | "ok" | "bad" | "off" | "offline" | "offlineNone" | "pin"
  >("loading");
  const [offShop, setOffShop] = useState<{
    name: string;
    phone: string;
  } | null>(null);
  const [pinInfo, setPinInfo] = useState<{
    reason: PinReason;
    shop: PinShop;
    name: string;
  } | null>(null);
  const [nav, setNav] = useState<Nav>(START);
  const { tab, view } = nav;
  const { cart, setQty } = useCart();
  const [bookPostId, setBookPostId] = useState("");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const langChosen = useRef(false);

  const t = useCallback(
    (k: KKey, p?: Record<string, string | number>) => kt(lang, k, p),
    [lang],
  );

  const go = useCallback((to: Tab, next: ShopView = { v: "home" }, replace = false) => {
    const kisan: Nav = { tab: to, view: next };
    if (replace) window.history.replaceState({ kisan }, "");
    else {
      window.history.replaceState({ ...window.history.state, y: window.scrollY }, "");
      window.history.pushState({ kisan }, "");
    }
    setNav(kisan);
    window.scrollTo({ top: 0 });
  }, []);
  useEffect(() => {
    const onBack = (e: PopStateEvent) => {
      const s = e.state as { kisan?: Nav; y?: number } | null;
      setNav(s?.kisan ?? START);
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: s?.y ?? 0 })));
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  const goShop = useCallback((v: ShopView, replace?: boolean) => go("shop", v, replace), [go]);

  const load = useCallback(async (tok: string, pin: string) => {
    if (!tok) {
      setState("bad");
      return;
    }
    AUTH.token = tok;
    AUTH.pin = pin;
    try {
      const r = await loadPortal(tok, isInstalled(), pin);
      const shopId = r.ok ? r.data.shop.id : r.shop?.id;
      if (
        pathShop() &&
        shopId &&
        encodeURIComponent(shopId) !== pathShop()
      ) {
        // Another shop's link on this shop's address: leave this app as it was and open the right one.
        for (const [k, v] of savedBefore) store(k, v);
        window.location.replace(farmerAppUrl(shopId, tok));
        return;
      }
      if (!r.ok) {
        if (r.error === "pin" && r.reason) {
          // A saved PIN that no longer works (the shop set a new one): forget it and the saved copy.
          if (r.reason !== "pin_needed") store(PIN_KEY, "");
          store(DATA_KEY, "");
          setData(null);
          setPinInfo({
            reason: r.reason,
            shop: r.shop ?? { name: "", phone: "" },
            name: r.party?.name ?? "",
          });
          if (!langChosen.current && r.shop?.lang && r.shop.lang in KTEXT)
            setLang(r.shop.lang as KLang);
          setState("pin");
        } else if (r.error === "off") {
          setOffShop(r.shop ?? null);
          setState("off");
        } else setState("bad");
        return;
      }
      if (pin) store(PIN_KEY, pin);
      setPinInfo(null);
      setData(r.data);
      const at = new Date().toISOString();
      setSavedAt(at);
      store(DATA_KEY, JSON.stringify({ token: tok, at, data: r.data }));
      if (!langChosen.current && r.data.shop.app?.lang)
        setLang(r.data.shop.app.lang);
      setState("ok");
    } catch {
      // No internet (or the cloud is down): show what was saved last time.
      try {
        const saved = JSON.parse(store(DATA_KEY) || "null") as {
          token: string;
          at: string;
          data: PortalData;
        } | null;
        if (saved && saved.token === tok) {
          setData(saved.data);
          setSavedAt(saved.at);
          if (!langChosen.current && saved.data.shop.app?.lang)
            setLang(saved.data.shop.app.lang);
          setState("offline");
          return;
        }
      } catch {
        /* nothing saved */
      }
      setState("offlineNone");
    }
  }, []);

  useEffect(() => {
    // Take the secret from the link once, keep it on the phone, and clear it from the address bar.
    // (Run just after the first paint: the page is built ahead of time without these values.)
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production")
      navigator.serviceWorker
        .register("/sw.js", { scope: workerScope() })
        .catch(() => {});
    const onOffer = (e: Event) => {
      e.preventDefault();
      installOffer = e as BeforeInstall;
      onInstallOffer?.();
    };
    window.addEventListener("beforeinstallprompt", onOffer);
    const id = window.setTimeout(() => start(), 0);
    // A new link opened while the app is already open only changes the part after "#".
    const onHash = () => window.location.hash.length > 1 && start();
    window.addEventListener("hashchange", onHash);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("beforeinstallprompt", onOffer);
    };
    /** From the old shared address to the shop's own one. Stays here if the shop cannot be found out. */
    async function moveToShop(tok: string, pin: string) {
      try {
        const r = await loadPortal(tok, false, pin);
        const shopId = r.ok ? r.data.shop.id : r.shop?.id;
        if (shopId) {
          window.location.replace(farmerAppUrl(shopId, tok));
          return;
        }
      } catch {
        /* no internet: show what is saved here */
      }
      void load(tok, pin);
    }
    function start() {
      const fromHash = window.location.hash.replace(/^#/, "").trim();
      let tok = store(TOKEN_KEY);
      savedBefore = [TOKEN_KEY, PIN_KEY, DATA_KEY, CART_KEY].map((k) => [
        k,
        store(k),
      ]);
      // Old links. An app installed from the old address keeps working there, for its own account only.
      if (!pathShop() && (fromHash || tok)) {
        const next = fromHash || tok;
        if (!isInstalled() || (tok && next !== tok)) {
          setToken(next);
          void moveToShop(next, next === tok ? store(PIN_KEY) : "");
          return;
        }
      }
      if (fromHash) {
        if (fromHash !== tok) {
          // A different farmer's link on this phone: never show the old account.
          store(DATA_KEY, "");
          store(PIN_KEY, "");
          resetCart();
          setData(null);
          setState("loading");
        }
        tok = fromHash;
        store(TOKEN_KEY, tok);
        history.replaceState(null, "", window.location.pathname);
      }
      const l = store(LANG_KEY) as KLang;
      if (l && l in KTEXT) {
        langChosen.current = true;
        setLang(l);
      }
      setToken(tok);
      void load(tok, store(PIN_KEY));
    }
  }, [load]);

  const chooseLang = (l: KLang) => {
    langChosen.current = true;
    setLang(l);
    store(LANG_KEY, l);
  };

  const refresh = () => load(token, AUTH.pin);
  const logout = () => {
    store(PIN_KEY, "");
    store(DATA_KEY, "");
    setData(null);
    go("home");
    void load(token, "");
  };

  const orders = data?.requests.filter((r) => r.kind === "order") ?? [];
  const selling = !!data?.shop.app?.takeOrders;
  const pays = !!data?.shop.upiId?.trim(); // without a UPI ID orders are paid at the shop
  const lines = data && selling ? cartLines(data.stock, cart) : [];
  const color = data?.shop.app?.color || pinInfo?.shop.color || "#1f6f43";
  const title =
    data?.shop.app?.name ||
    data?.shop.name ||
    pinInfo?.shop.name ||
    offShop?.name ||
    t("myKhata");
  const logo = data?.shop.app?.logo || pinInfo?.shop.logo || "";
  useShopIdentity(
    data?.shop.id || pinInfo?.shop.id || (token ? pathShop() : ""),
    data?.shop.app?.shortName || title,
  );
  const live = (state === "ok" || state === "offline") && !!data;
  const book = (id: string) => {
    setBookPostId(id);
    go("book");
  };

  const inCart = lines.reduce((n, x) => n + cart[x.id], 0);
  const cartButton = selling && (
    <button
      id="k-cart"
      aria-label={`${t("cartTitle")}: ${inCart}`}
      onClick={() => goShop({ v: "cart" })}
      className="relative flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <svg aria-hidden width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 4h2.2l2 11.2a1.6 1.6 0 0 0 1.6 1.3h8.6a1.6 1.6 0 0 0 1.6-1.2L20.8 8H6" />
        <circle cx="9.5" cy="20" r="1.2" />
        <circle cx="17" cy="20" r="1.2" />
      </svg>
      {inCart > 0 && (
        <span className="absolute right-0 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1 text-xs font-bold text-white">
          {inCart}
        </span>
      )}
    </button>
  );
  const bellButton = (
    <button
      id="k-bell"
      aria-label={t("notifTitle")}
      onClick={() => setNotifyOpen(true)}
      className="flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <Icon name="bell" size={22} />
    </button>
  );
  const shopHead = (sub: string, right: React.ReactNode, border = true) => (
    <header className={`sticky top-0 z-20 flex h-[60px] items-center gap-2.5 bg-white pl-4 pr-2 ${border ? "border-b border-slate-200" : ""}`}>
      <button
        id="k-shop-name"
        onClick={() => go(selling ? "about" : "shop")}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <ShopLogo logo={logo} name={title} color={color} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[17px] font-bold">{title}</span>
          <span className="block truncate text-xs text-slate-600">{sub}</span>
        </span>
      </button>
      {right}
    </header>
  );
  const plainHead = (label: string, back?: () => void, right?: React.ReactNode) => (
    <header
      id="k-inner-head"
      className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-200 bg-white px-2"
    >
      {back ? (
        <button
          aria-label="Back"
          onClick={back}
          className="flex h-11 w-11 items-center justify-center rounded-full"
        >
          <Icon name="back" size={22} />
        </button>
      ) : (
        <span className="w-2" />
      )}
      <div className="min-w-0 flex-1 truncate text-[17px] font-bold">
        {label}
      </div>
      {right}
    </header>
  );
  const goBack = () => window.history.back();
  const head = () => {
    if (tab === "home")
      return shopHead(
        t("hello", { name: (data!.party.name || "").split(" ")[0] }),
        <>
          {inCart > 0 && cartButton}
          {bellButton}
        </>,
      );
    if (tab === "pay") return plainHead(t("payUdhaar"), () => go("account"));
    if (tab === "book")
      return plainHead(t(selling || orders.length ? "ordMine" : "tabBooking"));
    if (tab === "account") return plainHead(t("tabAccount"));
    if (tab === "about") return plainHead(t("aboutShop"), goBack);
    if (!selling && view.v !== "order")
      return shopHead(t("shopDetails"), bellButton);
    switch (view.v) {
      case "list":
        return plainHead(t(`cat_${view.cat}` as KKey), goBack, cartButton);
      case "product":
        return plainHead("", goBack, cartButton);
      case "cart":
        return plainHead(t("cartTitle"), goBack);
      case "pay":
        return plainHead(t("payTitle"), goBack);
      case "order":
        return plainHead(t("ordYour"), () => go("book"));
      default:
        return shopHead(t(pays ? "storeSub" : "storeSubShop"), cartButton, false);
    }
  };
  // Product, cart and payment have their own buttons at the bottom instead of the tabs.
  const ownBar = tab === "shop" && selling && ["product", "cart", "pay"].includes(view.v);
  const browsing = tab === "shop" && selling && ["home", "list"].includes(view.v);
  const shop = { data: data!, t, go: goShop, cart, setQty };
  const about = live && (
    <ShopAbout
      data={data!}
      t={t}
      lang={lang}
      onLang={chooseLang}
      onNotify={() => setNotifyOpen(true)}
      onLogout={AUTH.pin ? logout : undefined}
    />
  );

  return (
    <div
      className="min-h-screen bg-slate-100 text-slate-900"
      lang={lang}
      style={{ "--shop": shopColor(color) } as React.CSSProperties}
    >
      <div className="mx-auto flex min-h-screen max-w-md flex-col bg-slate-50 shadow-sm">
        {live
          ? head()
          : state !== "pin" && (
              <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4">
                <div className="min-w-0 flex-1 truncate text-[17px] font-bold">
                  {title}
                </div>
                <LangSelect lang={lang} onChange={chooseLang} />
              </header>
            )}

        <main className={`flex-1 px-4 pt-3 ${!live ? "pb-8" : browsing && inCart ? "pb-40" : "pb-28"}`}>
          {state === "loading" && (
            <p className="mt-16 text-center text-slate-500">{t("loading")}</p>
          )}
          {state === "bad" && <Notice text={t("linkBad")} />}
          {state === "pin" && pinInfo && (
            <PinScreen
              info={pinInfo}
              t={t}
              lang={lang}
              onLang={chooseLang}
              color={color}
              title={title}
              logo={logo}
              onPin={(p) => load(token, p)}
            />
          )}
          {state === "offlineNone" && (
            <Notice
              text={t("noInternetNone")}
              action={<Btn onClick={refresh}>{t("refresh")}</Btn>}
            />
          )}
          {state === "off" && (
            <Notice
              text={t("appOff")}
              action={
                offShop?.phone ? (
                  <a href={`tel:${offShop.phone}`}>
                    <Btn>
                      {t("callShop")} · {offShop.phone}
                    </Btn>
                  </a>
                ) : null
              }
            />
          )}
          {live && (
            <>
              {state === "offline" && (
                <div className="mb-3 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
                  <span className="flex-1">
                    {t("noInternet", { time: when(savedAt) })}
                  </span>
                  <button className="font-semibold underline" onClick={refresh}>
                    {t("refresh")}
                  </button>
                </div>
              )}
              {tab === "home" && (
                <Home
                  data={data!}
                  t={t}
                  onBook={book}
                  title={title}
                  lang={lang}
                  onOrder={(id) => goShop({ v: "order", id })}
                />
              )}
              {tab === "account" && (
                <Account
                  data={data!}
                  t={t}
                  go={go}
                  offline={state === "offline"}
                  token={token}
                  pin={AUTH.pin}
                />
              )}
              {tab === "pay" && (
                <Pay
                  data={data!}
                  t={t}
                  offline={state === "offline"}
                  onSent={refresh}
                />
              )}
              {tab === "about" && about}
              {tab === "shop" && !selling && view.v !== "order" && about}
              {tab === "shop" && view.v === "order" && (
                <OrderPage
                  key={view.id}
                  id={view.id}
                  data={data!}
                  t={t}
                  go={goShop}
                  offline={state === "offline"}
                  onSent={refresh}
                  notify={<NotifyCard t={t} lang={lang} />}
                />
              )}
              {tab === "shop" && selling && (
                <>
                  {view.v === "home" && (
                    <ShopHome {...shop} onAbout={() => go("about")} />
                  )}
                  {view.v === "list" && (
                    <ShopList key={view.cat} {...shop} cat={view.cat} />
                  )}
                  {view.v === "product" && (
                    <ProductPage {...shop} id={view.id} pays={pays} />
                  )}
                  {view.v === "cart" && (
                    <CartPage
                      {...shop}
                      pays={pays}
                      offline={state === "offline"}
                      onSent={refresh}
                    />
                  )}
                  {view.v === "pay" && (
                    <PayPage
                      key={view.id}
                      {...shop}
                      id={view.id}
                      amount={view.amount}
                      offline={state === "offline"}
                      onSent={refresh}
                    />
                  )}
                </>
              )}
              {tab === "book" && (
                <MyOrders
                  key={bookPostId}
                  orders={orders}
                  selling={selling}
                  data={data!}
                  t={t}
                  offline={state === "offline"}
                  postId={bookPostId}
                  setPostId={setBookPostId}
                  onSent={refresh}
                  onOrder={goShop}
                />
              )}
              {state === "ok" && !ownBar && (
                <p className="mt-6 text-center text-xs text-slate-400">
                  {t("updatedAt", { time: when(savedAt) })} ·{" "}
                  <button className="underline" onClick={refresh}>
                    {t("refresh")}
                  </button>
                </p>
              )}
            </>
          )}
        </main>

        {live && browsing && (
          <CartBar lines={lines} cart={cart} t={t} go={goShop} />
        )}
        {live && !ownBar && (
          <nav className="fixed bottom-0 left-1/2 z-20 grid w-full max-w-md -translate-x-1/2 grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
            {(
              (selling
                ? [
                    ["home", "home", t("tabHome")],
                    ["shop", "store", t("tabShop")],
                    ["book", "box", t("ordMine")],
                    ["account", "receipt", t("tabAccount")],
                  ]
                : [
                    ["home", "home", t("tabHome")],
                    [
                      "book",
                      orders.length ? "box" : "calendar",
                      t(orders.length ? "ordMine" : "tabBooking"),
                    ],
                    ["account", "receipt", t("tabAccount")],
                    ["shop", "store", t("tabShop")],
                  ]) as [Tab, IconName, string][]
            ).map(([id, icon, label]) => {
              // An opened order belongs to "My orders".
              const here = tab === "shop" && view.v === "order" ? "book" : tab;
              const on = here === id || (id === "account" && tab === "pay");
              return (
                <button
                  key={id}
                  id={`k-tab-${id}`}
                  onClick={() => go(id)}
                  className={`flex min-h-[60px] flex-col items-center justify-center gap-1 text-xs font-semibold ${on ? "" : "text-slate-600"}`}
                  style={on ? { color: "var(--shop)" } : undefined}
                >
                  <Icon name={icon} size={22} />
                  {label}
                </button>
              );
            })}
          </nav>
        )}
        {notifyOpen && live && (
          <NotifySheet t={t} lang={lang} onClose={() => setNotifyOpen(false)} />
        )}
      </div>
    </div>
  );
}



/* ---------------- Small parts ---------------- */


function Notice({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="mt-10 rounded-2xl bg-slate-50 p-5 text-center ring-1 ring-slate-200">
      <p className="text-base">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}





function LangSelect({
  lang,
  onChange,
}: {
  lang: KLang;
  onChange: (l: KLang) => void;
}) {
  return (
    <select
      aria-label="Language"
      value={lang}
      onChange={(e) => onChange(e.target.value as KLang)}
      className="rounded-[10px] border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-700 outline-none"
    >
      <option value="mr">मराठी</option>
      <option value="hi">हिंदी</option>
      <option value="en">English</option>
    </select>
  );
}


/* ---------------- PIN ---------------- */

function PinScreen({
  info,
  t,
  lang,
  onLang,
  color,
  title,
  logo,
  onPin,
}: {
  info: { reason: PinReason; shop: PinShop; name: string };
  t: T;
  lang: KLang;
  onLang: (l: KLang) => void;
  color: string;
  title: string;
  logo: string;
  onPin: (pin: string) => Promise<void>;
}) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const blocked = info.reason === "pin_locked" || info.reason === "pin_not_set";
  const msg =
    info.reason === "pin_wrong"
      ? t("pinWrong")
      : info.reason === "pin_locked"
        ? t("pinLocked")
        : info.reason === "pin_not_set"
          ? t("pinNotSet")
          : t("pinEnter");
  const go = async () => {
    if (!/^\d{4}$/.test(pin)) return;
    setBusy(true);
    try {
      await onPin(pin);
    } finally {
      setBusy(false);
      setPin("");
    }
  };
  return (
    <div className="flex flex-col items-center pt-6 text-center">
      <ShopLogo logo={logo} name={title} color={color} size={72} />
      <div className="mt-3 text-[21px] font-bold">{title}</div>
      <div className="text-sm text-slate-500">
        {info.name ? t("hello", { name: info.name }) : ""}
      </div>
      <p
        id="k-pin-msg"
        className={`mt-4 text-[15px] ${info.reason === "pin_wrong" || blocked ? "font-semibold text-red-700" : "text-slate-600"}`}
      >
        {msg}
      </p>
      {!blocked && (
        <>
          <label
            className="relative mt-4 block w-full"
            onClick={() => input.current?.focus()}
          >
            <span className="sr-only">{t("pinTitle")}</span>
            <input
              ref={input}
              id="k-pin"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              value={pin}
              autoFocus
              onChange={(e) =>
                setPin(e.target.value.replace(/\D/g, "").slice(0, 4))
              }
              onKeyDown={(e) => e.key === "Enter" && go()}
              className="absolute inset-0 h-full w-full opacity-0"
            />
            <span className="grid grid-cols-4 gap-2.5" aria-hidden>
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`flex h-14 items-center justify-center rounded-[12px] bg-white text-2xl font-bold ${i === pin.length ? "border-2" : "border border-slate-300"}`}
                  style={i === pin.length ? { borderColor: color } : undefined}
                >
                  {i < pin.length ? "•" : ""}
                </span>
              ))}
            </span>
          </label>
          <div className="mt-4 w-full">
            <Btn onClick={go} disabled={busy || pin.length !== 4}>
              <span className="inline-flex items-center gap-2">
                <Icon name="lock" size={18} />
                {busy ? "…" : t("pinLogin")}
              </span>
            </Btn>
          </div>
        </>
      )}
      <p className="mt-4 text-[13px] text-slate-500">{t("pinForgot")}</p>
      {info.shop.phone && (
        <a href={`tel:${info.shop.phone}`} className="mt-3 w-full">
          <Btn kind="light">
            <span className="inline-flex items-center gap-2">
              <Icon name="phone" size={18} />
              {t("callShop")}
            </span>
          </Btn>
        </a>
      )}
      <div className="mt-5">
        <LangSelect lang={lang} onChange={onLang} />
      </div>
    </div>
  );
}

/* ---------------- Notifications ---------------- */

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type PushState = "checking" | "unsupported" | "ios" | "blocked" | "off" | "on";

function usePush(lang: KLang) {
  const [state, setState] = useState<PushState>("checking");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone =
        window.matchMedia?.("(display-mode: standalone)").matches ||
        (navigator as unknown as { standalone?: boolean }).standalone;
      if (
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        if (live) setState(ios && !standalone ? "ios" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        if (live) setState("blocked");
        return;
      }
      const reg = await myWorker();
      const sub = await reg?.pushManager.getSubscription();
      if (live)
        setState(sub && Notification.permission === "granted" ? "on" : "off");
    })().catch(() => live && setState("unsupported"));
    return () => {
      live = false;
    };
  }, []);
  // Keep the server's language for this phone in step with the app's.
  useEffect(() => {
    if (state !== "on") return;
    myWorker()
      .then((reg) => reg?.pushManager.getSubscription())
      .then(
        (sub) =>
          sub && farmerPush(AUTH.token, AUTH.pin, sub.toJSON(), true, lang),
      )
      .catch(() => undefined);
  }, [state, lang]);
  const enable = async () => {
    setBusy(true);
    setErr("");
    let stage: "worker" | "subscribe" | "save" = "worker";
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setState(perm === "denied" ? "blocked" : "off");
        return;
      }
      // The background worker shows the notifications; start it if the phone has not yet.
      const reg = await readyWorker();
      stage = "subscribe";
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: b64ToBytes(PUSH_PUBLIC_KEY),
        }));
      stage = "save";
      await farmerPush(AUTH.token, AUTH.pin, sub.toJSON(), true, lang);
      setState("on");
    } catch (e) {
      const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      setErr(`${stage}|${why.slice(0, 120)}`);
    } finally {
      setBusy(false);
    }
  };
  const disable = async () => {
    setBusy(true);
    try {
      const reg = await myWorker();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await farmerPush(AUTH.token, AUTH.pin, sub.toJSON(), false, lang).catch(
          () => undefined,
        );
        await sub.unsubscribe();
      }
      setState("off");
    } finally {
      setBusy(false);
    }
  };
  return { state, busy, err, enable, disable };
}

/** What went wrong when turning notifications on, in plain words, with the phone's own reason in small text. */
function PushError({ err, t }: { err: string; t: T }) {
  if (!err) return null;
  const [stage, why] = err.split("|");
  const key: KKey =
    stage === "worker"
      ? "notifErrWorker"
      : stage === "subscribe"
        ? "notifErrBrowser"
        : navigator.onLine
          ? "notifErrSave"
          : "notifErrOffline";
  return (
    <p className="mt-2 text-sm text-red-700">
      {t(key)}
      <span className="mt-0.5 block text-xs text-slate-500">{why}</span>
    </p>
  );
}

function NotifySheet({
  t,
  lang,
  onClose,
}: {
  t: T;
  lang: KLang;
  onClose: () => void;
}) {
  const p = usePush(lang);
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        id="k-notify"
        className="w-full max-w-md rounded-t-2xl bg-white p-5 pb-[max(20px,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{t("notifTitle")}</h2>
          <button
            onClick={onClose}
            className="rounded-lg px-3 py-1 text-sm font-semibold ring-1 ring-slate-300"
          >
            {t("close")}
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-600">{t("notifBody")}</p>
        <div className="mt-4">
          <PushControl p={p} t={t} />
        </div>
      </div>
    </div>
  );
}

/** Two checks: the phone shows one itself, then the server sends one. Tells where notifications stop. */
function PushTests({ t }: { t: T }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const local = async () => {
    setMsg("");
    try {
      const reg = await myWorker();
      if (!reg) return setMsg(t("testNoWorker"));
      await reg.showNotification(t("testLocalTitle"), {
        body: t("testLocalBody"),
        icon: "/k/icon-192.png",
        badge: "/k/badge-96.png",
        tag: "local-test",
      });
      setMsg(t("testLocalDone"));
    } catch {
      setMsg(t("testLocalFail"));
    }
  };
  const server = async () => {
    setBusy(true);
    setMsg("");
    try {
      const reg = await myWorker();
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return setMsg(t("testNoSub"));
      const r = await farmerPushTest(AUTH.token, AUTH.pin, sub.endpoint);
      setMsg(
        r.ok
          ? t("testServerSent")
          : r.status === "wait"
            ? t("testWait")
            : t("testServerFail", { code: r.status }),
      );
    } catch {
      setMsg(t("notifErr"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 border-t border-slate-100 pt-3">
      <div className="text-sm font-semibold">{t("testTitle")}</div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          id="k-test-local"
          onClick={local}
          className="h-11 rounded-[10px] border border-slate-300 text-sm font-semibold"
        >
          {t("testLocal")}
        </button>
        <button
          id="k-test-server"
          onClick={server}
          disabled={busy}
          className="h-11 rounded-[10px] border border-slate-300 text-sm font-semibold disabled:opacity-50"
        >
          {busy ? "…" : t("testServer")}
        </button>
      </div>
      {msg && (
        <p id="k-test-msg" className="mt-2 text-sm text-slate-700">
          {msg}
        </p>
      )}
    </div>
  );
}

function PushControl({ p, t }: { p: ReturnType<typeof usePush>; t: T }) {
  if (p.state === "checking") return null;
  if (p.state === "unsupported")
    return <p className="text-sm text-slate-600">{t("notifNoSupport")}</p>;
  if (p.state === "ios")
    return <p className="text-sm text-slate-600">{t("notifIosInstall")}</p>;
  if (p.state === "blocked")
    return <p className="text-sm text-slate-600">{t("notifBlocked")}</p>;
  if (p.state === "on")
    return (
      <>
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <Icon name="check" size={18} stroke={2.6} />
          </span>
          <span className="flex-1 text-[15px] font-semibold">
            {t("notifOn")}
          </span>
          <button
            onClick={p.disable}
            disabled={p.busy}
            className="rounded-[10px] px-3 py-2 text-sm font-semibold ring-1 ring-slate-300"
          >
            {t("notifOffBtn")}
          </button>
        </div>
        <PushTests t={t} />
      </>
    );
  return (
    <div>
      <Btn onClick={p.enable} disabled={p.busy}>
        <span className="inline-flex items-center gap-2">
          <Icon name="bell" size={18} />
          {p.busy ? "…" : t("notifAllow")}
        </span>
      </Btn>
      <PushError err={p.err} t={t} />
    </div>
  );
}

/** A small card on Home asking once for notifications; hidden for a month after "Not now". */
function NotifyCard({ t, lang }: { t: T; lang: KLang }) {
  const p = usePush(lang);
  const [later, setLater] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(
      () =>
        setLater(
          Date.now() - Number(store("kisanNotifyLater") || 0) < 30 * 86400000,
        ),
      0,
    );
    return () => window.clearTimeout(id);
  }, []);
  if (later || p.state !== "off") return null;
  return (
    <Card>
      <div className="flex gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <Icon name="bell" size={20} />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-bold">{t("notifCardTitle")}</div>
          <p className="text-[13px] text-slate-500">{t("notifCardBody")}</p>
        </div>
      </div>
      <PushError err={p.err} t={t} />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Btn onClick={p.enable} disabled={p.busy}>
          {p.busy ? "…" : t("notifAllowShort")}
        </Btn>
        <Btn
          kind="light"
          onClick={() => {
            store("kisanNotifyLater", String(Date.now()));
            setLater(true);
          }}
        >
          {t("notNow")}
        </Btn>
      </div>
    </Card>
  );
}

/* ---------------- Khata maths (same as the shop's) ---------------- */

function useKhata(data: PortalData) {
  return useMemo(() => {
    const party = data.party;
    const d = {
      payments: data.payments,
      sales: data.sales,
      purchases: [],
      returns: data.returns,
      adjustments: data.adjustments,
    };
    const { rows, balance } = ledgerFrom(party, d);
    const docs = openDocsFrom(party, d);
    const td = todayLocal();
    const open = docs.filter((x) => x.due > 0.004);
    const overdue = open
      .filter((x) => x.dueDate < td)
      .reduce((s, x) => s + x.due, 0);
    const next =
      open
        .map((x) => x.dueDate)
        .filter((x) => x >= td)
        .sort()[0] ?? "";
    const waiting = data.requests
      .filter((r) => r.kind === "payment" && r.status === "new")
      .reduce((s, r) => s + r.amount, 0);
    return {
      rows,
      balance,
      docs,
      open,
      overdue: Math.round(overdue * 100) / 100,
      next,
      waiting,
    };
  }, [data]);
}

function itemsLine(s: Sale | undefined): string {
  if (!s) return "";
  const names = s.items.map(
    (i) => `${i.name}${i.qty !== 1 ? ` ×${i.qty}` : ""}`,
  );
  return (
    names.slice(0, 3).join(", ") +
    (names.length > 3 ? ` +${names.length - 3}` : "")
  );
}

function kindLabel(t: T, kind: string): string {
  const m: Record<string, KKey> = {
    sale: "billDetail",
    paid_at_bill: "paidAtBill",
    payment: "payment",
    return: "returned",
    refund: "refund",
    opening: "oldBalance",
    interest: "interest",
    discount: "discount",
    writeoff: "writeoff",
    scheme: "scheme",
    other: "other",
  };
  return t(m[kind] ?? "other");
}

function shortNo(no: string): string {
  const m = no.match(/(\d+)$/);
  return m ? m[1] : no;
}

function ago(t: T, iso: string): string {
  const d = (iso || "").slice(0, 10);
  if (!d) return "";
  const n = daysBetween(d, todayLocal());
  if (n <= 0) return t("today");
  if (n === 1) return t("yesterday");
  return t("daysAgo", { n });
}

/* ---------------- Home: only news from the shop ---------------- */

const KIND_LOOK: Record<
  string,
  { icon: IconName; circle: string; text: string; label: KKey }
> = {
  booking: {
    icon: "calendar",
    circle: "bg-emerald-100 text-emerald-700",
    text: "text-emerald-700",
    label: "k_booking",
  },
  banner: {
    icon: "box",
    circle: "bg-emerald-100 text-emerald-700",
    text: "text-emerald-700",
    label: "k_banner",
  },
  notice: {
    icon: "store",
    circle: "bg-slate-100 text-slate-700",
    text: "text-slate-700",
    label: "k_notice",
  },
  offer: {
    icon: "tag",
    circle: "bg-amber-50 text-amber-800",
    text: "text-amber-800",
    label: "k_offer",
  },
  video: {
    icon: "play",
    circle: "bg-sky-50 text-sky-800",
    text: "text-sky-800",
    label: "k_video",
  },
};

function Home({
  data,
  t,
  onBook,
  title,
  lang,
  onOrder,
}: {
  data: PortalData;
  t: T;
  onBook: (id: string) => void;
  title: string;
  lang: KLang;
  onOrder: (id: string) => void;
}) {
  const posts = data.posts;
  // Orders that need the farmer: ready to pick up, or the shop could not find his payment.
  const mine = data.requests.filter(
    (r) =>
      r.kind === "order" && (r.status === "ready" || r.status === "not_received"),
  );
  // Big cards on top: offers first, then banners with a picture.
  const hero = posts
    .filter((p) => p.kind === "offer" || (p.kind === "banner" && p.image))
    .slice(0, 4);
  const heroIds = new Set(hero.map((p) => p.id));
  const news = posts.filter((p) => p.kind !== "video" && !heroIds.has(p.id));
  const videos = posts.filter((p) => p.kind === "video" && p.link);
  const color = data.shop.app?.color || "#1f6f43";
  // Opened from the home screen: ask for notifications first (a phone only asks after a tap, never on install).
  const installed =
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(display-mode: standalone)").matches;
  return (
    <div className="flex flex-col gap-3.5">
      {mine.map((r) => {
        const ready = r.status === "ready";
        return (
          <button
            key={r.id}
            id={ready ? "k-order-ready" : "k-order-problem"}
            onClick={() => onOrder(r.id)}
            className={`flex w-full items-center gap-3 rounded-[14px] border p-3.5 text-left ${ready ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}
          >
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${ready ? "bg-emerald-700" : "bg-red-700"}`}
            >
              <Icon name="box" size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-bold leading-snug">
                {t(ready ? "ordReadyTitle" : "ohNotFound")}
              </span>
              <span className="block truncate text-[13px] text-slate-600">
                {ready && r.code
                  ? t("orderCode", { code: r.code })
                  : r.item}
              </span>
            </span>
          </button>
        );
      })}
      {installed && <NotifyCard t={t} lang={lang} />}
      {hero.length > 0 && (
        <Hero posts={hero} t={t} color={color} onBook={onBook} />
      )}
      {news.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="text-base font-bold">{t("newAtShop")}</h2>
          {news.map((p) => (
            <PostCard key={p.id} p={p} t={t} onBook={onBook} />
          ))}
        </section>
      )}
      {videos.length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-bold">{t("videosFromShop")}</h2>
          <div className="-mx-4 flex snap-x scroll-px-4 gap-2.5 overflow-x-auto px-4 pb-1">
            {videos.map((p) => (
              <VideoTile key={p.id} p={p} t={t} />
            ))}
          </div>
        </section>
      )}
      {posts.length === 0 && (
        <Card className="text-center">
          <p className="text-[15px] text-slate-600">{t("nothingShared")}</p>
          {data.shop.phone && (
            <a href={`tel:${data.shop.phone}`} className="mt-3 block">
              <Btn kind="light">
                <span className="inline-flex items-center gap-2">
                  <Icon name="phone" size={18} />
                  {t("callShop")}
                </span>
              </Btn>
            </a>
          )}
        </Card>
      )}
      {!installed && <NotifyCard t={t} lang={lang} />}
      <InstallCard t={t} name={title} />
    </div>
  );
}

function Hero({
  posts,
  t,
  color,
  onBook,
}: {
  posts: Post[];
  t: T;
  color: string;
  onBook: (id: string) => void;
}) {
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const onScroll = () => {
    const el = box.current;
    if (el) setAt(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
  };
  return (
    <div>
      <div
        ref={box}
        onScroll={onScroll}
        className="flex snap-x snap-mandatory overflow-x-auto rounded-[16px]"
        style={{ scrollbarWidth: "none" }}
      >
        {posts.map((p) => (
          <div
            key={p.id}
            id={`k-hero-${p.id}`}
            className="relative flex min-h-[150px] w-full shrink-0 snap-start flex-col justify-end overflow-hidden rounded-[16px] p-[18px] text-white"
            style={{
              background: p.image
                ? "#1b2a22"
                : `linear-gradient(135deg, ${color}, ${color}cc)`,
            }}
          >
            {p.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={p.image}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            {p.image && (
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />
            )}
            <div className="relative">
              <div className="text-[11px] font-bold uppercase tracking-wide opacity-90">
                {t(KIND_LOOK[p.kind]?.label ?? "k_offer")}
                {p.till ? ` · ${t("till", { date: fmtDate(p.till) })}` : ""}
              </div>
              <div className="mt-1 text-[20px] font-bold leading-tight">
                {p.title}
              </div>
              {p.body && (
                <div className="mt-1 line-clamp-2 text-[13px] opacity-90">
                  {p.body}
                </div>
              )}
              {p.link && (
                <a
                  href={p.link}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-block text-sm font-bold underline"
                >
                  {t("openLink")}
                </a>
              )}
              {p.kind === "booking" && (
                <button
                  onClick={() => onBook(p.id)}
                  className="mt-2 text-sm font-bold underline"
                >
                  {t("bookNow")}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {posts.length > 1 && (
        <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
          {posts.map((p, i) => (
            <span
              key={p.id}
              className={`h-1.5 rounded-full ${i === at ? "w-4" : "w-1.5 bg-slate-300"}`}
              style={i === at ? { background: color } : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function VideoTile({ p, t }: { p: Post; t: T }) {
  const thumb = p.image || youtubeThumb(p.link);
  return (
    <a
      href={p.link}
      target="_blank"
      rel="noreferrer"
      className="w-[200px] shrink-0 snap-start"
    >
      <div className="relative flex h-[112px] items-center justify-center overflow-hidden rounded-[12px] bg-slate-800 text-white">
        {thumb && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={thumb}
            alt=""
            className="absolute inset-0 h-full w-full object-cover opacity-85"
            onError={(e) =>
              ((e.target as HTMLImageElement).style.display = "none")
            }
          />
        )}
        <span className="relative flex h-10 w-10 items-center justify-center rounded-full bg-black/45">
          <Icon name="play" size={20} />
        </span>
      </div>
      <div className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug">
        {p.title}
      </div>
      <div className="text-[11px] text-slate-500">
        {/instagram/i.test(p.link)
          ? "Instagram"
          : /youtu/i.test(p.link)
            ? "YouTube"
            : t("openLink")}{" "}
        · {ago(t, p.createdAt)}
      </div>
    </a>
  );
}

/* ---------------- Install ---------------- */

function InstallCard({ t, name }: { t: T; name: string }) {
  const [evt, setEvt] = useState<BeforeInstall | null>(null);
  const [hidden, setHidden] = useState(true);
  const [help, setHelp] = useState("");
  useEffect(() => {
    const later = Number(store("kisanInstallLater") || 0);
    if (isInstalled() || Date.now() - later < 7 * 86400000) return;
    onInstallOffer = () => setEvt(installOffer);
    const timer = window.setTimeout(() => {
      setEvt(installOffer);
      setHidden(false);
    }, 0);
    return () => {
      onInstallOffer = null;
      window.clearTimeout(timer);
    };
  }, []);
  if (hidden) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const install = async () => {
    if (evt) {
      await evt.prompt();
      installOffer = null; // an offer works only once
      setHidden(true);
    } else setHelp(ios ? t("installIos") : t("installManual"));
  };
  return (
    <Card>
      <div className="flex gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] bg-emerald-700 text-white">
          <Icon name="leaf" size={24} />
        </span>
        <div className="min-w-0">
          <div className="text-[16px] font-bold leading-snug">
            {t("installTitle2", { name })}
          </div>
          <p className="text-[13px] text-slate-500">{t("installBody2")}</p>
        </div>
      </div>
      {help && (
        <p className="mt-2 rounded-[10px] bg-slate-50 p-2 text-sm">{help}</p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Btn onClick={install}>{t("installBtn")}</Btn>
        <Btn
          kind="light"
          onClick={() => {
            store("kisanInstallLater", String(Date.now()));
            setHidden(true);
          }}
        >
          {t("notNow")}
        </Btn>
      </div>
    </Card>
  );
}

/* ---------------- My account: balance, bills, payments ---------------- */

function Account({
  data,
  t,
  go,
  offline,
  token,
  pin,
}: {
  data: PortalData;
  t: T;
  go: (t: Tab) => void;
  offline: boolean;
  token: string;
  pin: string;
}) {
  const k = useKhata(data);
  const [seg, setSeg] = useState<"bills" | "pay">("bills");
  const [open, setOpen] = useState<Sale | null>(null);
  const [pdfSale, setPdfSale] = useState<Sale | null>(null);
  const [busy, setBusy] = useState("");
  const docById = new Map(k.docs.map((d) => [d.docId, d]));
  const sales = data.sales
    .filter((s) => s.status === "active")
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo),
    );
  const pays = data.payments
    .filter((p) => p.direction === "in")
    .sort((a, b) => b.date.localeCompare(a.date));
  const opening = k.open.find((d) => d.docId.startsWith("opening:"));
  const others = k.open.filter(
    (d) =>
      !d.docId.startsWith("opening:") &&
      !data.sales.some((s) => s.id === d.docId),
  );
  /** Bill or statement as a PDF, made on the phone from an off-screen copy. */
  const makePdf = async (id: string, name: string) => {
    setBusy(id);
    try {
      await new Promise((r) => setTimeout(r, 80));
      const el = document.getElementById(id);
      if (!el) return;
      const { elementToPdf, shareOrDownload } = await import("@/lib/pdf");
      const blob = await elementToPdf(el, { widthMm: 148 });
      await shareOrDownload(
        blob,
        name,
        `${data.shop.name} · ${data.party.name}`,
      );
    } finally {
      setBusy("");
      setPdfSale(null);
    }
  };
  const billPdf = (s: Sale) => {
    setPdfSale(s);
    void makePdf("k-bill-pdf", `bill-${s.billNo.replace(/\W+/g, "-")}.pdf`);
  };
  const owed = k.balance > 0.004;
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div id="k-balance">
          {owed ? (
            <>
              <div className="text-[13px] text-slate-500">
                {t("balanceWithShop")}
              </div>
              <div className="text-[28px] font-bold leading-tight">
                {rs(k.balance)}
              </div>
              <div className="text-[13px] text-slate-500">
                {[
                  t("billsCount", { n: k.open.length }),
                  k.next ? t("nextDate", { date: fmtDate(k.next) }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </>
          ) : k.balance < -0.004 ? (
            <>
              <div className="text-[13px] text-slate-500">
                {t("advanceWithShop")}
              </div>
              <div className="text-[28px] font-bold leading-tight">
                {rs(-k.balance)}
              </div>
            </>
          ) : (
            <div className="py-1 text-[17px] font-bold">{t("noUdhaar")}</div>
          )}
        </div>
        {k.waiting > 0 && (
          <div className="mt-2 rounded-[10px] bg-slate-50 px-3 py-2 text-sm text-slate-700">
            {t("waitingConfirm", { amt: rs(k.waiting) })}
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-2">
          {owed && data.shop.upiId ? (
            <button
              id="k-pay"
              onClick={() => go("pay")}
              disabled={offline}
              className="h-11 rounded-[10px] border border-slate-300 bg-white text-[15px] font-semibold disabled:opacity-50"
            >
              {t("payByUpi")}
            </button>
          ) : (
            <span />
          )}
          <button
            id="k-statement-btn"
            onClick={() =>
              makePdf(
                "k-statement",
                `khata-${data.party.name.replace(/\W+/g, "-")}.pdf`,
              )
            }
            disabled={!!busy}
            className="flex h-11 items-center justify-center gap-2 rounded-[10px] border border-slate-300 bg-white text-[15px] font-semibold disabled:opacity-50"
          >
            <Icon name="receipt" size={18} />{" "}
            {busy === "k-statement" ? "…" : t("statement")}
          </button>
        </div>
        {owed && !data.shop.upiId && (
          <p className="mt-2 text-sm text-slate-600">{t("payAtShop")}</p>
        )}
      </Card>

      <FarmerCropProfiles token={token} pin={pin} offline={offline} />
      <Segs
        value={seg}
        onChange={setSeg}
        items={[
          ["bills", t("bills")],
          ["pay", t("payments")],
        ]}
      />

      {seg === "bills" &&
        (sales.length === 0 && !opening && others.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <Card className="px-4 py-1">
            {sales.map((s) => {
              const d = docById.get(s.id);
              const left = d && d.due > 0.004 ? d.due : 0;
              return (
                <button
                  key={s.id}
                  onClick={() => setOpen(s)}
                  className="flex w-full items-center gap-3 border-b border-slate-100 py-3 text-left last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">
                      {t("billNo", { no: shortNo(s.billNo) })} · {itemsLine(s)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {fmtDate(s.date)}
                      {d && d.paid > 0 && left > 0
                        ? ` · ${t("paidPart", { amt: rs(d.paid) })}`
                        : ""}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[15px] font-bold">
                      {rs(left || s.total)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {left
                        ? t("dateOn", { date: fmtDate(d!.dueDate) })
                        : t("paid")}
                    </div>
                  </div>
                </button>
              );
            })}
            {[...(opening ? [opening] : []), ...others].map((d) => (
              <div
                key={d.docId}
                className="flex items-center gap-3 border-b border-slate-100 py-3 last:border-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">
                    {d.docId.startsWith("opening:")
                      ? t("oldBalance")
                      : kindLabel(t, d.no)}
                  </div>
                  <div className="text-xs text-slate-500">
                    {fmtDate(d.date)}
                  </div>
                </div>
                <div className="text-[15px] font-bold">{rs(d.due)}</div>
              </div>
            ))}
            <div className="py-2.5 text-center text-[13px] text-slate-500">
              {t("tapBill")}
            </div>
          </Card>
        ))}

      {seg === "pay" &&
        (pays.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <Card className="py-1">
            {pays.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0"
              >
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[13px] font-bold text-emerald-700">
                  ₹
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">
                    {t("payment")} · {p.mode.toUpperCase()}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {fmtDate(p.date)}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </div>
                </div>
                <div className="text-[15px] font-bold">{rs(p.amount)}</div>
              </div>
            ))}
          </Card>
        ))}
      <p className="px-2 text-center text-xs leading-relaxed text-slate-500">
        {t("onlyYou")}
      </p>

      {open && (
        <BillSheet
          sale={open}
          t={t}
          onClose={() => setOpen(null)}
          onPdf={() => billPdf(open)}
          busy={!!busy}
        />
      )}
      {/* Off-screen copies used only to make the PDFs. */}
      <div
        className="pointer-events-none fixed -left-[2000px] top-0 w-[560px] bg-white text-slate-900"
        aria-hidden
      >
        {pdfSale && (
          <BillPrint id="k-bill-pdf" sale={pdfSale} data={data} t={t} />
        )}
        {busy === "k-statement" && (
          <StatementPrint id="k-statement" data={data} t={t} />
        )}
      </div>
    </div>
  );
}

function FarmerCropProfiles({ token, pin, offline }: { token: string; pin: string; offline: boolean }) {
  const emptyForm = (): FarmerCropProfileInput => ({
    season: "Kharif 2027",
    cropName: "",
    variety: "",
    acreage: 0,
    sowingDate: todayLocal(),
    irrigation: "",
    soilType: "",
    notes: "",
    status: "active",
  });
  const [profiles, setProfiles] = useState<FarmerCropProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FarmerCropProfileInput>(emptyForm());

  useEffect(() => {
    if (!token || offline) return;
    let live = true;
    setLoading(true);
    farmerCropProfiles(token, pin)
      .then((rows) => { if (live) setProfiles(rows); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [token, pin, offline]);

  const startNew = () => {
    setForm(emptyForm());
    setFormOpen(true);
    setError("");
  };
  const startEdit = (profile: FarmerCropProfile) => {
    setForm({
      id: profile.id,
      season: profile.season,
      cropName: profile.cropName,
      variety: profile.variety,
      acreage: profile.acreage,
      sowingDate: profile.sowingDate,
      irrigation: profile.irrigation,
      soilType: profile.soilType,
      notes: profile.notes,
      status: profile.status,
    });
    setFormOpen(true);
    setError("");
  };
  const save = async () => {
    if (!form.cropName.trim() || !form.season.trim() || !Number.isFinite(form.acreage) || form.acreage <= 0) {
      setError("Enter crop name, season and area greater than zero.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const saved = await saveFarmerCropProfile(token, pin, { ...form, cropName: form.cropName.trim(), season: form.season.trim() });
      setProfiles((current) => [saved, ...current.filter((p) => p.id !== saved.id)]);
      setFormOpen(false);
      setForm(emptyForm());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[16px] font-bold">My crop profiles</div>
          <p className="text-xs text-slate-500">Add or update your crops and field details.</p>
        </div>
        <Btn onClick={startNew} disabled={offline}>+ Add crop</Btn>
      </div>
      {offline && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Connect to the internet to view or update crop profiles.</p>}
      {loading && <p className="text-sm text-slate-500">Loading crop profiles…</p>}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {formOpen && (
        <div className="rounded-xl border border-slate-200 p-3">
          <div className="mb-3 text-sm font-bold">{form.id ? "Update crop profile" : "New crop profile"}</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Season
              <input value={form.season} onChange={(e) => setForm((v) => ({ ...v, season: e.target.value }))} placeholder="Kharif 2027" className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Crop name
              <input value={form.cropName} onChange={(e) => setForm((v) => ({ ...v, cropName: e.target.value }))} placeholder="Soybean, Jowar…" className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Variety
              <input value={form.variety} onChange={(e) => setForm((v) => ({ ...v, variety: e.target.value }))} className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Area (acres)
              <input type="number" min="0.01" step="any" value={form.acreage || ""} onChange={(e) => setForm((v) => ({ ...v, acreage: Number(e.target.value) }))} className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Sowing date
              <input type="date" value={form.sowingDate} onChange={(e) => setForm((v) => ({ ...v, sowingDate: e.target.value }))} className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Irrigation
              <input value={form.irrigation} onChange={(e) => setForm((v) => ({ ...v, irrigation: e.target.value }))} placeholder="Rainfed / well / drip" className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Soil type
              <input value={form.soilType} onChange={(e) => setForm((v) => ({ ...v, soilType: e.target.value }))} className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Status
              <select value={form.status} onChange={(e) => setForm((v) => ({ ...v, status: e.target.value as FarmerCropProfileInput["status"] }))} className="min-h-11 rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900">
                <option value="active">Active</option><option value="completed">Completed</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600 sm:col-span-2">Notes
              <textarea value={form.notes} onChange={(e) => setForm((v) => ({ ...v, notes: e.target.value }))} rows={3} className="rounded-[10px] border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <Btn onClick={save} disabled={saving || offline}>{saving ? "Saving…" : "Save profile"}</Btn>
            <Btn kind="light" onClick={() => { setFormOpen(false); setForm(emptyForm()); }} disabled={saving}>Cancel</Btn>
          </div>
        </div>
      )}
      {!offline && !loading && profiles.length === 0 && !formOpen && <p className="text-sm text-slate-500">No crop profiles yet. Add your first crop.</p>}
      {!offline && profiles.map((p) => (
        <div key={p.id} className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold">{p.cropName}</div>
              <div className="mt-1 text-xs text-slate-500">{p.season} · {p.acreage} acres · {p.variety || "Variety not set"}</div>
              <div className="mt-1 text-xs text-slate-500">Sown: {fmtDate(p.sowingDate)} · {p.irrigation || "Irrigation not set"} · {p.soilType || "Soil not set"}</div>
              {p.notes && <p className="mt-2 text-sm text-slate-600">{p.notes}</p>}
            </div>
            <Btn kind="light" onClick={() => startEdit(p)}>Edit</Btn>
          </div>
        </div>
      ))}
    </Card>
  );
}

function BillPrint({
  id,
  sale,
  data,
  t,
}: {
  id: string;
  sale: Sale;
  data: PortalData;
  t: T;
}) {
  return (
    <div id={id} className="bg-white p-5 text-sm">
      <div className="text-center text-lg font-bold">{data.shop.name}</div>
      {data.shop.address && (
        <div className="text-center text-xs">{data.shop.address}</div>
      )}
      <div className="mt-2 flex justify-between border-y border-slate-300 py-1">
        <span>
          {t("billDetail")} {sale.billNo}
        </span>
        <span>{fmtDate(sale.date)}</span>
      </div>
      <div className="py-1">
        {data.party.name}
        {data.party.village ? ` · ${data.party.village}` : ""}
      </div>
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-300 text-left">
            <th>{t("item")}</th>
            <th className="text-right">{t("qty")}</th>
            <th className="text-right">{t("rate")}</th>
            <th className="text-right">{t("amount")}</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((i, n) => (
            <tr key={n} className="border-b border-slate-100">
              <td>{i.name}</td>
              <td className="text-right">{i.qty}</td>
              <td className="text-right">{money(i.rate)}</td>
              <td className="text-right">{money(i.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex justify-between text-base font-bold">
        <span>{t("total")}</span>
        <span>{money(sale.total)}</span>
      </div>
      {sale.credit > 0 && (
        <div className="flex justify-between">
          <span>{t("onUdhaar")}</span>
          <span>{money(sale.credit)}</span>
        </div>
      )}
      <div className="mt-2 text-xs">{t("gstIncl")}</div>
    </div>
  );
}

function StatementPrint({
  id,
  data,
  t,
}: {
  id: string;
  data: PortalData;
  t: T;
}) {
  const k = useKhata(data);
  return (
    <div id={id} className="bg-white p-5 text-sm">
      <div className="text-center text-lg font-bold">{data.shop.name}</div>
      <div className="text-center">
        {t("myKhata")} · {data.party.name}
        {data.party.village ? ` · ${data.party.village}` : ""}
      </div>
      <table className="mt-3 w-full">
        <thead>
          <tr className="border-b border-slate-300 text-left">
            <th>{t("date")}</th>
            <th>{t("details")}</th>
            <th className="text-right">+</th>
            <th className="text-right">−</th>
          </tr>
        </thead>
        <tbody>
          {k.rows.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td>{fmtDate(r.date)}</td>
              <td>
                {r.kind === "sale"
                  ? `${t("billDetail")} ${r.ref}`
                  : kindLabel(t, r.kind)}
              </td>
              <td className="text-right">{r.debit ? money(r.debit) : ""}</td>
              <td className="text-right">{r.credit ? money(r.credit) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex justify-between text-base font-bold">
        <span>{t("balanceWithShop")}</span>
        <span>{money(k.balance)}</span>
      </div>
      <div className="mt-1 text-xs">{when(new Date().toISOString())}</div>
    </div>
  );
}

function BillSheet({
  sale,
  t,
  onClose,
  onPdf,
  busy,
}: {
  sale: Sale;
  t: T;
  onClose: () => void;
  onPdf: () => void;
  busy: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">
            {t("billDetail")} {sale.billNo}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg px-3 py-1 text-sm font-semibold ring-1 ring-slate-300"
          >
            {t("close")}
          </button>
        </div>
        <div className="text-sm text-slate-500">
          {fmtDate(sale.date)}
          {sale.dueDate && sale.credit > 0
            ? ` · ${t("dueOn", { date: fmtDate(sale.dueDate) })}`
            : ""}
        </div>
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-slate-500">
              <th className="py-1 font-medium">{t("item")}</th>
              <th className="py-1 text-right font-medium">{t("qty")}</th>
              <th className="py-1 text-right font-medium">{t("rate")}</th>
              <th className="py-1 text-right font-medium">{t("amount")}</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((i, n) => (
              <tr key={n} className="border-b border-slate-100 align-top">
                <td className="py-1.5">
                  {i.name}
                  {i.batchNo ? (
                    <div className="text-xs text-slate-400">{i.batchNo}</div>
                  ) : null}
                </td>
                <td className="py-1.5 text-right">{i.qty}</td>
                <td className="py-1.5 text-right">
                  {money(i.rate)}
                  {i.discountPct ? (
                    <div className="text-xs text-slate-400">
                      −{i.discountPct}%
                    </div>
                  ) : null}
                </td>
                <td className="py-1.5 text-right">{money(i.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-2 flex justify-between text-lg font-bold">
          <span>{t("total")}</span>
          <span>{money(sale.total)}</span>
        </div>
        {sale.paidCash + sale.paidUpi > 0 && (
          <div className="flex justify-between text-sm text-slate-600">
            <span>{t("paidAtBill")}</span>
            <span>{money(sale.paidCash + sale.paidUpi)}</span>
          </div>
        )}
        {sale.credit > 0 && (
          <div className="flex justify-between text-sm font-semibold text-amber-800">
            <span>{t("onUdhaar")}</span>
            <span>{money(sale.credit)}</span>
          </div>
        )}
        <p className="mt-2 text-xs text-slate-500">{t("gstIncl")}</p>
        <button
          id="k-bill-pdf-btn"
          onClick={onPdf}
          disabled={busy}
          className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[10px] border border-slate-300 text-[15px] font-semibold disabled:opacity-50"
        >
          <Icon name="receipt" size={18} /> {busy ? "…" : t("billPdf")}
        </button>
      </div>
    </div>
  );
}

/* ---------------- Pay ---------------- */

function Pay({
  data,
  t,
  offline,
  onSent,
}: {
  data: PortalData;
  t: T;
  offline: boolean;
  onSent: () => void;
}) {
  const k = useKhata(data);
  // What is still to pay after the payments already sent (waiting for the shop to check).
  // The shop takes no advance on the khata, so no one can pay more than this.
  const owed = Math.max(Math.round((k.balance - k.waiting) * 100) / 100, 0);
  const overdueNow = Math.min(k.overdue, owed);
  const [pick, setPick] = useState<"overdue" | "full" | "other">(
    overdueNow > 0 ? "overdue" : "full",
  );
  const [other, setOther] = useState("");
  const asked =
    pick === "overdue"
      ? overdueNow
      : pick === "full"
        ? owed
        : Math.round(Number(other || 0) * 100) / 100;
  const tooMuch = asked > owed + 0.004;
  const amount = tooMuch ? 0 : asked;
  const shop = data.shop;
  const uri =
    shop.upiId && amount > 0
      ? upiUri(shop.upiId, shop.name, amount, `${data.party.name} khata`)
      : "";
  const [qr, setQr] = useState("");
  useEffect(() => {
    let live = true;
    if (uri)
      QRCode.toDataURL(uri, { width: 240, margin: 1 }).then(
        (d) => live && setQr(d),
      );
    return () => {
      live = false;
    };
  }, [uri]);
  const pending = data.requests.filter(
    (r) => r.kind === "payment" && r.status === "new",
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="text-[15px] text-slate-500">{t("howMuch")}</div>
      <div className="flex flex-col gap-2.5">
        {overdueNow > 0 && overdueNow < owed && (
          <Choice
            on={pick === "overdue"}
            onClick={() => setPick("overdue")}
            label={t("overdueAmt")}
            value={rs(overdueNow)}
          />
        )}
        <Choice
          on={pick === "full" || (pick === "overdue" && overdueNow >= owed)}
          onClick={() => setPick("full")}
          label={t("fullBalance")}
          value={rs(owed)}
        />
        <Choice
          on={pick === "other"}
          onClick={() => setPick("other")}
          label={t("otherAmt")}
          value={
            <input
              inputMode="decimal"
              value={other}
              onFocus={() => setPick("other")}
              onChange={(e) => setOther(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="₹"
              className="w-24 rounded-[8px] border border-slate-300 px-2 py-1 text-right"
            />
          }
        />
      </div>
      {tooMuch && (
        <p
          id="k-pay-more"
          className="rounded-[10px] bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200"
        >
          {owed <= 0
            ? t("payNothingLeft", { wait: rs(k.waiting) })
            : k.waiting > 0
              ? t("payMaxWaiting", { due: rs(owed), wait: rs(k.waiting) })
              : t("payMax", { due: rs(owed) })}
        </p>
      )}
      {shop.upiId ? (
        <div>
          <a
            href={uri || undefined}
            aria-disabled={!uri}
            className={!uri ? "pointer-events-none" : ""}
          >
            <Btn disabled={!uri}>{t("payWithUpi", { amt: rs(amount) })}</Btn>
          </a>
          <p className="mt-1.5 text-center text-xs text-slate-500">
            {t("payHint")}
          </p>
          {qr && (
            <details className="mt-1 text-center text-sm">
              <summary className="cursor-pointer text-slate-600">
                {t("orScan")}
              </summary>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="UPI QR" className="mx-auto mt-2 h-48 w-48" />
              <div className="text-xs text-slate-500">
                {t("upiId")}: {shop.upiId}
              </div>
            </details>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-600">{t("payAtShop")}</p>
      )}
      <ProofForm t={t} offline={offline} amount={amount} onSent={onSent} />
      {pending.length > 0 && (
        <Card>
          <div className="font-semibold">{t("waitConfirm")}</div>
          {pending.map((r) => (
            <div key={r.id} className="text-sm text-slate-600">
              {rs(r.amount)} · {r.ref} · {fmtDate(r.createdAt.slice(0, 10))}
            </div>
          ))}
        </Card>
      )}
      <RequestList
        t={t}
        list={data.requests
          .filter((r) => r.kind === "payment" && r.status !== "new")
          .slice(0, 5)}
      />
    </div>
  );
}

function Choice({
  on,
  onClick,
  label,
  value,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div
      role="radio"
      aria-checked={on}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className={`flex min-h-[50px] cursor-pointer items-center gap-3 rounded-[14px] px-4 ${on ? "border-2 border-emerald-700 bg-emerald-50" : "border border-slate-300 bg-white"}`}
    >
      <span
        className={`h-[22px] w-[22px] shrink-0 rounded-full border-2 ${on ? "border-emerald-700 bg-emerald-700 shadow-[inset_0_0_0_4px_white]" : "border-slate-400"}`}
      />
      <span className="flex-1 text-[15px] font-semibold">{label}</span>
      <span className="text-[16px] font-bold">{value}</span>
    </div>
  );
}



function ProofForm({
  t,
  offline,
  amount,
  onSent,
}: {
  t: T;
  offline: boolean;
  amount: number;
  onSent: () => void;
}) {
  const [ref, setRef] = useState("");
  const [shot, setShot] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const send = async () => {
    if (!(amount > 0)) return setErr(t("errAmount"));
    if (!refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await submitRequest(AUTH.token, AUTH.pin, {
        kind: "payment",
        amount,
        ref: cleanRef(ref),
        note: "",
        screenshot: shot || null,
      });
      setDone(true);
      setRef("");
      setShot("");
      onSent();
    } catch (e) {
      setErr(sendError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const step = (n: number, on: boolean, doneStep = false) => (
    <span
      className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${doneStep ? "bg-emerald-100 text-emerald-700" : on ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}
    >
      {doneStep ? <Icon name="check" size={14} stroke={2.6} /> : n}
    </span>
  );
  return (
    <Card>
      <div className="text-[15px] font-bold">{t("afterPay")}</div>
      <div className="mt-3 flex gap-3">
        {step(1, !done, done)}
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t("addProof")}</div>
          <p className="text-xs text-slate-500">{t("proofHint")}</p>
          {!done && (
            <div className="mt-2 flex flex-col gap-2">
              <input
                id="k-ref"
                inputMode="text"
                autoComplete="off"
                aria-label={t("refNo")}
                value={ref}
                onChange={(e) => setRef(e.target.value)}
                placeholder={t("refNo")}
                className="h-12 w-full rounded-[10px] border border-slate-300 px-3 text-base tracking-wider"
              />
              <Shot t={t} value={shot} onChange={setShot} onError={setErr} />
              {err && <p className="text-sm text-red-700">{err}</p>}
              <Btn onClick={send} disabled={busy || offline}>
                {busy ? t("sending") : t("sendProof")}
              </Btn>
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex gap-3">
        {step(2, done)}
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t("waitConfirm")}</div>
          <p
            className={`text-xs ${done ? "font-semibold text-emerald-700" : "text-slate-500"}`}
          >
            {t("sentWait")}
          </p>
        </div>
      </div>
    </Card>
  );
}

function RequestList({ t, list }: { t: T; list: PortalRequest[] }) {
  if (list.length === 0) return null;
  return (
    <div className="flex flex-col gap-2.5">
      {list.map((r) => (
        <Card key={r.id} className="px-4 py-3.5">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 text-[15px] font-bold">
              {r.kind === "booking"
                ? `${r.item} × ${r.qty}`
                : `${rs(r.amount)} · ${r.ref}`}
            </div>
            <StatusTag t={t} s={r.status} />
          </div>
          {r.kind === "booking" ? (
            <Timeline t={t} r={r} />
          ) : (
            <div className="text-xs text-slate-500">
              {fmtDate(r.createdAt.slice(0, 10))}
            </div>
          )}
          {r.reply && (
            <div className="mt-2 rounded-[10px] bg-slate-50 px-3 py-1.5 text-sm">
              {t("shopReply", { text: r.reply })}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

/** Booking steps. Dates show only where the app knows them: when it was sent, and the latest change. */
function Timeline({ t, r }: { t: T; r: PortalRequest }) {
  if (r.status === "rejected")
    return (
      <div className="mt-1 text-xs text-slate-500">
        {fmtDate(r.createdAt.slice(0, 10))}
      </div>
    );
  const reached =
    { new: 0, accepted: 1, ready: 2, done: 3 }[
      r.status as "new" | "accepted" | "ready" | "done"
    ] ?? 0;
  const steps: [KKey, string][] = [
    ["st_new", fmtDate(r.createdAt.slice(0, 10))],
    ["st_accepted", reached === 1 ? fmtDate(r.updatedAt.slice(0, 10)) : ""],
    [
      "st_ready",
      reached === 2
        ? `${fmtDate(r.updatedAt.slice(0, 10))} · ${t("bringScreen")}`
        : "",
    ],
  ];
  return (
    <div className="mt-2 flex flex-col gap-2">
      {steps.map(([label, date], n) => {
        const done = n < reached || reached === 3;
        const current = n === reached;
        return (
          <div key={label} className="flex items-start gap-3">
            <span
              className={`mt-0.5 flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-700 text-white" : current ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}
            >
              {done ? <Icon name="check" size={13} stroke={2.8} /> : n + 1}
            </span>
            <div>
              <div className="text-sm font-semibold">{t(label)}</div>
              {date && <div className="text-xs text-slate-500">{date}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}


/* ---------------- Shop: details, stock today, UPI, settings ---------------- */







function ShopAbout({
  data,
  t,
  lang,
  onLang,
  onNotify,
  onLogout,
}: {
  data: PortalData;
  t: T;
  lang: KLang;
  onLang: (l: KLang) => void;
  onNotify: () => void;
  onLogout?: () => void;
}) {
  const s = data.shop;
  const [qr, setQr] = useState("");
  useEffect(() => {
    let live = true;
    if (s.upiId)
      QRCode.toDataURL(upiUri(s.upiId, s.name, 0, ""), {
        width: 220,
        margin: 1,
      }).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [s.upiId, s.name]);
  const maps = s.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${s.address}`)}`
    : "";
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div className="text-[16px] font-bold">{s.app?.name || s.name}</div>
        {(s.address || s.app?.timings) && (
          <div className="mt-1 whitespace-pre-line text-[13px] text-slate-500">
            {[s.address, s.app?.timings].filter(Boolean).join("\n")}
          </div>
        )}
        {(s.phone || maps) && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {s.phone ? (
              <a href={`tel:${s.phone}`}>
                <Btn>
                  <span className="inline-flex items-center gap-2">
                    <Icon name="phone" size={18} />
                    {t("callShop")}
                  </span>
                </Btn>
              </a>
            ) : (
              <span />
            )}
            {maps && (
              <a href={maps} target="_blank" rel="noreferrer">
                <Btn kind="light">{t("directions")}</Btn>
              </a>
            )}
          </div>
        )}
      </Card>

      {data.stock.length > 0 && !s.app?.takeOrders && (
        <Card className="py-3">
          <div className="mb-1 text-[15px] font-bold">{t("stockToday")}</div>
          {data.stock.map((x) => (
            <div
              key={x.id}
              className="flex items-center gap-3 border-b border-slate-100 py-2 last:border-0"
            >
              <div className="min-w-0 flex-1 text-[15px]">{x.name}</div>
              {x.rate != null && x.rate > 0 && (
                <div className="text-sm text-slate-500">{rs(x.rate)}</div>
              )}
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-bold ${x.inStock ? "bg-emerald-100 text-emerald-700" : "bg-orange-50 text-orange-700"}`}
              >
                {x.inStock ? t("inStock") : t("outStock")}
              </span>
            </div>
          ))}
        </Card>
      )}

      {s.upiId && (
        <Card>
          <div className="text-[15px] font-bold">{t("payShopUpi")}</div>
          <div className="mt-2 flex items-center gap-3">
            {qr && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qr}
                alt="UPI QR"
                className="h-24 w-24 rounded-[8px] ring-1 ring-slate-200"
              />
            )}
            <div className="text-[13px] text-slate-500">
              <div className="font-semibold text-slate-800">{s.upiId}</div>
              {t("anyUpi")}
            </div>
          </div>
        </Card>
      )}

      <Card className="py-1">
        <div className="flex items-center gap-3 border-b border-slate-100 py-3">
          <span className="flex-1 text-[15px] font-semibold">
            {t("language")}
          </span>
          <LangSelect lang={lang} onChange={onLang} />
        </div>
        <button
          onClick={onNotify}
          className="flex w-full items-center gap-3 py-3 text-left"
        >
          <Icon name="bell" size={20} />
          <span className="flex-1 text-[15px] font-semibold">
            {t("notifTitle")}
          </span>
          <Icon
            name="chevron"
            size={18}
            className="-rotate-90 text-slate-400"
          />
        </button>
        {onLogout && (
          <button
            id="k-logout"
            onClick={onLogout}
            className="flex w-full items-center gap-3 border-t border-slate-100 py-3 text-left text-slate-700"
          >
            <Icon name="lock" size={20} />
            <span className="flex-1 text-[15px] font-semibold">
              {t("logout")}
            </span>
          </button>
        )}
      </Card>
      <p className="text-center text-xs text-slate-400">{t("privateLink")}</p>
    </div>
  );
}

function PostCard({
  p,
  t,
  onBook,
}: {
  p: Post;
  t: T;
  onBook: (id: string) => void;
}) {
  const thumb = !p.image && p.kind === "video" ? youtubeThumb(p.link) : "";
  const l = KIND_LOOK[p.kind] ?? KIND_LOOK.notice;
  const head = (
    <div className="flex items-center justify-between gap-2">
      <span className={`text-xs font-bold uppercase tracking-wide ${l.text}`}>
        {t(l.label)}
      </span>
      <span className="text-xs text-slate-500">{ago(t, p.createdAt)}</span>
    </div>
  );
  if (p.kind === "video" && p.link) {
    return (
      <a
        href={p.link}
        target="_blank"
        rel="noreferrer"
        className="block rounded-[14px] border border-slate-200 bg-white p-4"
      >
        {head}
        <div className="mt-2 flex gap-3">
          <div className="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-slate-800 text-white">
            {(p.image || thumb) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={p.image || thumb}
                alt=""
                className="absolute inset-0 h-full w-full object-cover opacity-80"
                onError={(e) =>
                  ((e.target as HTMLImageElement).style.display = "none")
                }
              />
            )}
            <Icon name="play" size={18} className="relative" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-bold leading-snug">{p.title}</div>
            <div className="text-xs text-slate-500">
              {/instagram/i.test(p.link)
                ? "Instagram"
                : /youtu/i.test(p.link)
                  ? "YouTube"
                  : t("openLink")}{" "}
              · {t("opensInApp")}
            </div>
          </div>
        </div>
      </a>
    );
  }
  return (
    <Card className="px-4 py-3.5">
      <div className="flex gap-3">
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${l.circle}`}
        >
          <Icon name={l.icon} size={18} />
        </span>
        <div className="min-w-0 flex-1">
          {head}
          <div className="text-[16px] font-bold leading-snug">{p.title}</div>
          {p.body && (
            <p className="whitespace-pre-line text-[13px] text-slate-600">
              {p.body}
            </p>
          )}
          {p.till && (
            <p className="text-xs text-slate-500">
              {t("till", { date: fmtDate(p.till) })}
            </p>
          )}
        </div>
      </div>
      {p.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={p.image}
          alt=""
          className="mt-3 aspect-[2/1] w-full rounded-[10px] bg-slate-100 object-cover"
          loading="lazy"
        />
      )}
      {p.kind === "booking" && (
        <button
          onClick={() => onBook(p.id)}
          className="mt-2 pl-12 text-sm font-bold text-emerald-700 underline"
        >
          {t("bookNow")}
        </button>
      )}
      {p.kind !== "booking" && p.link && (
        <a
          href={p.link}
          target="_blank"
          rel="noreferrer"
          className="mt-2 block pl-12 text-sm font-semibold text-emerald-700 underline"
        >
          {t("openLink")}
        </a>
      )}
    </Card>
  );
}

/* ---------------- My orders: from the shop, and bookings ---------------- */

function MyOrders({
  orders,
  selling,
  onOrder,
  ...p
}: {
  orders: PortalRequest[];
  selling: boolean;
  data: PortalData;
  t: T;
  offline: boolean;
  postId: string;
  setPostId: (id: string) => void;
  onSent: () => void;
  onOrder: (v: ShopView) => void;
}) {
  const bookings =
    p.data.posts.some((x) => x.kind === "booking") ||
    p.data.requests.some((r) => r.kind === "booking");
  const [seg, setSeg] = useState<"orders" | "book">(
    p.postId ? "book" : "orders",
  );
  if (!selling && !orders.length) return <Book {...p} />;
  const open = orders.filter(orderOpen).length;
  return (
    <div>
      {bookings && (
        <Segs
          value={seg}
          onChange={setSeg}
          items={[
            ["orders", `${p.t("ordMine")}${open ? ` (${open})` : ""}`],
            ["book", p.t("tabBooking")],
          ]}
        />
      )}
      {bookings && seg === "book" ? (
        <Book {...p} />
      ) : (
        <OrderList list={orders} t={p.t} go={onOrder} />
      )}
    </div>
  );
}

/* ---------------- Booking ---------------- */

function Book({
  data,
  t,
  offline,
  postId,
  setPostId,
  onSent,
}: {
  data: PortalData;
  t: T;
  offline: boolean;
  postId: string;
  setPostId: (id: string) => void;
  onSent: () => void;
}) {
  const open = data.posts.filter((p) => p.kind === "booking");
  const post = open.find((p) => p.id === postId) ?? open[0];
  const mine = data.requests.filter((r) => r.kind === "booking");
  return (
    <div className="flex flex-col gap-3">
      {open.length > 1 && (
        <Segs
          value={post?.id ?? ""}
          onChange={setPostId}
          items={open.map(
            (p) => [p.id, p.itemName || p.title] as [string, string],
          )}
        />
      )}
      {post ? (
        <BookForm
          key={post.id}
          post={post}
          data={data}
          t={t}
          offline={offline}
          onSent={onSent}
        />
      ) : (
        <p className="text-slate-500">{t("noBookingOpen")}</p>
      )}
      {mine.length > 0 && (
        <>
          <h2 className="mt-1 text-base font-bold">{t("myBookings")}</h2>
          <RequestList t={t} list={mine} />
        </>
      )}
    </div>
  );
}

function BookForm({
  post,
  data,
  t,
  offline,
  onSent,
}: {
  post: Post;
  data: PortalData;
  t: T;
  offline: boolean;
  onSent: () => void;
}) {
  const max = post.maxQty && post.maxQty > 0 ? post.maxQty : 9999;
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [ref, setRef] = useState("");
  const [shot, setShot] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const pct = post.advancePct ?? 0;
  const rate = post.rate ?? 0;
  const advance = Math.round((qty * rate * pct) / 100);
  const shop = data.shop;
  const uri =
    advance > 0 && shop.upiId
      ? upiUri(
          shop.upiId,
          shop.name,
          advance,
          `${data.party.name} booking ${post.itemName || post.title}`,
        )
      : "";
  const online = advance > 0 && !!shop.upiId; // without the shop's UPI the advance is paid at the shop
  const send = async () => {
    if (!(qty > 0) || qty > max) return setErr(t("errQty"));
    if (online && !refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await submitRequest(AUTH.token, AUTH.pin, {
        kind: "booking",
        amount: online ? advance : 0,
        ref: online ? cleanRef(ref) : "",
        note: note.trim(),
        screenshot: online ? shot || null : null,
        postId: post.id,
        qty,
      });
      setDone(true);
      onSent();
    } catch (e) {
      setErr(sendError(t, e));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <Card className="border-emerald-200 bg-emerald-50">
        <p className="font-semibold text-emerald-800">✓ {t("bookSent")}</p>
      </Card>
    );
  const unit = post.unitLabel || "";
  return (
    <Card>
      <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">
        {post.till
          ? t("bookingOpenTill", { date: fmtDate(post.till) })
          : t("bookingOpen")}
      </div>
      <div className="mt-0.5 text-[18px] font-bold">
        {post.itemName || post.title}
      </div>
      <div className="text-[13px] text-slate-500">
        {[
          post.pickupFrom
            ? t("pickupFrom", { date: fmtDate(post.pickupFrom) })
            : "",
          post.maxQty ? t("upTo", { n: `${post.maxQty} ${unit}`.trim() }) : "",
          t("finalRate"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {post.body && (
        <p className="mt-1 whitespace-pre-line text-[13px] text-slate-600">
          {post.body}
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="text-[15px] font-semibold">
          {t("howMany")}
          {unit ? ` (${unit})` : ""}
        </div>
        <div className="flex h-12 items-center overflow-hidden rounded-[12px] border border-slate-300">
          <button
            aria-label="−"
            className="h-12 w-11 bg-slate-100 text-xl"
            onClick={() => setQty((q) => Math.max(1, q - 1))}
          >
            −
          </button>
          <input
            inputMode="numeric"
            aria-label={t("howMany")}
            value={qty}
            onChange={(e) =>
              setQty(
                Math.max(
                  0,
                  Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0),
                ),
              )
            }
            className="h-12 w-14 text-center text-lg font-bold outline-none"
          />
          <button
            aria-label="+"
            className="h-12 w-11 bg-slate-100 text-xl"
            onClick={() => setQty((q) => Math.min(max, q + 1))}
          >
            +
          </button>
        </div>
      </div>
      <label className="mt-3 block text-[13px] text-slate-500">
        {t("note")}
        <input
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 h-11 w-full rounded-[10px] border border-slate-300 px-3 text-base text-slate-900"
        />
      </label>
      {advance > 0 && (
        <div className="mt-3 rounded-[12px] bg-slate-50 p-3">
          <div className="flex items-center justify-between text-[15px] font-bold">
            <span>{t("advance", { pct })}</span>
            <span>{rs(advance)}</span>
          </div>
          <p className="text-xs text-slate-500">
            {t("atRate", { rate: rs(rate) })}
          </p>
          {uri ? (
            <>
              <a href={uri} className="mt-2 block">
                <Btn kind="light">{t("payWithUpi", { amt: rs(advance) })}</Btn>
              </a>
              <input
                id="k-book-ref"
                value={ref}
                autoComplete="off"
                aria-label={t("refNo")}
                onChange={(e) => setRef(e.target.value)}
                placeholder={t("refNo")}
                className="mt-2 h-12 w-full rounded-[10px] border border-slate-300 px-3 text-base tracking-wider"
              />
              <div className="mt-2">
                <Shot t={t} value={shot} onChange={setShot} onError={setErr} />
              </div>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-600">{t("payAtShop")}</p>
          )}
        </div>
      )}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      <div className="mt-3">
        <Btn onClick={send} disabled={busy || offline}>
          {busy
            ? t("sending")
            : advance > 0 && uri
              ? t("bookPay", { amt: rs(advance) })
              : t("book")}
        </Btn>
      </div>
    </Card>
  );
}
