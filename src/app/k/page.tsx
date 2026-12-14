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

  const color = data?.shop.app?.color || "#b45309";
  const title =
    data?.shop.app?.name || data?.shop.name || offShop?.name || t("myKhata");

  return (
    <div className="min-h-screen bg-orange-50/40 text-slate-900" lang={lang}>
      <div className="mx-auto flex min-h-screen max-w-md flex-col bg-white shadow-sm">
        <header
          className="sticky top-0 z-20 px-4 pb-3 pt-3 text-white"
          style={{ background: color }}
        >
          <div className="flex items-center gap-3">
            {data?.shop.app?.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.shop.app.logo}
                alt=""
                className="h-10 w-10 shrink-0 rounded-xl bg-white object-cover"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/20 text-lg font-bold">
                {title.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-lg font-bold leading-tight">
                {title}
              </div>
              <div className="truncate text-xs opacity-90">
                {data
                  ? [data.party.name, data.party.village]
                      .filter(Boolean)
                      .join(" · ")
                  : t("myKhata")}
              </div>
            </div>
            <select
              aria-label="Language"
              value={lang}
              onChange={(e) => chooseLang(e.target.value as KLang)}
              className="rounded-lg bg-white/20 px-2 py-1.5 text-sm font-semibold text-white outline-none [&>option]:text-slate-900"
            >
              <option value="mr">मराठी</option>
              <option value="hi">हिंदी</option>
              <option value="en">English</option>
            </select>
          </div>
        </header>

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
                ["home", "📒", t("myKhata")],
                ["bills", "🧾", t("bills")],
                ["shop", "🏪", t("shop")],
                ["book", "📦", t("booking")],
              ] as [Tab, string, string][]
            ).map(([id, icon, label]) => {
              const on = tab === id || (id === "home" && tab === "pay");
              return (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  className={`flex flex-col items-center gap-0.5 py-2 text-xs font-semibold ${on ? "" : "text-slate-500"}`}
                  style={on ? { color } : undefined}
                >
                  <span className="text-xl leading-none">{icon}</span>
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

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl bg-white p-4 ring-1 ring-slate-200 ${className}`}
    >
      {children}
    </div>
  );
}

function Segs<V extends string>({
  value,
  onChange,
  items,
}: {
  value: V;
  onChange: (v: V) => void;
  items: [V, string][];
}) {
  return (
    <div className="mb-3 flex gap-1 rounded-xl bg-slate-100 p-1">
      {items.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`flex-1 rounded-lg px-2 py-2 text-sm font-semibold ${value === v ? "bg-white shadow-sm" : "text-slate-600"}`}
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

function Home({
  data,
  t,
  go,
  onBook,
  offline,
}: {
  data: PortalData;
  t: T;
  go: (t: Tab) => void;
  onBook: (id: string) => void;
  offline: boolean;
}) {
  const k = useKhata(data);
  const post = data.posts[0];
  const bookings = data.posts.filter((p) => p.kind === "booking");
  const salesById = new Map(data.sales.map((s) => [s.id, s]));
  return (
    <div className="flex flex-col gap-3">
      <InstallCard t={t} />
      <Card>
        {k.balance > 0.004 ? (
          <>
            <div className="text-sm text-slate-600">{t("youOwe")}</div>
            <div className="text-4xl font-extrabold tracking-tight">
              {money(k.balance)}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-sm">
              {k.overdue > 0 && (
                <span className="font-semibold text-red-700">
                  {t("overdue", { amt: money(k.overdue) })}
                </span>
              )}
              {k.next && (
                <span className="text-slate-600">
                  {t("nextDue", { date: fmtDate(k.next) })}
                </span>
              )}
            </div>
            {k.waiting > 0 && (
              <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {t("waitingConfirm", { amt: money(k.waiting) })}
              </div>
            )}
            <div className="mt-3">
              {data.shop.upiId ? (
                <Btn onClick={() => go("pay")} disabled={offline}>
                  {t("payNow")}
                </Btn>
              ) : (
                <p className="text-sm text-slate-600">{t("payAtShop")}</p>
              )}
            </div>
          </>
        ) : k.balance < -0.004 ? (
          <>
            <div className="text-sm text-slate-600">{t("advanceWithShop")}</div>
            <div className="text-3xl font-extrabold text-emerald-700">
              {money(-k.balance)}
            </div>
          </>
        ) : (
          <div className="py-2 text-lg font-bold text-emerald-700">
            {t("noUdhaar")}
          </div>
        )}
      </Card>

      {post && (
        <button onClick={() => go("shop")} className="text-left">
          <Card className="bg-orange-50 ring-orange-200">
            <div className="text-xs font-bold uppercase tracking-wide text-orange-800">
              {t("fromShop")} · {ago(t, post.createdAt)}
            </div>
            <div className="mt-1 font-semibold">{post.title}</div>
            {post.body && (
              <div className="line-clamp-2 text-sm text-slate-700">
                {post.body}
              </div>
            )}
            <div className="mt-1 text-sm font-semibold text-orange-800">
              {t("seeUpdates")} →
            </div>
          </Card>
        </button>
      )}

      <div className="grid grid-cols-2 gap-2">
        {bookings.length > 0 ? (
          <Btn kind="light" onClick={() => onBook(bookings[0].id)}>
            📦 {t("bookItems")}
          </Btn>
        ) : (
          <Btn kind="light" onClick={() => go("bills")}>
            🧾 {t("bills")}
          </Btn>
        )}
        {data.shop.phone ? (
          <a href={`tel:${data.shop.phone}`}>
            <Btn kind="light">📞 {t("callShop")}</Btn>
          </a>
        ) : (
          <Btn kind="light" onClick={() => go("shop")}>
            🏪 {t("aboutShop")}
          </Btn>
        )}
      </div>

      <div className="mt-1 flex items-center justify-between">
        <h2 className="text-base font-bold">{t("recent")}</h2>
        <button
          className="text-sm font-semibold text-emerald-700"
          onClick={() => go("bills")}
        >
          {t("allBills")} →
        </button>
      </div>
      {k.rows.length === 0 ? (
        <p className="text-sm text-slate-500">{t("nothingYet")}</p>
      ) : (
        <Card className="p-0">
          {[...k.rows]
            .reverse()
            .slice(0, 6)
            .map((r) => {
              const sale = r.kind === "sale" ? salesById.get(r.id) : undefined;
              return (
                <div
                  key={r.id}
                  className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">
                      {r.kind === "sale"
                        ? t("billNo", { no: shortNo(r.ref) })
                        : kindLabel(t, r.kind)}
                      {sale ? (
                        <span className="font-normal text-slate-600">
                          {" "}
                          · {itemsLine(sale)}
                        </span>
                      ) : r.kind === "payment" && r.ref ? (
                        <span className="font-normal text-slate-600">
                          {" "}
                          · {r.ref}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-xs text-slate-500">
                      {fmtDate(r.date)}
                      {r.kind === "sale" && sale && sale.credit > 0
                        ? ` · ${t("onUdhaar")}`
                        : ""}
                    </div>
                  </div>
                  <div
                    className={`whitespace-nowrap font-bold ${r.credit > 0 ? "text-emerald-700" : ""}`}
                  >
                    {r.credit > 0
                      ? `−${money(r.credit)}`
                      : `+${money(r.debit)}`}
                  </div>
                </div>
              );
            })}
        </Card>
      )}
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
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone;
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
    <Card className="bg-emerald-50 ring-emerald-200">
      <div className="font-bold">{t("installTitle")}</div>
      <p className="text-sm text-slate-700">{t("installBody")}</p>
      {help && <p className="mt-2 rounded-lg bg-white p-2 text-sm">{help}</p>}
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

/* ---------------- Bills ---------------- */

function Bills({ data, t }: { data: PortalData; t: T }) {
  const k = useKhata(data);
  const [seg, setSeg] = useState<"unpaid" | "all" | "pay">("unpaid");
  const [open, setOpen] = useState<Sale | null>(null);
  const salesById = new Map(data.sales.map((s) => [s.id, s]));
  const td = todayLocal();
  const sales = data.sales
    .filter((s) => s.status === "active")
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.billNo.localeCompare(a.billNo),
    );
  const pays = data.payments
    .filter((p) => p.direction === "in")
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div>
      <h1 className="mb-3 text-xl font-bold">{t("bills")}</h1>
      <Segs
        value={seg}
        onChange={setSeg}
        items={[
          ["unpaid", t("unpaid", { n: k.open.length })],
          ["all", t("allBills")],
          ["pay", t("payments")],
        ]}
      />
      {seg === "unpaid" &&
        (k.open.length === 0 ? (
          <p className="text-slate-500">{t("noUdhaar")}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {[...k.open].reverse().map((d) => {
              const s = salesById.get(d.docId);
              const late = d.dueDate < td;
              const days = daysBetween(td, d.dueDate);
              return (
                <Card key={d.docId}>
                  <button
                    className="w-full text-left"
                    onClick={() => s && setOpen(s)}
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-bold">
                          {s
                            ? t("billNo", { no: shortNo(d.no) })
                            : t("oldBalance")}
                        </div>
                        {s && (
                          <div className="truncate text-sm text-slate-600">
                            {itemsLine(s)}
                          </div>
                        )}
                        <div className="text-xs text-slate-500">
                          {fmtDate(d.date)} ·{" "}
                          {t("dueOn", { date: fmtDate(d.dueDate) })}
                          {d.paid > 0
                            ? ` · ${t("paidPart", { amt: money(d.paid) })}`
                            : ""}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-extrabold">
                          {d.paid > 0
                            ? t("left", { amt: money(d.due) })
                            : money(d.due)}
                        </div>
                        <span
                          className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${late ? "bg-red-100 text-red-800" : days <= 7 ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"}`}
                        >
                          {late
                            ? t("overdueTag")
                            : days === 0
                              ? t("dueToday")
                              : days <= 30
                                ? t("dueInDays", { n: days })
                                : t("notDueYet")}
                        </span>
                      </div>
                    </div>
                  </button>
                </Card>
              );
            })}
          </div>
        ))}
      {seg === "all" &&
        (sales.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <Card className="p-0">
            {sales.map((s) => {
              const d = k.docs.find((x) => x.docId === s.id);
              return (
                <button
                  key={s.id}
                  onClick={() => setOpen(s)}
                  className="flex w-full items-center gap-3 border-b border-slate-100 px-4 py-3 text-left last:border-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">
                      {t("billNo", { no: shortNo(s.billNo) })}{" "}
                      <span className="font-normal text-slate-500">
                        · {fmtDate(s.date)}
                      </span>
                    </div>
                    <div className="truncate text-sm text-slate-600">
                      {itemsLine(s)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold">{money(s.total)}</div>
                    <div
                      className={`text-xs ${d && d.due > 0 ? "text-amber-800" : "text-emerald-700"}`}
                    >
                      {d && d.due > 0
                        ? t("left", { amt: money(d.due) })
                        : t("paid")}
                    </div>
                  </div>
                </button>
              );
            })}
          </Card>
        ))}
      {seg === "pay" &&
        (pays.length === 0 ? (
          <p className="text-slate-500">{t("nothingYet")}</p>
        ) : (
          <Card className="p-0">
            {pays.map((p) => (
              <div
                key={p.id}
                className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {t("payment")} · {p.mode.toUpperCase()}
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {fmtDate(p.date)}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </div>
                </div>
                <div className="font-bold text-emerald-700">
                  {money(p.amount)}
                </div>
              </div>
            ))}
          </Card>
        ))}
      {open && <BillSheet sale={open} t={t} onClose={() => setOpen(null)} />}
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

