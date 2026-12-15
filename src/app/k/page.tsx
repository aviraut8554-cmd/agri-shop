"use client";

// Kisan app: the farmer's own khata with his shop, opened from a private link.
// No login: the link carries a long secret (after "#", so it never reaches any server log).
// Data comes from the cloud in one call and is kept on the phone for when there is no internet.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { daysBetween, fmtDate, money } from "@/lib/calc";
import { ledgerFrom, openDocsFrom } from "@/lib/khata";
import {
  cleanRef,
  loadPortal,
  refLooksRight,
  shrinkImage,
  submitRequest,
  youtubeThumb,
  type PortalData,
  type PortalRequest,
} from "@/lib/kisan";
import { KTEXT, kt, type KKey, type KLang } from "@/lib/kisanText";
import { Icon, type IconName } from "@/components/icons";
import { upiUri } from "@/lib/ops2";
import type { Post, Sale } from "@/lib/types";

const TOKEN_KEY = "kisanToken";
const DATA_KEY = "kisanData";
const LANG_KEY = "kisanLang";

type Tab = "home" | "bills" | "shop" | "book" | "pay";

function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
function store(key: string, value?: string): string {
  try {
    if (value === undefined) return localStorage.getItem(key) ?? "";
    localStorage.setItem(key, value);
  } catch {
    /* private mode: works without saving */
  }
  return value ?? "";
}

interface BeforeInstall extends Event {
  prompt: () => Promise<void>;
}