function Pay({
  data,
  t,
  token,
  offline,
  onSent,
}: {
  data: PortalData;
  t: T;
  token: string;
  offline: boolean;
  onSent: () => void;
}) {
  const k = useKhata(data);
  const [pick, setPick] = useState<"overdue" | "full" | "other">(
    k.overdue > 0 ? "overdue" : "full",
  );
  const [other, setOther] = useState("");
  const amount =
    pick === "overdue"
      ? k.overdue
      : pick === "full"
        ? Math.max(k.balance, 0)
        : Math.round(Number(other || 0) * 100) / 100;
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
      <h1 className="text-xl font-bold">{t("payUdhaar")}</h1>
      <Card>
        <div className="mb-2 font-semibold">{t("howMuch")}</div>
        <div className="flex flex-col gap-2">
          {k.overdue > 0 && (
            <Choice
              on={pick === "overdue"}
              onClick={() => setPick("overdue")}
              label={t("overdueAmt")}
              value={money(k.overdue)}
            />
          )}
          <Choice
            on={pick === "full"}
            onClick={() => setPick("full")}
            label={t("fullBalance")}
            value={money(Math.max(k.balance, 0))}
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
                onChange={(e) =>
                  setOther(e.target.value.replace(/[^\d.]/g, ""))
                }
                placeholder="₹"
                className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-right"
              />
            }
          />
        </div>
        {shop.upiId ? (
          <div className="mt-3">
            <a
              href={uri || undefined}
              aria-disabled={!uri}
              className={!uri ? "pointer-events-none" : ""}
            >
              <Btn disabled={!uri}>
                {t("payWithUpi", { amt: money(amount) })}
              </Btn>
            </a>
            <p className="mt-1 text-center text-xs text-slate-500">
              {t("payHint")}
            </p>
            {qr && (
              <details className="mt-2 text-center text-sm">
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
          <p className="mt-3 text-sm text-slate-600">{t("payAtShop")}</p>
        )}
      </Card>
      <ProofForm
        t={t}
        token={token}
        offline={offline}
        amount={amount}
        onSent={onSent}
      />
      {pending.length > 0 && (
        <Card>
          <div className="font-semibold">{t("waitConfirm")}</div>
          {pending.map((r) => (
            <div key={r.id} className="text-sm text-slate-600">
              {money(r.amount)} · {r.ref} · {fmtDate(r.createdAt.slice(0, 10))}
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
      className={`flex min-h-[50px] cursor-pointer items-center gap-3 rounded-xl px-3 ring-1 ${on ? "bg-emerald-50 ring-2 ring-emerald-600" : "ring-slate-300"}`}
    >
      <span
        className={`h-5 w-5 shrink-0 rounded-full border-2 ${on ? "border-emerald-600 bg-emerald-600 shadow-[inset_0_0_0_3px_white]" : "border-slate-400"}`}
      />
      <span className="flex-1">{label}</span>
      <span className="font-bold">{value}</span>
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

function ProofForm({
  t,
  token,
  offline,
  amount,
  onSent,
}: {
  t: T;
  token: string;
  offline: boolean;
  amount: number;
  onSent: () => void;
}) {
  const [paid, setPaid] = useState("");
  const [ref, setRef] = useState("");
  const [note, setNote] = useState("");
  const [shot, setShot] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const amt = paid ? Math.round(Number(paid) * 100) / 100 : amount;
  const send = async () => {
    if (!(amt > 0)) return setErr(t("errAmount"));
    if (!refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await submitRequest(token, {
        kind: "payment",
        amount: amt,
        ref: cleanRef(ref),
        note: note.trim(),
        screenshot: shot || null,
      });
      setDone(true);
      setRef("");
      setNote("");
      setShot("");
      setPaid("");
      onSent();
    } catch (e) {
      setErr(sendError(t, e));
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <Card className="bg-emerald-50 ring-emerald-200">
        <p className="font-semibold text-emerald-900">✓ {t("sentWait")}</p>
      </Card>
    );
  return (
    <Card>
      <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
        {t("afterPay")}
      </div>
      <div className="mt-1 font-semibold">{t("addProof")}</div>
      <p className="text-sm text-slate-600">{t("proofHint")}</p>
      <div className="mt-3 flex flex-col gap-3">
        <label className="text-sm font-semibold">
          {t("amountPaid")}
          <input
            inputMode="decimal"
            value={paid}
            placeholder={amount > 0 ? String(amount) : "₹"}
            onChange={(e) => setPaid(e.target.value.replace(/[^\d.]/g, ""))}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-normal"
          />
        </label>
        <label className="text-sm font-semibold">
          {t("refNo")}
          <input
            id="k-ref"
            inputMode="text"
            autoComplete="off"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            placeholder="6331 0042 1187"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-normal tracking-wider"
          />
        </label>
        <Shot t={t} value={shot} onChange={setShot} onError={setErr} />
        <label className="text-sm font-semibold">
          {t("note")}
          <input
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-base font-normal"
          />
        </label>
        {err && <p className="text-sm text-red-700">{err}</p>}
        <Btn onClick={send} disabled={busy || offline}>
          {busy ? t("sending") : t("sendProof")}
        </Btn>
      </div>
    </Card>
  );
}

function RequestList({ t, list }: { t: T; list: PortalRequest[] }) {
  if (list.length === 0) return null;
  return (
    <Card className="p-0">
      {list.map((r) => (
        <div
          key={r.id}
          className="border-b border-slate-100 px-4 py-3 last:border-0"
        >
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 font-semibold">
              {r.kind === "booking"
                ? `${r.item} × ${r.qty}`
                : `${money(r.amount)} · ${r.ref}`}
            </div>
            <StatusTag t={t} s={r.status} />
          </div>
          <div className="text-xs text-slate-500">
            {fmtDate(r.createdAt.slice(0, 10))}
            {r.kind === "booking" && r.advance > 0
              ? ` · ${t("advanceAmt", { amt: money(r.advance) })}`
              : ""}
          </div>
          {r.reply && (
            <div className="mt-1 rounded-lg bg-slate-50 px-2 py-1 text-sm">
              {t("shopReply", { text: r.reply })}
            </div>
          )}
        </div>
      ))}
    </Card>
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

function ShopTab({
  data,
  t,
  onBook,
}: {
  data: PortalData;
  t: T;
  onBook: (id: string) => void;
}) {
  const [seg, setSeg] = useState<"updates" | "stock" | "about">("updates");
  const items: ["updates" | "stock" | "about", string][] = [
    ["updates", t("updates")],
  ];
  if (data.stock.length) items.push(["stock", t("stock")]);
  items.push(["about", t("aboutShop")]);
  return (
    <div>
      <h1 className="mb-3 text-xl font-bold">{t("shop")}</h1>
      <Segs value={seg} onChange={setSeg} items={items} />
      {seg === "updates" &&
        (data.posts.length === 0 ? (
          <p className="text-slate-500">{t("noUpdates")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {data.posts.map((p) => (
              <PostCard key={p.id} p={p} t={t} onBook={onBook} />
            ))}
          </div>
        ))}
      {seg === "stock" && (
        <Card className="p-0">
          <div className="border-b border-slate-100 px-4 py-2 text-xs font-bold uppercase tracking-wide text-slate-500">
            {t("stockToday")}
          </div>
          {data.stock.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0"
            >
              <div className="min-w-0 flex-1 font-semibold">{s.name}</div>
              {s.rate != null && s.rate > 0 && (
                <div className="text-sm text-slate-600">{money(s.rate)}</div>
              )}
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.inStock ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}
              >
                {s.inStock ? t("inStock") : t("outStock")}
              </span>
            </div>
          ))}
        </Card>
      )}
      {seg === "about" && <About data={data} t={t} />}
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
  const pic = p.image || thumb;
  const tone =
    p.kind === "booking"
      ? "bg-emerald-100 text-emerald-800"
      : p.kind === "offer"
        ? "bg-orange-100 text-orange-800"
        : p.kind === "video"
          ? "bg-red-100 text-red-800"
          : p.kind === "notice"
            ? "bg-sky-100 text-sky-800"
            : "bg-violet-100 text-violet-800";
  return (
    <Card className="overflow-hidden p-0">
      {pic && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={pic}
          alt=""
          className="aspect-[2/1] w-full bg-slate-100 object-cover"
          loading="lazy"
        />
      )}
      <div className="p-4">
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`rounded-full px-2 py-0.5 font-bold uppercase ${tone}`}
          >
            {t(("k_" + p.kind) as KKey)}
          </span>
          <span className="text-slate-500">{ago(t, p.createdAt)}</span>
          {p.till && (
            <span className="text-slate-500">
              · {t("till", { date: fmtDate(p.till) })}
            </span>
          )}
        </div>
        <div className="mt-1 text-lg font-bold">{p.title}</div>
        {p.body && (
          <p className="whitespace-pre-line text-sm text-slate-700">{p.body}</p>
        )}
        <div className="mt-3 flex gap-2">
          {p.kind === "booking" && (
            <Btn onClick={() => onBook(p.id)}>{t("bookNow")}</Btn>
          )}
          {p.link && (
            <a
              href={p.link}
              target="_blank"
              rel="noreferrer"
              className="flex-1"
            >
              <Btn kind={p.kind === "booking" ? "light" : "main"}>
                {p.kind === "video" ? `▶ ${t("watchVideo")}` : t("openLink")}
              </Btn>
            </a>
          )}
        </div>
      </div>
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

function Book({
  data,
  t,
  token,
  offline,
  postId,
  setPostId,
  onSent,
}: {
  data: PortalData;
  t: T;
  token: string;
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
      <h1 className="text-xl font-bold">{t("advanceBooking")}</h1>
      {open.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {open.map((p) => (
            <button
              key={p.id}
              onClick={() => setPostId(p.id)}
              className={`rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ${p.id === post?.id ? "bg-emerald-700 text-white ring-emerald-700" : "ring-slate-300"}`}
            >
              {p.itemName || p.title}
            </button>
          ))}
        </div>
      )}
      {post ? (
        <BookForm
          key={post.id}
          post={post}
          data={data}
          t={t}
          token={token}
          offline={offline}
          onSent={onSent}
        />
      ) : (
        <p className="text-slate-500">{t("noBookingOpen")}</p>
      )}
      {mine.length > 0 && (
        <>
          <h2 className="mt-2 text-base font-bold">{t("myBookings")}</h2>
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
  token,
  offline,
  onSent,
}: {
  post: Post;
  data: PortalData;
  t: T;
  token: string;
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
  const send = async () => {
    if (!(qty > 0) || qty > max) return setErr(t("errQty"));
    const online = advance > 0 && !!shop.upiId; // without the shop's UPI the advance is paid at the shop
    if (online && !refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await submitRequest(token, {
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
      <Card className="bg-emerald-50 ring-emerald-200">
        <p className="font-semibold text-emerald-900">✓ {t("bookSent")}</p>
      </Card>
    );
  return (
    <Card>
      <div className="text-xs font-bold uppercase tracking-wide text-emerald-800">
        {post.till
          ? t("bookingOpenTill", { date: fmtDate(post.till) })
          : t("bookingOpen")}
      </div>
      <div className="mt-1 text-xl font-bold">
        {post.itemName || post.title}
      </div>
      <div className="text-sm text-slate-600">
        {[
          post.pickupFrom
            ? t("pickupFrom", { date: fmtDate(post.pickupFrom) })
            : "",
          post.maxQty ? t("upTo", { n: post.maxQty }) : "",
          t("finalRate"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {post.body && (
        <p className="mt-1 whitespace-pre-line text-sm text-slate-700">
          {post.body}
        </p>
      )}
      <div className="mt-3 text-sm font-semibold">
        {t("howMany")}
        {post.unitLabel ? ` (${post.unitLabel})` : ""}
      </div>
      <div className="mt-1 flex items-center gap-3">
        <button
          aria-label="−"
          className="h-12 w-12 rounded-xl text-2xl font-bold ring-1 ring-slate-300"
          onClick={() => setQty((q) => Math.max(1, q - 1))}
        >
          −
        </button>
        <input
          inputMode="numeric"
          value={qty}
          onChange={(e) =>
            setQty(
              Math.max(
                0,
                Math.min(max, Number(e.target.value.replace(/\D/g, "")) || 0),
              ),
            )
          }
          className="h-12 w-20 rounded-xl border border-slate-300 text-center text-xl font-bold"
        />
        <button
          aria-label="+"
          className="h-12 w-12 rounded-xl text-2xl font-bold ring-1 ring-slate-300"
          onClick={() => setQty((q) => Math.min(max, q + 1))}
        >
          +
        </button>
      </div>
      <label className="mt-3 block text-sm font-semibold">
        {t("note")}
        <input
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-base font-normal"
        />
      </label>
      {advance > 0 && (
        <div className="mt-3 rounded-xl bg-orange-50 p-3 ring-1 ring-orange-200">
          <div className="flex items-center justify-between font-bold">
            <span>{t("advance", { pct })}</span>
            <span>{money(advance)}</span>
          </div>
          <p className="text-xs text-slate-600">
            {t("atRate", { rate: money(rate) })}
          </p>
          {uri ? (
            <>
              <a href={uri} className="mt-2 block">
                <Btn kind="light">
                  {t("payWithUpi", { amt: money(advance) })}
                </Btn>
              </a>
              <label className="mt-3 block text-sm font-semibold">
                {t("refNo")}
                <input
                  id="k-book-ref"
                  value={ref}
                  autoComplete="off"
                  onChange={(e) => setRef(e.target.value)}
                  placeholder="6331 0042 1187"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-3 text-base font-normal tracking-wider"
                />
              </label>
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
              ? t("bookPay", { amt: money(advance) })
              : t("book")}
        </Btn>
      </div>
    </Card>
  );
}