export default function KisanApp() {
  const [token, setToken] = useState("");
  const [lang, setLang] = useState<KLang>("mr");
  const [data, setData] = useState<PortalData | null>(null);
  const [savedAt, setSavedAt] = useState("");
  const [state, setState] = useState<
    "loading" | "ok" | "bad" | "off" | "offline" | "offlineNone"
  >("loading");
  const [offShop, setOffShop] = useState<{
    name: string;
    phone: string;
  } | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  const [bookPostId, setBookPostId] = useState("");
  const langChosen = useRef(false);

  const t = useCallback(
    (k: KKey, p?: Record<string, string | number>) => kt(lang, k, p),
    [lang],
  );

  const load = useCallback(async (tok: string) => {
    if (!tok) {
      setState("bad");
      return;
    }
    const standalone =
      typeof window !== "undefined" &&
      window.matchMedia?.("(display-mode: standalone)").matches;
    try {
      const r = await loadPortal(tok, !!standalone);
      if (!r.ok) {
        if (r.error === "off") {
          setOffShop(r.shop ?? null);
          setState("off");
        } else setState("bad");
        return;
      }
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
    // Same offline worker as the shop app: the khata opens without internet and the app can be installed.
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => {});
    const id = window.setTimeout(() => start(), 0);
    // A new link opened while the app is already open only changes the part after "#".
    const onHash = () => window.location.hash.length > 1 && start();
    window.addEventListener("hashchange", onHash);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("hashchange", onHash);
    };
    function start() {
      const fromHash = window.location.hash.replace(/^#/, "").trim();
      let tok = store(TOKEN_KEY);
      if (fromHash) {
        if (fromHash !== tok) {
          // A different farmer's link on this phone: never show the old khata.
          store(DATA_KEY, "");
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
      void load(tok);
    }
  }, [load]);

  const chooseLang = (l: KLang) => {
    langChosen.current = true;
    setLang(l);
    store(LANG_KEY, l);
  };

  const refresh = () => load(token);

  const color = data?.shop.app?.color || "#1f6f43";
  const title =
    data?.shop.app?.name || data?.shop.name || offShop?.name || t("myKhata");

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900" lang={lang}>
      <div className="mx-auto flex min-h-screen max-w-md flex-col bg-slate-50 shadow-sm">
        {(state === "ok" || state === "offline") && data && (tab === "bills" || tab === "pay" || tab === "book") ? (
          <header id="k-inner-head" className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-200 bg-white px-2">
            <button aria-label="Back" onClick={() => setTab("home")} className="flex h-11 w-11 items-center justify-center rounded-full">
              <Icon name="back" size={22} />
            </button>
            <div className="min-w-0 flex-1 truncate text-[17px] font-bold">{tab === "bills" ? t("myBills") : tab === "pay" ? t("payUdhaar") : t("advanceBooking")}</div>
          </header>
        ) : (
          <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white px-4">
            {data?.shop.app?.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.shop.app.logo} alt="" className="h-9 w-9 shrink-0 rounded-[10px] object-cover ring-1 ring-slate-200" />
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[17px] font-bold leading-tight">{title}</div>
              {tab !== "shop" && <div className="truncate text-xs text-slate-500">{data ? [data.party.name, data.party.village].filter(Boolean).join(" · ") : t("myKhata")}</div>}
            </div>
            {tab === "shop" && data?.shop.phone ? (
              <a href={`tel:${data.shop.phone}`} aria-label={t("callShop")} className="flex h-11 w-11 items-center justify-center" style={{ color }}>
                <Icon name="phone" size={22} />
              </a>
            ) : (
              <select
                aria-label="Language"
                value={lang}
                onChange={(e) => chooseLang(e.target.value as KLang)}
                className="rounded-[10px] border border-slate-300 bg-white px-2 py-1.5 text-sm font-semibold text-slate-700 outline-none"
              >
                <option value="mr">मराठी</option>
                <option value="hi">हिंदी</option>
                <option value="en">English</option>
              </select>
            )}
          </header>
        )}

        <main className="flex-1 px-4 pb-28 pt-3">
          {state === "loading" && (
            <p className="mt-16 text-center text-slate-500">{t("loading")}</p>
          )}
          {state === "bad" && <Notice text={t("linkBad")} />}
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
          {(state === "ok" || state === "offline") && data && (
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
                  data={data}
                  t={t}
                  go={setTab}
                  offline={state === "offline"}
                  onBook={(id) => {
                    setBookPostId(id);
                    setTab("book");
                  }}
                />
              )}
              {tab === "bills" && <Bills data={data} t={t} />}
              {tab === "pay" && (
                <Pay
                  data={data}
                  t={t}
                  token={token}
                  offline={state === "offline"}
                  onSent={refresh}
                />
              )}
              {tab === "shop" && (
                <ShopTab
                  data={data}
                  t={t}
                  onBook={(id) => {
                    setBookPostId(id);
                    setTab("book");
                  }}
                />
              )}
              {tab === "book" && (
                <Book
                  data={data}
                  t={t}
                  token={token}
                  offline={state === "offline"}
                  postId={bookPostId}
                  setPostId={setBookPostId}
                  onSent={refresh}
                />
              )}
              {state === "ok" && (
                <p className="mt-6 text-center text-xs text-slate-400">
                  {t("updatedAt", { time: when(savedAt) })} ·{" "}
                  <button className="underline" onClick={refresh}>
                    {t("refresh")}
                  </button>
                </p>
              )}
              <p className="mt-1 text-center text-xs text-slate-400">
                {t("privateLink")}
              </p>
            </>
          )}
        </main>

        {(state === "ok" || state === "offline") && data && (
          <nav className="fixed bottom-0 left-1/2 z-20 grid w-full max-w-md -translate-x-1/2 grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
            {(
              [
                ["home", "home", t("myKhata")],
                ["bills", "receipt", t("bills")],
                ["shop", "store", t("shop")],
                ["book", "calendar", t("booking")],
              ] as [Tab, IconName, string][]
            ).map(([id, icon, label]) => {
              const on = tab === id || (id === "home" && tab === "pay");
              return (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`flex flex-col items-center gap-1 pb-2 pt-2.5 text-xs font-semibold ${on ? "" : "text-slate-600"}`}
                  style={on ? { color } : undefined}
                >
                  <Icon name={icon} size={22} />
                  {label}
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}

function when(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
}

type T = (k: KKey, p?: Record<string, string | number>) => string;

/* ---------------- Small parts ---------------- */

function Btn({
  children,
  onClick,
  disabled,
  kind = "main",
  type = "button",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  kind?: "main" | "light";
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-xl px-4 py-3 text-base font-bold disabled:opacity-50 ${kind === "main" ? "bg-emerald-700 text-white" : "bg-white text-slate-900 ring-1 ring-slate-300"}`}
    >
      {children}
    </button>
  );
}

function Notice({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="mt-10 rounded-2xl bg-slate-50 p-5 text-center ring-1 ring-slate-200">
      <p className="text-base">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-[14px] border border-slate-200 bg-white p-4 ${className}`}>{children}</div>;
}

/** Whole rupees when there are no paise (₹4,386), as in the design. */
function rs(n: number): string {
  return money(n).replace(/\.00$/, "");
}

function Segs<V extends string>({ value, onChange, items }: { value: V; onChange: (v: V) => void; items: [V, string][] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {items.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`h-9 rounded-full px-3.5 text-sm font-semibold ${value === v ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white text-slate-900"}`}
        >
          {label}
        </button>
      ))}
    </div>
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
        .filter((x) => x.dueDate >= td)
        .map((x) => x.dueDate)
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

/* ---------------- Home ---------------- */

function Home({ data, t, go, onBook, offline }: { data: PortalData; t: T; go: (t: Tab) => void; onBook: (id: string) => void; offline: boolean }) {
  const k = useKhata(data);
  const post = data.posts[0];
  const bookings = data.posts.filter((p) => p.kind === "booking");
  const salesById = new Map(data.sales.map((s) => [s.id, s]));
  const color = data.shop.app?.color || "#1f6f43";
  const whole = (n: number) => money(n).replace(/\.00$/, "");
  return (
    <div className="flex flex-col gap-3">
      {/* Balance card in the shop's colour, as in the design. */}
      <div id="k-balance" className="rounded-[18px] p-[18px] text-white" style={{ background: color }}>
        {k.balance > 0.004 ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm opacity-85">{t("youOwe")}</div>
                <div className="text-[32px] font-bold leading-tight">{whole(k.balance)}</div>
              </div>
              <div className="text-right">
                {k.overdue > 0 && <div className="rounded-full bg-orange-50 px-2.5 py-1 text-xs font-bold text-orange-700">{t("overdue", { amt: whole(k.overdue) })}</div>}
                {k.next && <div className="mt-1.5 text-xs opacity-85">{t("nextDue", { date: fmtDate(k.next) })}</div>}
              </div>
            </div>
            {k.waiting > 0 && <div className="mt-2 rounded-[10px] bg-white/15 px-3 py-2 text-sm">{t("waitingConfirm", { amt: whole(k.waiting) })}</div>}
            <div className="mt-3.5">
              {data.shop.upiId ? (
                <button onClick={() => go("pay")} disabled={offline} className="h-[50px] w-full rounded-[12px] bg-white text-base font-bold disabled:opacity-60" style={{ color }}>
                  {t("payNow")}
                </button>
              ) : (
                <p className="text-sm opacity-90">{t("payAtShop")}</p>
              )}
            </div>
          </>
        ) : k.balance < -0.004 ? (
          <>
            <div className="text-sm opacity-85">{t("advanceWithShop")}</div>
            <div className="text-[32px] font-bold leading-tight">{whole(-k.balance)}</div>
          </>
        ) : (
          <div className="py-2 text-lg font-bold">{t("noUdhaar")}</div>
        )}
      </div>

      {post && (
        <button onClick={() => go("shop")} className="flex gap-3 rounded-[14px] border border-slate-200 bg-white p-4 text-left">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-800"><Icon name="tag" size={18} /></span>
          <span className="min-w-0">
            <span className="block text-xs font-bold uppercase tracking-wide text-amber-800">{t("fromShop")} · {ago(t, post.createdAt)}</span>
            <span className="mt-0.5 block text-[15px] font-bold">{post.title}</span>
            {post.body && <span className="line-clamp-2 block text-sm text-slate-600">{post.body}</span>}
            <span className="mt-1 block text-sm font-semibold underline" style={{ color }}>{t("seeUpdates")}</span>
          </span>
        </button>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        {bookings.length > 0 ? (
          <Btn kind="light" onClick={() => onBook(bookings[0].id)}><span className="inline-flex items-center gap-2"><Icon name="calendar" size={18} />{t("bookItems")}</span></Btn>
        ) : (
          <Btn kind="light" onClick={() => go("bills")}><span className="inline-flex items-center gap-2"><Icon name="receipt" size={18} />{t("bills")}</span></Btn>
        )}
        {data.shop.phone ? (
          <a href={`tel:${data.shop.phone}`}><Btn kind="light"><span className="inline-flex items-center gap-2"><Icon name="phone" size={18} />{t("callShop")}</span></Btn></a>
        ) : (
          <Btn kind="light" onClick={() => go("shop")}><span className="inline-flex items-center gap-2"><Icon name="store" size={18} />{t("aboutShop")}</span></Btn>
        )}
      </div>

      <div className="rounded-[14px] border border-slate-200 bg-white px-4 pb-1 pt-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{t("recent")}</h2>
          <button className="text-sm font-semibold underline" style={{ color }} onClick={() => go("bills")}>{t("allBills")}</button>
        </div>
        {k.rows.length === 0 ? (
          <p className="py-3 text-sm text-slate-500">{t("nothingYet")}</p>
        ) : (
          [...k.rows].reverse().filter((r) => r.kind !== "paid_at_bill").slice(0, 5).map((r) => {
            const sale = r.kind === "sale" ? salesById.get(r.id) : undefined;
            const reduce = r.credit > 0 && r.debit === 0;
            return (
              <div key={r.id} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">
                    {r.kind === "sale" ? t("billNo", { no: shortNo(r.ref) }) : kindLabel(t, r.kind)}
                    {sale ? ` · ${itemsLine(sale)}` : r.kind === "payment" && r.ref ? ` · ${r.ref.split(" ")[0]}` : ""}
                  </div>
                  <div className="text-xs text-slate-500">
                    {fmtDate(r.date)}
                    {sale && sale.credit > 0 ? ` · ${t("onUdhaar")}` : ""}
                  </div>
                </div>
                <div className={`whitespace-nowrap text-[15px] font-bold ${reduce ? "text-emerald-700" : "text-orange-700"}`}>{reduce ? "−" : "+"}{whole(reduce ? r.credit : r.debit)}</div>
              </div>
            );
          })
        )}
      </div>
      <InstallCard t={t} />
    </div>
  );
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

/* ---------------- Install ---------------- */

function InstallCard({ t }: { t: T }) {
  const [evt, setEvt] = useState<BeforeInstall | null>(null);
  const [hidden, setHidden] = useState(true);
  const [help, setHelp] = useState("");
  useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    const later = Number(store("kisanInstallLater") || 0);
    if (standalone || Date.now() - later < 7 * 86400000) return;
    const onEvt = (e: Event) => {
      e.preventDefault();
      setEvt(e as BeforeInstall);
    };
    window.addEventListener("beforeinstallprompt", onEvt);
    const timer = window.setTimeout(() => setHidden(false), 0);
    return () => {
      window.removeEventListener("beforeinstallprompt", onEvt);
      window.clearTimeout(timer);
    };
  }, []);
  if (hidden) return null;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const install = async () => {
    if (evt) {
      await evt.prompt();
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
          <div className="text-[16px] font-bold leading-snug">{t("installTitle2")}</div>
          <p className="text-[13px] text-slate-500">{t("installBody2")}</p>
        </div>
      </div>
      {help && <p className="mt-2 rounded-[10px] bg-slate-50 p-2 text-sm">{help}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Btn onClick={install}>{t("installBtn")}</Btn>
        <Btn kind="light" onClick={() => { store("kisanInstallLater", String(Date.now())); setHidden(true); }}>{t("notNow")}</Btn>
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("remindersWhatsapp")}</p>
    </Card>
  );
}

/* ---------------- Bills ---------------- */

function Bills({ data, t }: { data: PortalData; t: T }) {
  const k = useKhata(data);
  const [seg, setSeg] = useState<"unpaid" | "all" | "pay">("unpaid");
  const [open, setOpen] = useState<Sale | null>(null);
  const [pdfSale, setPdfSale] = useState<Sale | null>(null);
  const [busy, setBusy] = useState("");
  const salesById = new Map(data.sales.map((s) => [s.id, s]));
  const td = todayLocal();
  const sales = data.sales.filter((s) => s.status === "active").sort((a, b) => b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo));
  const pays = data.payments.filter((p) => p.direction === "in").sort((a, b) => b.date.localeCompare(a.date));
  const tag = (dueDate: string, due: number) => {
    if (due <= 0.004) return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">{t("paid")}</span>;
    const days = daysBetween(td, dueDate);
    if (dueDate < td) return <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-700">{t("overdueTag")}</span>;
    if (days <= 30) return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">{days === 0 ? t("dueToday") : t("dueInDays", { n: days })}</span>;
    return <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-700">{t("notDueYet")}</span>;
  };
  /** Bill or statement as a PDF, made on the phone from an off-screen copy. */
  const makePdf = async (id: string, name: string) => {
    setBusy(id);
    try {
      await new Promise((r) => setTimeout(r, 80));
      const el = document.getElementById(id);
      if (!el) return;
      const { elementToPdf, shareOrDownload } = await import("@/lib/pdf");
      const blob = await elementToPdf(el, { widthMm: 148 });
      await shareOrDownload(blob, name, `${data.shop.name} · ${data.party.name}`);
    } finally {
      setBusy("");
      setPdfSale(null);
    }
  };
  const billPdf = (s: Sale) => {
    setPdfSale(s);
    void makePdf("k-bill-pdf", `bill-${s.billNo.replace(/\W+/g, "-")}.pdf`);
  };
  return (
    <div>
      <Segs value={seg} onChange={setSeg} items={[["unpaid", t("unpaid", { n: k.open.length })], ["all", t("allBills")], ["pay", t("payments")]]} />
      {seg === "unpaid" &&
        (k.open.length === 0 ? (
          <p className="text-slate-500">{t("noUdhaar")}</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {[...k.open].reverse().map((d) => {
              const s = salesById.get(d.docId);
              return (
                <Card key={d.docId} className="px-4 py-3.5">
                  <button className="w-full text-left" onClick={() => s && setOpen(s)}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-bold">{s ? t("billNo", { no: shortNo(d.no) }) : t("oldBalance")}</div>
                        {s && <div className="text-[13px] text-slate-600">{itemsLine(s)}</div>}
                        <div className="text-xs text-slate-500">
                          {fmtDate(d.date)} · {t("dueOn", { date: fmtDate(d.dueDate) })}
                          {d.paid > 0 ? ` · ${t("paidPart", { amt: rs(d.paid) })}` : ""}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <div className="text-[17px] font-bold">{d.paid > 0 ? t("left", { amt: rs(d.due) }) : rs(d.due)}</div>
                        {tag(d.dueDate, d.due)}
                      </div>
                    </div>
                  </button>
                  {s && (
                    <button onClick={() => billPdf(s)} disabled={!!busy} className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[10px] border border-slate-300 text-[15px] font-semibold disabled:opacity-50">
                      <Icon name="receipt" size={18} /> {busy && pdfSale?.id === s.id ? "…" : t("billPdf")}
                    </button>
                  )}
                </Card>
              );
            })}
          </div>
        ))}
      {seg === "all" &&
        (sales.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {sales.map((s) => {
              const d = k.docs.find((x) => x.docId === s.id);
              return (
                <Card key={s.id} className="px-4 py-3.5">
                  <button onClick={() => setOpen(s)} className="flex w-full items-start gap-2 text-left">
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-bold">{t("billNo", { no: shortNo(s.billNo) })}</div>
                      <div className="text-[13px] text-slate-600">{itemsLine(s)}</div>
                      <div className="text-xs text-slate-500">{fmtDate(s.date)}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="text-[17px] font-bold">{rs(s.total)}</div>
                      {d && d.due > 0.004 ? tag(d.dueDate, d.due) : tag("", 0)}
                    </div>
                  </button>
                </Card>
              );
            })}
          </div>
        ))}
      {seg === "pay" &&
        (pays.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <Card className="py-1">
            {pays.map((p) => (
              <div key={p.id} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[13px] font-bold text-emerald-700">₹</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{t("payment")} · {p.mode.toUpperCase()}</div>
                  <div className="truncate text-xs text-slate-500">{fmtDate(p.date)}{p.reference ? ` · ${p.reference}` : ""}</div>
                </div>
                <div className="text-[15px] font-bold text-emerald-700">−{rs(p.amount)}</div>
              </div>
            ))}
          </Card>
        ))}
      <button
        onClick={() => makePdf("k-statement", `khata-${data.party.name.replace(/\W+/g, "-")}.pdf`)}
        disabled={!!busy}
        className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border-2 border-dashed border-emerald-300 text-[15px] font-bold text-emerald-700 disabled:opacity-50"
      >
        <Icon name="receipt" size={18} /> {busy === "k-statement" ? "…" : t("statementPdf")}
      </button>
      {open && <BillSheet sale={open} t={t} onClose={() => setOpen(null)} />}
      {/* Off-screen copies used only to make the PDFs. */}
      <div className="pointer-events-none fixed -left-[2000px] top-0 w-[560px] bg-white text-slate-900" aria-hidden>
        {pdfSale && <BillPrint id="k-bill-pdf" sale={pdfSale} data={data} t={t} />}
        {busy === "k-statement" && <StatementPrint id="k-statement" data={data} t={t} />}
      </div>
    </div>
  );
}

function BillPrint({ id, sale, data, t }: { id: string; sale: Sale; data: PortalData; t: T }) {
  return (
    <div id={id} className="bg-white p-5 text-sm">
      <div className="text-center text-lg font-bold">{data.shop.name}</div>
      {data.shop.address && <div className="text-center text-xs">{data.shop.address}</div>}
      <div className="mt-2 flex justify-between border-y border-slate-300 py-1"><span>{t("billDetail")} {sale.billNo}</span><span>{fmtDate(sale.date)}</span></div>
      <div className="py-1">{data.party.name}{data.party.village ? ` · ${data.party.village}` : ""}</div>
      <table className="w-full">
        <thead><tr className="border-b border-slate-300 text-left"><th>{t("item")}</th><th className="text-right">{t("qty")}</th><th className="text-right">{t("rate")}</th><th className="text-right">{t("amount")}</th></tr></thead>
        <tbody>
          {sale.items.map((i, n) => (
            <tr key={n} className="border-b border-slate-100"><td>{i.name}</td><td className="text-right">{i.qty}</td><td className="text-right">{money(i.rate)}</td><td className="text-right">{money(i.amount)}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex justify-between text-base font-bold"><span>{t("total")}</span><span>{money(sale.total)}</span></div>
      {sale.credit > 0 && <div className="flex justify-between"><span>{t("onUdhaar")}</span><span>{money(sale.credit)}</span></div>}
      <div className="mt-2 text-xs">{t("gstIncl")}</div>
    </div>
  );
}

function StatementPrint({ id, data, t }: { id: string; data: PortalData; t: T }) {
  const k = useKhata(data);
  return (
    <div id={id} className="bg-white p-5 text-sm">
      <div className="text-center text-lg font-bold">{data.shop.name}</div>
      <div className="text-center">{t("myKhata")} · {data.party.name}{data.party.village ? ` · ${data.party.village}` : ""}</div>
      <table className="mt-3 w-full">
        <thead><tr className="border-b border-slate-300 text-left"><th>{t("date")}</th><th>{t("details")}</th><th className="text-right">+</th><th className="text-right">−</th></tr></thead>
        <tbody>
          {k.rows.map((r) => (
            <tr key={r.id} className="border-b border-slate-100"><td>{fmtDate(r.date)}</td><td>{r.kind === "sale" ? `${t("billDetail")} ${r.ref}` : kindLabel(t, r.kind)}</td><td className="text-right">{r.debit ? money(r.debit) : ""}</td><td className="text-right">{r.credit ? money(r.credit) : ""}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex justify-between text-base font-bold"><span>{t("youOwe")}</span><span>{money(k.balance)}</span></div>
      <div className="mt-1 text-xs">{when(new Date().toISOString())}</div>
    </div>
  );
}

function BillSheet({
  sale,
  t,
  onClose,
}: {
  sale: Sale;
  t: T;
  onClose: () => void;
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
      </div>
    </div>
  );
}

/* ---------------- Pay ---------------- */

function Pay({ data, t, token, offline, onSent }: { data: PortalData; t: T; token: string; offline: boolean; onSent: () => void }) {
  const k = useKhata(data);
  const [pick, setPick] = useState<"overdue" | "full" | "other">(k.overdue > 0 ? "overdue" : "full");
  const [other, setOther] = useState("");
  const amount = pick === "overdue" ? k.overdue : pick === "full" ? Math.max(k.balance, 0) : Math.round(Number(other || 0) * 100) / 100;
  const shop = data.shop;
  const uri = shop.upiId && amount > 0 ? upiUri(shop.upiId, shop.name, amount, `${data.party.name} khata`) : "";
  const [qr, setQr] = useState("");
  useEffect(() => {
    let live = true;
    if (uri) QRCode.toDataURL(uri, { width: 240, margin: 1 }).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [uri]);
  const pending = data.requests.filter((r) => r.kind === "payment" && r.status === "new");
  return (
    <div className="flex flex-col gap-3">
      <div className="text-[15px] text-slate-500">{t("howMuch")}</div>
      <div className="flex flex-col gap-2.5">
        {k.overdue > 0 && <Choice on={pick === "overdue"} onClick={() => setPick("overdue")} label={t("overdueAmt")} value={rs(k.overdue)} />}
        <Choice on={pick === "full"} onClick={() => setPick("full")} label={t("fullBalance")} value={rs(Math.max(k.balance, 0))} />
        <Choice
          on={pick === "other"}
          onClick={() => setPick("other")}
          label={t("otherAmt")}
          value={<input inputMode="decimal" value={other} onFocus={() => setPick("other")} onChange={(e) => setOther(e.target.value.replace(/[^\d.]/g, ""))} placeholder="₹" className="w-24 rounded-[8px] border border-slate-300 px-2 py-1 text-right" />}
        />
      </div>
      {shop.upiId ? (
        <div>
          <a href={uri || undefined} aria-disabled={!uri} className={!uri ? "pointer-events-none" : ""}>
            <Btn disabled={!uri}>{t("payWithUpi", { amt: rs(amount) })}</Btn>
          </a>
          <p className="mt-1.5 text-center text-xs text-slate-500">{t("payHint")}</p>
          {qr && (
            <details className="mt-1 text-center text-sm">
              <summary className="cursor-pointer text-slate-600">{t("orScan")}</summary>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="UPI QR" className="mx-auto mt-2 h-48 w-48" />
              <div className="text-xs text-slate-500">{t("upiId")}: {shop.upiId}</div>
            </details>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-600">{t("payAtShop")}</p>
      )}
      <ProofForm t={t} token={token} offline={offline} amount={amount} onSent={onSent} />
      {pending.length > 0 && (
        <Card>
          <div className="font-semibold">{t("waitConfirm")}</div>
          {pending.map((r) => (
            <div key={r.id} className="text-sm text-slate-600">{rs(r.amount)} · {r.ref} · {fmtDate(r.createdAt.slice(0, 10))}</div>
          ))}
        </Card>
      )}
      <RequestList t={t} list={data.requests.filter((r) => r.kind === "payment" && r.status !== "new").slice(0, 5)} />
    </div>
  );
}

function Choice({ on, onClick, label, value }: { on: boolean; onClick: () => void; label: string; value: React.ReactNode }) {
  return (
    <div
      role="radio"
      aria-checked={on}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      className={`flex min-h-[50px] cursor-pointer items-center gap-3 rounded-[14px] px-4 ${on ? "border-2 border-emerald-700 bg-emerald-50" : "border border-slate-300 bg-white"}`}
    >
      <span className={`h-[22px] w-[22px] shrink-0 rounded-full border-2 ${on ? "border-emerald-700 bg-emerald-700 shadow-[inset_0_0_0_4px_white]" : "border-slate-400"}`} />
      <span className="flex-1 text-[15px] font-semibold">{label}</span>
      <span className="text-[16px] font-bold">{value}</span>
    </div>
  );
}

function Shot({
  t,
  value,
  onChange,
  onError,
}: {
  t: T;
  value: string;
  onChange: (v: string) => void;
  onError: (e: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      onChange(await shrinkImage(f, 900, 1600, 300_000));
      onError("");
    } catch (e) {
      onError(
        t(
          (e as Error).message === "errPictureBig"
            ? "errPictureBig"
            : "errPicture",
        ),
      );
    }
  };
  return (
    <div>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {value ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value}
            alt=""
            className="h-20 w-14 rounded-lg object-cover ring-1 ring-slate-200"
          />
          <button
            type="button"
            className="text-sm font-semibold text-emerald-700"
            onClick={() => ref.current?.click()}
          >
            {t("changeShot")}
          </button>
          <button
            type="button"
            className="text-sm text-slate-500"
            onClick={() => onChange("")}
          >
            {t("removeShot")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="w-full rounded-xl border-2 border-dashed border-slate-300 py-3 text-sm font-semibold text-slate-600"
        >
          {t("addShot")}
        </button>
      )}
    </div>
  );
}

function sendError(t: T, e: unknown): string {
  const m = (e as Error)?.message ?? "";
  if (m === "bad_ref") return t("errRef");
  if (m === "bad_amount") return t("errAmount");
  if (m === "too_many") return t("errTooMany");
  if (m === "booking_closed") return t("errClosed");
  if (m === "bad_qty") return t("errQty");
  if (m === "bad_screenshot") return t("errPicture");
  return t("errSend");
}

function ProofForm({ t, token, offline, amount, onSent }: { t: T; token: string; offline: boolean; amount: number; onSent: () => void }) {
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
      await submitRequest(token, { kind: "payment", amount, ref: cleanRef(ref), note: "", screenshot: shot || null });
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
    <span className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${doneStep ? "bg-emerald-100 text-emerald-700" : on ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}>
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
              <Btn onClick={send} disabled={busy || offline}>{busy ? t("sending") : t("sendProof")}</Btn>
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex gap-3">
        {step(2, done)}
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t("waitConfirm")}</div>
          <p className={`text-xs ${done ? "font-semibold text-emerald-700" : "text-slate-500"}`}>{t("sentWait")}</p>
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
            <div className="min-w-0 flex-1 text-[15px] font-bold">{r.kind === "booking" ? `${r.item} × ${r.qty}` : `${rs(r.amount)} · ${r.ref}`}</div>
            <StatusTag t={t} s={r.status} />
          </div>
          {r.kind === "booking" ? <Timeline t={t} r={r} /> : <div className="text-xs text-slate-500">{fmtDate(r.createdAt.slice(0, 10))}</div>}
          {r.reply && <div className="mt-2 rounded-[10px] bg-slate-50 px-3 py-1.5 text-sm">{t("shopReply", { text: r.reply })}</div>}
        </Card>
      ))}
    </div>
  );
}

/** Booking steps. Dates show only where the app knows them: when it was sent, and the latest change. */
function Timeline({ t, r }: { t: T; r: PortalRequest }) {
  if (r.status === "rejected") return <div className="mt-1 text-xs text-slate-500">{fmtDate(r.createdAt.slice(0, 10))}</div>;
  const reached = { new: 0, accepted: 1, ready: 2, done: 3 }[r.status as "new" | "accepted" | "ready" | "done"] ?? 0;
  const steps: [KKey, string][] = [
    ["st_new", fmtDate(r.createdAt.slice(0, 10))],
    ["st_accepted", reached === 1 ? fmtDate(r.updatedAt.slice(0, 10)) : ""],
    ["st_ready", reached === 2 ? `${fmtDate(r.updatedAt.slice(0, 10))} · ${t("bringScreen")}` : ""],
  ];
  return (
    <div className="mt-2 flex flex-col gap-2">
      {steps.map(([label, date], n) => {
        const done = n < reached || reached === 3;
        const current = n === reached;
        return (
          <div key={label} className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-700 text-white" : current ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-500"}`}>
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

function StatusTag({ t, s }: { t: T; s: string }) {
  const cls =
    s === "ready" || s === "received" || s === "done"
      ? "bg-emerald-100 text-emerald-800"
      : s === "rejected" || s === "not_received"
        ? "bg-red-100 text-red-800"
        : s === "accepted"
          ? "bg-sky-100 text-sky-800"
          : "bg-amber-100 text-amber-900";
  return (
    <span
      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}
    >
      {t(("st_" + s) as KKey)}
    </span>
  );
}

/* ---------------- Shop ---------------- */

function ShopTab({ data, t, onBook }: { data: PortalData; t: T; onBook: (id: string) => void }) {
  const [seg, setSeg] = useState<"updates" | "stock" | "about">("updates");
  const items: ["updates" | "stock" | "about", string][] = [["updates", t("updates")]];
  if (data.stock.length) items.push(["stock", t("stock")]);
  items.push(["about", t("aboutShop")]);
  const stockCard = (
    <Card className="py-3">
      <div className="mb-1 text-[15px] font-bold">{t("stockToday")}</div>
      {data.stock.map((s) => (
        <div key={s.id} className="flex items-center gap-3 border-b border-slate-100 py-2 last:border-0">
          <div className="min-w-0 flex-1 text-[15px]">{s.name}</div>
          {s.rate != null && s.rate > 0 && <div className="text-sm text-slate-500">{rs(s.rate)}</div>}
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${s.inStock ? "bg-emerald-100 text-emerald-700" : "bg-orange-50 text-orange-700"}`}>{s.inStock ? t("inStock") : t("outStock")}</span>
        </div>
      ))}
    </Card>
  );
  return (
    <div>
      <Segs value={seg} onChange={setSeg} items={items} />
      {seg === "updates" && (
        <div className="flex flex-col gap-2.5">
          {data.posts.length === 0 && <p className="text-slate-500">{t("noUpdates")}</p>}
          {data.posts.map((p) => <PostCard key={p.id} p={p} t={t} onBook={onBook} />)}
          {data.stock.length > 0 && stockCard}
        </div>
      )}
      {seg === "stock" && stockCard}
      {seg === "about" && <About data={data} t={t} />}
    </div>
  );
}

function PostCard({ p, t, onBook }: { p: Post; t: T; onBook: (id: string) => void }) {
  const thumb = !p.image && p.kind === "video" ? youtubeThumb(p.link) : "";
  const look: Record<string, { icon: IconName; circle: string; text: string; label: KKey }> = {
    booking: { icon: "calendar", circle: "bg-emerald-100 text-emerald-700", text: "text-emerald-700", label: "k_booking" },
    banner: { icon: "store", circle: "bg-emerald-100 text-emerald-700", text: "text-emerald-700", label: "k_banner" },
    notice: { icon: "store", circle: "bg-emerald-100 text-emerald-700", text: "text-emerald-700", label: "k_notice" },
    offer: { icon: "tag", circle: "bg-amber-50 text-amber-800", text: "text-amber-800", label: "k_offer" },
    video: { icon: "play", circle: "bg-sky-50 text-sky-800", text: "text-sky-800", label: "k_video" },
  };
  const l = look[p.kind] ?? look.notice;
  const head = (
    <div className="flex items-center justify-between gap-2">
      <span className={`text-xs font-bold uppercase tracking-wide ${l.text}`}>{t(l.label)}</span>
      <span className="text-xs text-slate-500">{ago(t, p.createdAt)}</span>
    </div>
  );
  if (p.kind === "video" && p.link) {
    return (
      <a href={p.link} target="_blank" rel="noreferrer" className="block rounded-[14px] border border-slate-200 bg-white p-4">
        {head}
        <div className="mt-2 flex gap-3">
          <div className="relative flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-slate-800 text-white">
            {(p.image || thumb) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.image || thumb} alt="" className="absolute inset-0 h-full w-full object-cover opacity-80" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} />
            )}
            <Icon name="play" size={18} className="relative" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-bold leading-snug">{p.title}</div>
            <div className="text-xs text-slate-500">{/instagram/i.test(p.link) ? "Instagram" : /youtu/i.test(p.link) ? "YouTube" : t("openLink")} · {t("opensInApp")}</div>
          </div>
        </div>
      </a>
    );
  }
  return (
    <Card className="px-4 py-3.5">
      <div className="flex gap-3">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${l.circle}`}><Icon name={l.icon} size={18} /></span>
        <div className="min-w-0 flex-1">
          {head}
          <div className="text-[16px] font-bold leading-snug">{p.title}</div>
          {p.body && <p className="whitespace-pre-line text-[13px] text-slate-600">{p.body}</p>}
          {p.till && <p className="text-xs text-slate-500">{t("till", { date: fmtDate(p.till) })}</p>}
        </div>
      </div>
      {p.image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.image} alt="" className="mt-3 aspect-[2/1] w-full rounded-[10px] bg-slate-100 object-cover" loading="lazy" />
      )}
      {p.kind === "booking" && (
        <div className="mt-3 pl-12"><Btn onClick={() => onBook(p.id)}>{t("bookItem", { item: (p.itemName || p.title).split(" ")[0] })}</Btn></div>
      )}
      {p.kind !== "booking" && p.link && (
        <a href={p.link} target="_blank" rel="noreferrer" className="mt-2 block pl-12 text-sm font-semibold text-emerald-700 underline">{t("openLink")}</a>
      )}
    </Card>
  );
}

function About({ data, t }: { data: PortalData; t: T }) {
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
  return (
    <Card>
      <div className="text-lg font-bold">{s.app?.name || s.name}</div>
      {s.address && <Row k={t("address")} v={s.address} />}
      {s.app?.timings && <Row k={t("timings")} v={s.app.timings} />}
      {s.phone && (
        <Row
          k={t("phone")}
          v={
            <a
              className="font-semibold text-emerald-700"
              href={`tel:${s.phone}`}
            >
              {s.phone}
            </a>
          }
        />
      )}
      {s.upiId && <Row k={t("upiId")} v={s.upiId} />}
      {qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt="UPI QR" className="mx-auto mt-3 h-44 w-44" />
      )}
    </Card>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="mt-2 text-sm">
      <div className="text-slate-500">{k}</div>
      <div className="whitespace-pre-line">{v}</div>
    </div>
  );
}

/* ---------------- Booking ---------------- */

function Book({ data, t, token, offline, postId, setPostId, onSent }: { data: PortalData; t: T; token: string; offline: boolean; postId: string; setPostId: (id: string) => void; onSent: () => void }) {
  const open = data.posts.filter((p) => p.kind === "booking");
  const post = open.find((p) => p.id === postId) ?? open[0];
  const mine = data.requests.filter((r) => r.kind === "booking");
  return (
    <div className="flex flex-col gap-3">
      {open.length > 1 && <Segs value={post?.id ?? ""} onChange={setPostId} items={open.map((p) => [p.id, p.itemName || p.title] as [string, string])} />}
      {post ? <BookForm key={post.id} post={post} data={data} t={t} token={token} offline={offline} onSent={onSent} /> : <p className="text-slate-500">{t("noBookingOpen")}</p>}
      {mine.length > 0 && (
        <>
          <h2 className="mt-1 text-base font-bold">{t("myBookings")}</h2>
          <RequestList t={t} list={mine} />
        </>
      )}
    </div>
  );
}

function BookForm({ post, data, t, token, offline, onSent }: { post: Post; data: PortalData; t: T; token: string; offline: boolean; onSent: () => void }) {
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
  const uri = advance > 0 && shop.upiId ? upiUri(shop.upiId, shop.name, advance, `${data.party.name} booking ${post.itemName || post.title}`) : "";
  const online = advance > 0 && !!shop.upiId; // without the shop's UPI the advance is paid at the shop
  const send = async () => {
    if (!(qty > 0) || qty > max) return setErr(t("errQty"));
    if (online && !refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await submitRequest(token, { kind: "booking", amount: online ? advance : 0, ref: online ? cleanRef(ref) : "", note: note.trim(), screenshot: online ? shot || null : null, postId: post.id, qty });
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
      <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">{post.till ? t("bookingOpenTill", { date: fmtDate(post.till) }) : t("bookingOpen")}</div>
      <div className="mt-0.5 text-[18px] font-bold">{post.itemName || post.title}</div>
      <div className="text-[13px] text-slate-500">
        {[post.pickupFrom ? t("pickupFrom", { date: fmtDate(post.pickupFrom) }) : "", post.maxQty ? t("upTo", { n: `${post.maxQty} ${unit}`.trim() }) : "", t("finalRate")].filter(Boolean).join(" · ")}
      </div>
      {post.body && <p className="mt-1 whitespace-pre-line text-[13px] text-slate-600">{post.body}</p>}
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="text-[15px] font-semibold">{t("howMany")}{unit ? ` (${unit})` : ""}</div>
        <div className="flex h-12 items-center overflow-hidden rounded-[12px] border border-slate-300">
          <button aria-label="−" className="h-12 w-11 bg-slate-100 text-xl" onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
          <input inputMode="numeric" aria-label={t("howMany")} value={qty} onChange={(e) => setQty(Math.max(0, Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0)))} className="h-12 w-14 text-center text-lg font-bold outline-none" />
          <button aria-label="+" className="h-12 w-11 bg-slate-100 text-xl" onClick={() => setQty((q) => Math.min(max, q + 1))}>+</button>
        </div>
      </div>
      <label className="mt-3 block text-[13px] text-slate-500">
        {t("note")}
        <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className="mt-1 h-11 w-full rounded-[10px] border border-slate-300 px-3 text-base text-slate-900" />
      </label>
      {advance > 0 && (
        <div className="mt-3 rounded-[12px] bg-slate-50 p-3">
          <div className="flex items-center justify-between text-[15px] font-bold"><span>{t("advance", { pct })}</span><span>{rs(advance)}</span></div>
          <p className="text-xs text-slate-500">{t("atRate", { rate: rs(rate) })}</p>
          {uri ? (
            <>
              <a href={uri} className="mt-2 block"><Btn kind="light">{t("payWithUpi", { amt: rs(advance) })}</Btn></a>
              <input id="k-book-ref" value={ref} autoComplete="off" aria-label={t("refNo")} onChange={(e) => setRef(e.target.value)} placeholder={t("refNo")} className="mt-2 h-12 w-full rounded-[10px] border border-slate-300 px-3 text-base tracking-wider" />
              <div className="mt-2"><Shot t={t} value={shot} onChange={setShot} onError={setErr} /></div>
            </>
          ) : (
            <p className="mt-2 text-sm text-slate-600">{t("payAtShop")}</p>
          )}
        </div>
      )}
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      <div className="mt-3"><Btn onClick={send} disabled={busy || offline}>{busy ? t("sending") : advance > 0 && uri ? t("bookPay", { amt: rs(advance) }) : t("book")}</Btn></div>
    </Card>
  );
}
