"use client";

// The Kisan app's shop: browse, product page, cart, UPI payment and orders.
// The farmer pays the shop's own UPI ID in full; the shop looks for the money and confirms (the app cannot see it).
// A shop without a UPI ID takes the order here and the money at the counter.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";
import { addDays, fmtDate } from "@/lib/calc";
import { cancelOrder, checkout, cleanRef, dueAtShop, givenValue, groupPacks, indiaDate, isToken, ORDER_DAYS, orderLines, orderTotal, packOf, payOrder, photoUrl, planOrder, refLooksRight, tokenOf, type PortalData, type PortalRequest, type ShopItem } from "@/lib/kisan";
import type { KKey } from "@/lib/kisanText";
import { upiUri } from "@/lib/ops2";
import { lookOf } from "@/lib/productLook";
import { matchScore } from "@/lib/search";
import { Icon } from "@/components/icons";
import { PackArt } from "./PackArt";
import { AUTH, Btn, Card, CART_KEY, rs, sendError, Shot, store, when, type T } from "./parts";

export type ShopView =
  | { v: "home" }
  | { v: "list"; cat: string }
  | { v: "product"; id: string }
  | { v: "cart" }
  | { v: "pay"; id: string; amount: number; total?: number }
  | { v: "order"; id: string };
export type Go = (view: ShopView, replace?: boolean) => void;

const CATS = ["seed", "fertilizer", "pesticide", "bio", "other"] as const;
const catOf = (x: ShopItem) => ((CATS as readonly string[]).includes(x.category ?? "") ? x.category! : "other");
const catName = (t: T, c: string) => t(`cat_${c}` as KKey);
const canBuy = (x: ShopItem) => x.inStock && (x.rate ?? 0) > 0;
const MAX_QTY = 999;

/* ---------------- Cart ---------------- */

let cartMemory = ""; // for phones that do not let the page save anything
const cartWatchers = new Set<() => void>();
const readCart = () => store(CART_KEY) || cartMemory;
function saveCart(cart: Record<string, number>) {
  cartMemory = Object.keys(cart).length ? JSON.stringify(cart) : "";
  store(CART_KEY, cartMemory);
  cartWatchers.forEach((f) => f());
}
/** Another farmer's link was opened on this phone: his cart is not this one's. */
export function resetCart() {
  saveCart({});
}
export function useCart() {
  const raw = useSyncExternalStore(
    (f) => {
      cartWatchers.add(f);
      return () => cartWatchers.delete(f);
    },
    readCart,
    () => "",
  );
  const cart = useMemo(() => {
    try {
      const c = JSON.parse(raw || "{}") as Record<string, unknown>;
      return Object.fromEntries(Object.entries(c).filter((x): x is [string, number] => Number.isInteger(x[1]) && (x[1] as number) > 0));
    } catch {
      return {};
    }
  }, [raw]);
  const setQty = (id: string, n: number) => {
    const next = { ...cart };
    if (n > 0) next[id] = Math.min(MAX_QTY, n);
    else delete next[id];
    saveCart(next);
  };
  return { cart, setQty };
}
/** What is in the cart and can be bought now (the server checks again at payment). */
export function cartLines(stock: ShopItem[], cart: Record<string, number>): ShopItem[] {
  return stock.filter((x) => canBuy(x) && cart[x.id] > 0);
}

/* ---------------- Pictures ---------------- */

/** One plain example of each kind, for the category buttons. */
const SAMPLE: Record<string, { name?: string; technical?: string; category: string; unit: string }> = {
  seed: { name: "Soybean", category: "seed", unit: "pkt" },
  fertilizer: { name: "NPK", category: "fertilizer", unit: "bag" },
  pesticide: { technical: "Imidacloprid", category: "pesticide", unit: "btl" },
  bio: { category: "bio", unit: "btl" },
  other: { category: "other", unit: "pkt" },
};

/** The shop's photo; until there is one (and while it loads), a drawing of the pack. */
function Picture({ x, art, large, className = "" }: { x: Pick<ShopItem, "category" | "unit" | "photo" | "name" | "technical">; art: number; large?: boolean; className?: string }) {
  const [bad, setBad] = useState("");
  return (
    <span className={`relative flex shrink-0 items-center justify-center overflow-hidden ${className}`} style={{ background: lookOf(x).tint }}>
      <PackArt x={x} size={art} />
      {x.photo && bad !== x.photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl(x.photo, large ? "l" : "s")} alt="" loading={large ? "eager" : "lazy"} decoding="async" onError={() => setBad(x.photo!)} className="absolute inset-0 h-full w-full bg-white object-contain" />
      )}
    </span>
  );
}

/* ---------------- Small parts ---------------- */

function Stepper({ qty, name, t, onChange, solid = false }: { qty: number; name: string; t: T; onChange: (n: number) => void; solid?: boolean }) {
  const side = "h-11 w-10 shrink-0 text-xl leading-none";
  return (
    <div className={`flex h-11 items-center overflow-hidden rounded-[11px] ${solid ? "w-full justify-between bg-[var(--shop)] text-white" : "border-[1.5px] border-[var(--shop)] text-[var(--shop)]"}`}>
      <button aria-label={`${name} −`} className={side} onClick={() => onChange(qty - 1)}>−</button>
      <input
        inputMode="numeric"
        aria-label={`${name}: ${t("howMany")}`}
        value={qty}
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "").slice(0, 3)) || 0)}
        className="h-11 w-10 min-w-0 bg-transparent text-center text-base font-bold outline-none"
      />
      <button aria-label={`${name} +`} className={side} onClick={() => onChange(qty + 1)}>+</button>
    </div>
  );
}

function Price({ x, big }: { x: ShopItem; big?: boolean }) {
  const rate = x.rate ?? 0;
  if (!(rate > 0)) return null;
  const mrp = x.mrp ?? 0;
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5">
      <span className={`font-bold ${big ? "text-[28px] leading-tight" : "text-[17px]"}`}>{rs(rate)}</span>
      {mrp > rate + 0.004 && <s className={`text-slate-500 ${big ? "text-base" : "text-[13px]"}`}>{rs(mrp)}</s>}
    </span>
  );
}

/** What stands for a product with many pack sizes: the smallest one that can be bought. */
const lead = (g: ShopItem[]) => g.find(canBuy) ?? g.find((x) => x.inStock) ?? g[0];
const titleOf = (g: ShopItem[]) => (g.length > 1 ? packOf(g[0].name).base : g[0].name);
/** Things that can be bought first, then items without a rate, then those out of stock. */
const rank = (g: ShopItem[]) => (g.some(canBuy) ? 0 : g.some((x) => x.inStock) ? 1 : 2);
const heat = (g: ShopItem[]) => Math.min(...g.map((x) => x.hot ?? 99));

interface ShopProps {
  data: PortalData;
  t: T;
  go: Go;
  cart: Record<string, number>;
  setQty: (id: string, n: number) => void;
}

/** Add, or − n +, or "Choose pack", or call the shop when it cannot be bought here. */
function BuyButton({ g, t, go, cart, setQty, phone, wide }: Omit<ShopProps, "data"> & { g: ShopItem[]; phone: string; wide?: boolean }) {
  const x = lead(g);
  const name = titleOf(g);
  const line = `h-11 rounded-[11px] px-4 text-[15px] font-bold ${wide ? "w-full" : ""}`;
  if (!canBuy(x)) {
    if (!phone) return null;
    return (
      <a href={`tel:${phone}`} aria-label={`${name}: ${t("callShop")}`} className={`flex items-center justify-center border border-slate-300 text-sm font-semibold text-slate-900 ${line}`}>
        {t("callShop")}
      </a>
    );
  }
  const buyable = g.filter(canBuy);
  if (buyable.length > 1) {
    const n = g.reduce((s, y) => s + (cart[y.id] ?? 0), 0);
    return (
      <button aria-label={`${name}: ${t("choosePack")}`} onClick={() => go({ v: "product", id: x.id })} className={`border-[1.5px] border-[var(--shop)] text-[var(--shop)] ${line}`}>
        {n ? t("inCart", { n }) : t("choosePack")}
      </button>
    );
  }
  if (cart[x.id] > 0) return <Stepper solid={wide} qty={cart[x.id]} name={x.name} t={t} onChange={(n) => setQty(x.id, n)} />;
  return (
    <button aria-label={`${x.name}: ${t("ordAdd")}`} onClick={() => setQty(x.id, 1)} className={`border-[1.5px] border-[var(--shop)] text-[var(--shop)] ${line}`}>
      {t("ordAdd")}
    </button>
  );
}

function StockLine({ g, t }: { g: ShopItem[]; t: T }) {
  const x = lead(g);
  if (!x.inStock) return <span className="text-[13px] font-semibold text-orange-800">{t("outStock")}</span>;
  if (!canBuy(x)) return <span className="text-[13px] leading-snug text-slate-600">{t("askRate")}</span>;
  if (x.few && g.length === 1) return <span className="text-[13px] font-semibold text-orange-800">{t("onlyLeft", { n: x.few })}</span>;
  if (g.length > 1) return <span className="text-[13px] text-slate-600">{t("packsN", { n: g.length })}</span>;
  return null;
}

function Tile({ g, ...p }: { g: ShopItem[] } & ShopProps) {
  const x = lead(g);
  const off = canBuy(x) && (x.mrp ?? 0) > (x.rate ?? 0) + 0.99 ? (x.mrp ?? 0) - (x.rate ?? 0) : 0;
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-[16px] border border-slate-200 bg-white">
      <button onClick={() => p.go({ v: "product", id: x.id })} className="block w-full text-left">
        <span className="relative block">
          <Picture x={x} art={92} className="h-[124px] w-full" />
          {off > 0 && <span className="absolute left-2 top-2 rounded-[7px] bg-emerald-800 px-1.5 py-0.5 text-xs font-bold text-white">{p.t("offAmt", { amt: rs(Math.round(off)) })}</span>}
        </span>
        <span className="flex flex-col gap-0.5 px-3 pt-2.5">
          {x.company && <span className="truncate text-xs text-slate-500">{x.company}</span>}
          <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{titleOf(g)}</span>
          <Price x={x} />
          <StockLine g={g} t={p.t} />
        </span>
      </button>
      <div className="mt-auto px-3 pb-3 pt-2.5">
        <BuyButton g={g} t={p.t} go={p.go} cart={p.cart} setQty={p.setQty} phone={p.data.shop.phone} wide />
      </div>
    </article>
  );
}

function Row({ g, ...p }: { g: ShopItem[] } & ShopProps) {
  const x = lead(g);
  return (
    <article className="flex gap-3.5 rounded-[16px] border border-slate-200 bg-white p-3">
      <button aria-label={titleOf(g)} onClick={() => p.go({ v: "product", id: x.id })} className="shrink-0">
        <Picture x={x} art={72} className="h-[116px] w-24 rounded-[12px]" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <button onClick={() => p.go({ v: "product", id: x.id })} className="block text-left">
          {x.company && <span className="block truncate text-xs text-slate-500">{x.company}</span>}
          <span className="block text-base font-semibold leading-snug">{titleOf(g)}</span>
          <Price x={x} />
          <StockLine g={g} t={p.t} />
        </button>
        <div className="mt-auto flex justify-end pt-2">
          <BuyButton g={g} t={p.t} go={p.go} cart={p.cart} setQty={p.setQty} phone={p.data.shop.phone} />
        </div>
      </div>
    </article>
  );
}

const Grid = ({ groups, ...p }: { groups: ShopItem[][] } & ShopProps) => (
  <div className="grid grid-cols-2 gap-3">
    {groups.map((g) => (
      <Tile key={g[0].id} g={g} {...p} />
    ))}
  </div>
);

/* ---------------- Shop home ---------------- */

export function ShopHome(p: ShopProps & { onAbout: () => void }) {
  const { data, t, go } = p;
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(20);
  const stock = data.stock;
  const groups = useMemo(() => groupPacks(stock).sort((a, b) => rank(a) - rank(b) || heat(a) - heat(b) || titleOf(a).localeCompare(titleOf(b))), [stock]);
  const again = useMemo(() => {
    const ids: string[] = [];
    for (const s of [...data.sales].filter((x) => x.status === "active").sort((a, b) => b.date.localeCompare(a.date)))
      for (const i of s.items) if (!ids.includes(i.productId)) ids.push(i.productId);
    return ids.map((id) => stock.find((x) => x.id === id)).filter((x): x is ShopItem => !!x && canBuy(x)).slice(0, 8);
  }, [data.sales, stock]);
  const hot = groups.filter((g) => g.some(canBuy) && heat(g) < 99).sort((a, b) => heat(a) - heat(b)).slice(0, 4);
  const cats = CATS.filter((c) => stock.some((x) => catOf(x) === c));
  const banner = data.posts.find((x) => x.kind === "offer") ?? data.posts.find((x) => x.kind === "banner" && x.image);
  const found = q.trim() ? groups.filter((g) => g.some((x) => matchScore(q, [x.name, x.nameLocal ?? "", x.company ?? "", x.technical ?? ""]) > 0)) : [];
  if (!stock.length) return <p className="py-16 text-center text-slate-600">{t("ordNoItems")}</p>;
  return (
    <div className="flex flex-col gap-5">
      <label className="-mx-4 -mt-3 flex items-center gap-2.5 border-b border-slate-200 bg-white px-4 pb-3">
        <span className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-[12px] bg-slate-100 px-3.5">
          <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-slate-600">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M16 16l4.5 4.5" />
          </svg>
          <input id="k-shop-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("storeSearch")} placeholder={t("storeSearch")} className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-500" />
        </span>
      </label>

      {q.trim() ? (
        <div id="k-shop-found" className="flex flex-col gap-3">
          <p className="text-sm text-slate-600">{found.length ? t("itemsN", { n: found.length }) : t("ordNoMatch")}</p>
          {found.slice(0, 40).map((g) => (
            <Row key={g[0].id} g={g} {...p} />
          ))}
        </div>
      ) : (
        <>
          {cats.length > 1 && (
            <nav aria-label={t("allItems")} className="grid grid-cols-4 gap-2.5">
              {cats.map((c) => (
                <button key={c} id={`k-cat-${c}`} onClick={() => go({ v: "list", cat: c })} className="flex min-w-0 flex-col items-center gap-1.5 text-[13px] font-semibold">
                  <span className="flex h-[76px] w-full items-center justify-center rounded-[16px]" style={{ background: lookOf(SAMPLE[c]).tint }}>
                    <PackArt x={SAMPLE[c]} size={52} />
                  </span>
                  <span className="max-w-full truncate">{catName(t, c)}</span>
                </button>
              ))}
            </nav>
          )}
          {banner && (
            <div id="k-shop-banner" className="relative flex min-h-[128px] flex-col justify-end overflow-hidden rounded-[18px] bg-[#0F4D34] p-4 text-white">
              {banner.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={banner.image} alt="" className="absolute inset-0 h-full w-full object-cover" />
              )}
              {banner.image && <span className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent" />}
              <span className="relative text-xl font-bold leading-tight">{banner.title}</span>
              {banner.body && <span className="relative mt-1 line-clamp-2 text-sm">{banner.body}</span>}
              {banner.till && <span className="relative mt-1 text-xs">{t("till", { date: fmtDate(banner.till) })}</span>}
            </div>
          )}
          {again.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-bold">{t("boughtBefore")}</h2>
              <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
                {again.map((x) => (
                  <div key={x.id} className="flex w-[210px] shrink-0 snap-start items-center gap-2.5 rounded-[14px] border border-slate-200 bg-white p-2.5">
                    <button aria-label={x.name} onClick={() => go({ v: "product", id: x.id })}>
                      <Picture x={x} art={38} className="h-[60px] w-[52px] rounded-[10px]" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">{x.name}</div>
                      <div className="text-sm font-bold">{rs(x.rate!)}</div>
                      <button onClick={() => p.setQty(x.id, (p.cart[x.id] ?? 0) + 1)} className="min-h-[32px] text-sm font-bold text-[var(--shop)]">
                        {p.cart[x.id] ? t("inCart", { n: p.cart[x.id] }) : `+ ${t("ordAdd")}`}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
          {hot.length > 1 && (
            <section id="k-hot" className="flex flex-col gap-3">
              <h2 className="text-lg font-bold">{t("hotNow")}</h2>
              <Grid groups={hot} {...p} />
            </section>
          )}
          <section id="k-all" className="flex flex-col gap-3">
            <h2 className="text-lg font-bold">{t("allItems")}</h2>
            <Grid groups={groups.slice(0, shown)} {...p} />
            {groups.length > shown && (
              <Btn kind="light" onClick={() => setShown(shown + 40)}>
                {t("showMore")}
              </Btn>
            )}
          </section>
          <button id="k-about" onClick={p.onAbout} className="flex min-h-[52px] items-center gap-3 rounded-[14px] border border-slate-200 bg-white px-4 text-left text-[15px] font-semibold">
            <Icon name="store" size={20} />
            <span className="flex-1">{t("shopInfo")}</span>
            <Icon name="chevron" size={18} className="-rotate-90" />
          </button>
        </>
      )}
    </div>
  );
}

/* ---------------- One category ---------------- */

export function ShopList({ cat, ...p }: ShopProps & { cat: string }) {
  const { data, t } = p;
  const [pick, setPick] = useState(""); // "" = all, "+" = in stock, else a company
  const [sort, setSort] = useState<"hot" | "low" | "name">("hot");
  const all = groupPacks(data.stock.filter((x) => catOf(x) === cat));
  const companies = [...new Set(all.map((g) => g[0].company ?? "").filter(Boolean))].sort();
  const list = all
    .filter((g) => (pick === "" ? true : pick === "+" ? g.some((x) => x.inStock) : (g[0].company ?? "") === pick))
    .sort((a, b) => {
      if (sort === "name") return titleOf(a).localeCompare(titleOf(b));
      const r = rank(a) - rank(b);
      if (r) return r;
      return sort === "low" ? (lead(a).rate ?? 1e9) - (lead(b).rate ?? 1e9) : heat(a) - heat(b) || titleOf(a).localeCompare(titleOf(b));
    });
  const chip = (v: string, label: string) => (
    <button key={v} onClick={() => setPick(v)} aria-pressed={pick === v} className={`h-11 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-semibold ${pick === v ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>
      {label}
    </button>
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4" style={{ scrollbarWidth: "none" }}>
        {chip("", t("fAll"))}
        {chip("+", t("inStock"))}
        {companies.map((c) => chip(c, c))}
      </div>
      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>{t("itemsN", { n: list.length })}</span>
        <select aria-label={t("sortBy")} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-11 rounded-[10px] bg-transparent pr-1 text-sm font-semibold text-slate-900">
          <option value="hot">{t("sortHot")}</option>
          <option value="low">{t("sortLow")}</option>
          <option value="name">{t("sortName")}</option>
        </select>
      </div>
      {list.map((g) => (
        <Row key={g[0].id} g={g} {...p} />
      ))}
    </div>
  );
}

/* ---------------- Product page ---------------- */

export function ProductPage({ id, pays, ...p }: ShopProps & { id: string; pays: boolean }) {
  const { data, t, go, cart, setQty } = p;
  const x = data.stock.find((y) => y.id === id);
  if (!x) return <p className="py-16 text-center text-slate-600">{t("ordGoneSome")}</p>;
  const group = groupPacks(data.stock).find((g) => g.some((y) => y.id === id)) ?? [x];
  const cat = catOf(x);
  const rate = x.rate ?? 0;
  const save = (x.mrp ?? 0) - rate;
  const others = groupPacks(data.stock.filter((y) => catOf(y) === cat))
    .filter((g) => g.some(canBuy) && !g.some((y) => y.id === id))
    .sort((a, b) => heat(a) - heat(b))
    .slice(0, 4);
  const facts: [string, string][] = [
    [t("contains"), x.technical ?? ""],
    [t("company"), x.company ?? ""],
    [t("packSize"), packOf(x.name).pack],
  ];
  const pack = "h-12 min-w-[84px] rounded-[12px] px-3 text-[15px] font-bold";
  return (
    <div className="-mx-4 -mt-3">
      <Picture key={x.id} x={x} art={210} large className="aspect-[4/3] w-full" />
      {!x.photo && <p id="k-drawing" className="bg-white px-4 pt-2.5 text-[13px] text-slate-600">{t("drawnPack")}</p>}
      <div className="flex flex-col gap-3.5 border-b border-slate-200 bg-white px-4 pb-5 pt-4">
        <div>
          <div className="text-sm text-slate-600">{[x.company, catName(t, cat)].filter(Boolean).join(" · ")}</div>
          <h1 className="text-2xl font-bold leading-tight">{x.name}</h1>
          {x.nameLocal && <div className="text-[15px] text-slate-600">{x.nameLocal}</div>}
        </div>
        {rate > 0 ? (
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2.5">
              <Price x={x} big />
              {save > 0.99 && <span className="text-sm font-bold text-emerald-800">{t("youSaveAmt", { amt: rs(Math.round(save)) })}</span>}
            </div>
            <div className="text-[13px] text-slate-600">{t("inclGst")}</div>
          </div>
        ) : (
          <div className="text-base font-semibold">{t("askRate")}</div>
        )}
        {group.length > 1 && (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">{t("packSize")}</span>
            <div id="k-packs" className="flex flex-wrap gap-2.5">
              {group.map((y) => (
                <button
                  key={y.id}
                  aria-pressed={y.id === id}
                  onClick={() => y.id !== id && go({ v: "product", id: y.id }, true)}
                  className={`${pack} ${y.id === id ? "border-2 border-[var(--shop)] text-[var(--shop)]" : "border border-slate-300 bg-white"} ${canBuy(y) ? "" : "text-slate-500"}`}
                >
                  {packOf(y.name).pack}
                </button>
              ))}
            </div>
          </div>
        )}
        {!x.inStock ? (
          <p className="rounded-[12px] bg-orange-50 px-3.5 py-3 text-sm text-orange-900">{t("outNow")}</p>
        ) : (
          rate > 0 && (
            <div className="flex items-center gap-3 rounded-[12px] bg-emerald-50 px-3.5 py-3 text-sm leading-snug text-emerald-950">
              <Icon name="store" size={22} className="shrink-0" />
              <span>
                <b className="block">{x.few ? t("onlyLeft", { n: x.few }) : t("inShopNow")}</b>
                {t(pays ? "inStockPay" : "inStockShop")}
              </span>
            </div>
          )
        )}
      </div>
      <div className="flex flex-col gap-5 px-4 pt-4">
        <Card>
          <h2 className="text-[17px] font-bold">{t("aboutItem")}</h2>
          <dl className="mt-2 grid grid-cols-[110px_1fr] gap-y-2 text-sm">
            {facts
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-slate-600">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
          </dl>
          {(cat === "pesticide" || cat === "bio") && <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{t("medNote")}</p>}
          {cat === "fertilizer" && <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{t("fertNote")}</p>}
        </Card>
        {others.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-[17px] font-bold">{t("moreIn", { cat: catName(t, cat) })}</h2>
            <Grid groups={others} {...p} />
          </section>
        )}
      </div>
      <Bar>
        {!canBuy(x) ? (
          data.shop.phone ? (
            <a href={`tel:${data.shop.phone}`} className="flex-1">
              <Btn>
                <span className="inline-flex items-center gap-2">
                  <Icon name="phone" size={18} />
                  {t("callShop")}
                </span>
              </Btn>
            </a>
          ) : null
        ) : cart[x.id] > 0 ? (
          <>
            <div className="w-[150px] shrink-0">
              <Stepper solid qty={cart[x.id]} name={x.name} t={t} onChange={(n) => setQty(x.id, n)} />
            </div>
            <div className="flex-1">
              <Btn onClick={() => go({ v: "cart" })}>{t("viewCart")}</Btn>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1">
              <Btn kind="line" onClick={() => setQty(x.id, 1)}>
                {t("addCart")}
              </Btn>
            </div>
            <div className="flex-1">
              <Btn
                onClick={() => {
                  setQty(x.id, 1);
                  go({ v: "cart" });
                }}
              >
                {t("buyNow")}
              </Btn>
            </div>
          </>
        )}
      </Bar>
    </div>
  );
}

/** The buttons fixed at the bottom of product, cart and payment (the tab bar is hidden there). */
function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed bottom-0 left-1/2 z-20 flex w-full max-w-md -translate-x-1/2 items-center gap-3 border-t border-slate-200 bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
      {children}
    </div>
  );
}

/** "3 items · ₹1,153 · View cart" above the tab bar while browsing. */
export function CartBar({ lines, cart, t, go }: { lines: ShopItem[]; cart: Record<string, number>; t: T; go: Go }) {
  if (!lines.length) return null;
  const n = lines.reduce((s, x) => s + cart[x.id], 0);
  return (
    <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-1/2 z-20 w-full max-w-md -translate-x-1/2 px-4 pb-2">
      <button id="k-cart-bar" onClick={() => go({ v: "cart" })} className="flex h-14 w-full items-center justify-between rounded-[14px] bg-[var(--shop)] px-4 text-white shadow-lg">
        <span className="text-[15px] font-semibold">
          {t("itemsN", { n })} · {rs(sum(lines, cart).pay)}
        </span>
        <span className="text-base font-bold">{t("viewCart")}</span>
      </button>
    </div>
  );
}

/** Whole rupees, exactly as the server and the bill count it. */
function sum(lines: ShopItem[], cart: Record<string, number>) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rate = r2(lines.reduce((s, x) => s + (x.rate ?? 0) * cart[x.id], 0));
  const mrp = r2(lines.reduce((s, x) => s + Math.max(x.mrp ?? 0, x.rate ?? 0) * cart[x.id], 0));
  const pay = Math.round(rate + 1e-9);
  return { mrp, save: r2(mrp - rate), round: r2(pay - rate), pay };
}

/* ---------------- Cart ---------------- */

export function CartPage({ pays, offline, onSent, ...p }: ShopProps & { pays: boolean; offline: boolean; onSent: () => void }) {
  const { data, t, go, cart, setQty } = p;
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = cartLines(data.stock, cart);
  const gone = Object.keys(cart).filter((id) => !lines.some((x) => x.id === id));
  const s = sum(lines, cart);
  const n = lines.reduce((a, x) => a + cart[x.id], 0);
  const next = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await checkout(AUTH.token, AUTH.pin, lines.map((x) => ({ id: x.id, qty: cart[x.id] })), note.trim());
      onSent();
      if (r.amount > 0) go({ v: "pay", id: r.id, amount: r.amount, total: r.total });
      else {
        const rest = { ...cart };
        lines.forEach((x) => delete rest[x.id]);
        saveCart(rest);
        go({ v: "order", id: r.id }, true);
      }
    } catch (e) {
      const [code, name, left] = ((e as Error)?.message ?? "").split("|");
      setErr(
        code === "gone"
          ? name ? t("ordGone", { name }) : t("ordGoneSome")
          : code === "less" ? t("errLess", { name, n: left })
          : code === "no_rate" ? t("errNoRate", { name })
          : code === "too_many_orders" ? t("ordTooMany")
          : code === "orders_off" ? t("ordOff")
          : code === "bad_items" ? t("ordTooLong")
          : sendError(t, e),
      );
      if (["gone", "no_rate", "orders_off"].includes(code)) onSent(); // show the shop as it is now
    } finally {
      setBusy(false);
    }
  };
  if (!lines.length && !gone.length)
    return (
      <div className="py-16 text-center">
        <p className="mb-4 text-base text-slate-600">{t("cartEmpty")}</p>
        <Btn onClick={() => go({ v: "home" })}>{t("shopNow")}</Btn>
      </div>
    );
  const row = (a: string, b: string, cls = "") => (
    <div className={`flex justify-between gap-3 text-[15px] ${cls}`}>
      <span>{a}</span>
      <span className="whitespace-nowrap">{b}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-3.5">
      <Card className="!py-0.5">
        {lines.map((x) => (
          <div key={x.id} className="flex gap-3 border-b border-slate-100 py-3.5 last:border-0">
            <button aria-label={x.name} onClick={() => go({ v: "product", id: x.id })} className="shrink-0 self-start">
              <Picture x={x} art={48} className="h-[74px] w-16 rounded-[12px]" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-base font-semibold leading-snug">{x.name}</div>
                  <div className="text-[13px] text-slate-600">{t("eachAmt", { amt: rs(x.rate!) })}</div>
                </div>
                <div className="text-base font-bold">{rs(Math.round(x.rate! * cart[x.id] * 100) / 100)}</div>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <div className="w-[124px]">
                  <Stepper qty={cart[x.id]} name={x.name} t={t} onChange={(q) => setQty(x.id, q)} />
                </div>
                <button aria-label={`${t("removeItem")}: ${x.name}`} onClick={() => setQty(x.id, 0)} className="min-h-[44px] px-1 text-sm font-semibold text-slate-600">
                  {t("removeItem")}
                </button>
              </div>
            </div>
          </div>
        ))}
        {gone.map((id) => {
          const x = data.stock.find((y) => y.id === id);
          return (
            <div key={id} className="flex items-center gap-3 border-b border-slate-100 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold text-slate-500">{x?.name ?? "—"}</div>
                <div className="text-[13px] text-orange-800">{t("notAvail")}</div>
              </div>
              <button onClick={() => setQty(id, 0)} className="min-h-[44px] text-sm font-semibold text-slate-600">
                {t("removeItem")}
              </button>
            </div>
          );
        })}
      </Card>
      <Card className="flex items-start gap-3">
        <Icon name="store" size={24} className="shrink-0 text-[var(--shop)]" />
        <div className="text-sm leading-relaxed">
          <div className="text-base font-bold">{t("pickTitle")}</div>
          {[data.shop.app?.name || data.shop.name, data.shop.address].filter(Boolean).join(", ")}
          <div className="text-slate-600">{t("pickText", { n: ORDER_DAYS })}</div>
          {lines.some((x) => catOf(x) === "fertilizer") && <div className="mt-1 text-slate-600">{t("fertNote")}</div>}
        </div>
      </Card>
      <label className="block rounded-[14px] border border-slate-200 bg-white px-4 py-2.5 text-[13px] text-slate-600">
        {t("note")}
        <input id="k-order-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className="h-9 w-full bg-transparent text-[15px] text-slate-900 outline-none" />
      </label>
      {lines.length > 0 && (
        <Card className="flex flex-col gap-2.5">
          <h2 className="text-[17px] font-bold">{t("billTitle")}</h2>
          {row(t("priceOf", { n }), rs(s.mrp))}
          {s.save > 0.004 && row(t("youSave"), `−${rs(s.save)}`, "font-semibold text-emerald-800")}
          {Math.abs(s.round) > 0.004 && row(t("roundOff"), `${s.round > 0 ? "+" : "−"}${rs(Math.abs(s.round))}`)}
          {row(t("toPay"), rs(s.pay), "border-t border-slate-200 pt-3 !text-lg font-bold")}
          {pays && tokenOf(s.pay, data.shop.app?.tokenPct) !== null && (
            <span id="k-cart-token" className="text-sm font-semibold text-[var(--shop)]">
              {t("cartToken", { amt: rs(tokenOf(s.pay, data.shop.app?.tokenPct)!) })}
            </span>
          )}
          <span className="text-[13px] text-slate-600">
            {t("noMore")}
            {pays ? "" : ` ${t("payAtShop")}`}
          </span>
        </Card>
      )}
      {err && (
        <p id="k-cart-err" className="rounded-[12px] bg-red-50 px-3.5 py-3 text-sm text-red-800">
          {err}
        </p>
      )}
      {offline && <p className="text-sm text-amber-900">{t("notifErrOffline")}</p>}
      {lines.length > 0 && (
        <Bar>
          <div className="shrink-0">
            <div className="text-xl font-bold leading-tight">{rs(s.pay)}</div>
            <div className="text-[13px] text-slate-600">{t("itemsN", { n })}</div>
          </div>
          <div className="flex-1">
            <Btn onClick={next} disabled={busy || offline}>
              {busy ? t("sending") : t(pays ? "goPay" : "ordSend")}
            </Btn>
          </div>
        </Bar>
      )}
    </div>
  );
}

/* ---------------- Payment ---------------- */

const UPI_APPS: [string, string][] = [
  ["PhonePe", "com.phonepe.app"],
  ["Google Pay", "com.google.android.apps.nbu.paisa.user"],
  ["Paytm", "net.one97.paytm"],
];

const Num = ({ n }: { n: number }) => <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">{n}</span>;

export function PayPage({ id, amount: asked, total: askedTotal, data, t, go, cart, offline, onSent }: { id: string; amount: number; total?: number; offline: boolean; onSent: () => void } & Omit<ShopProps, "setQty">) {
  const [plan, setPlan] = useState<{ amount: number; total: number } | null>(null); // what the server last saved
  const [choosing, setChoosing] = useState(false);
  const [unsure, setUnsure] = useState(false); // the choice may not have reached the shop: no UPI buttons until it has
  const [ref, setRef] = useState("");
  const [shot, setShot] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const step2 = useRef<HTMLElement>(null);
  const left = useRef(false); // went to a UPI app
  const shop = data.shop;
  const order = data.requests.find((r) => r.id === id);
  const amount = plan?.amount ?? (order && order.amount > 0 ? order.amount : asked);
  const total = plan?.total ?? (order && order.amount > 0 ? orderTotal(order) : (askedTotal ?? asked));
  const token = !order || order.status === "unpaid" ? tokenOf(total, shop.app?.tokenPct) : null;
  const choose = async (part: boolean) => {
    if (choosing || offline) return;
    setChoosing(true);
    setErr("");
    try {
      setPlan(await planOrder(AUTH.token, AUTH.pin, id, part));
      setUnsure(false);
    } catch (e) {
      const m = (e as Error)?.message;
      if (m === "no_token") setErr(t("planOff"));
      else if (m === "too_late") setErr(t("ordGoneSome"));
      else {
        setUnsure(true);
        setErr(t("planRetry"));
      }
    } finally {
      setChoosing(false);
      onSent();
    }
  };
  const option = (part: boolean, sel: boolean, title: string, sub: string) => (
    <button
      id={part ? "k-plan-token" : "k-plan-full"}
      role="radio"
      aria-checked={sel}
      disabled={choosing || offline}
      onClick={() => (sel && !unsure ? undefined : void choose(part))}
      className={`flex w-full items-start gap-3 rounded-[16px] border-2 bg-white px-4 py-3 text-left disabled:opacity-60 ${sel ? "border-[var(--shop)]" : "border-slate-200"}`}
    >
      <span className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${sel ? "border-[var(--shop)]" : "border-slate-400"}`}>
        {sel && <span className="h-2.5 w-2.5 rounded-full bg-[var(--shop)]" />}
      </span>
      <span>
        <span className="block text-base font-bold leading-snug">{title}</span>
        <span className="block text-sm text-slate-600">{sub}</span>
      </span>
    </button>
  );
  const uri = upiUri(shop.upiId, shop.name, amount, `${data.party.name} order`);
  const android = typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
  const phone = typeof navigator !== "undefined" && /android|iphone|ipad/i.test(navigator.userAgent);
  const appLink = (pkg: string) => `intent://${uri.slice("upi://".length)}#Intent;scheme=upi;package=${pkg};end`;
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(uri, { width: 480, margin: 2 }).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [uri]);
  // Back from the UPI app: the next thing to do is step 2.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState !== "visible" || !left.current) return;
      left.current = false;
      step2.current?.scrollIntoView({ block: "start" });
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const send = async () => {
    if (!cleanRef(ref) && !shot) return setErr(t("errProof"));
    if (cleanRef(ref) && !refLooksRight(ref)) return setErr(t("errRef"));
    setBusy(true);
    setErr("");
    try {
      await payOrder(AUTH.token, AUTH.pin, id, cleanRef(ref), shot || null);
      const rest = { ...cart };
      (order?.items ?? []).forEach((i) => delete rest[i.id]);
      saveCart(order ? rest : {});
      onSent();
      go({ v: "order", id }, true);
    } catch (e) {
      setErr((e as Error)?.message === "too_late" ? t("ordGoneSome") : sendError(t, e));
    } finally {
      setBusy(false);
    }
  };
  const appBtn = "flex h-[60px] w-full items-center justify-between rounded-[16px] border border-slate-200 bg-white px-4 text-base font-semibold";
  const pay = <span className="text-[15px] font-bold text-[var(--shop)]">{t("payAmt", { amt: rs(amount) })}</span>;
  return (
    <div className="flex flex-col gap-5 pt-1">
      <div>
        <div className="text-sm text-slate-600">{t("payTo", { shop: shop.app?.name?.trim() || shop.name })}</div>
        <div id="k-pay-amount" className="text-[40px] font-bold leading-tight">
          {rs(amount)}
        </div>
      </div>
      {token !== null ? (
        <div id="k-plan" role="radiogroup" className="flex flex-col gap-2.5">
          {option(false, amount >= total, t("planFull", { amt: rs(total) }), t("planFullSub"))}
          {option(true, amount < total, t("planToken", { amt: rs(amount < total ? amount : token) }), t("planTokenSub", { amt: rs(total - (amount < total ? amount : token)) }))}
          {amount < total && <p className="text-sm leading-relaxed text-slate-600">{t("planBack")}</p>}
        </div>
      ) : (
        amount < total && (
          <p className="text-sm leading-relaxed text-slate-600">
            {t("payDue", { amt: rs(total - amount) })} {t("planBack")}
          </p>
        )
      )}
      <section className={`flex-col gap-3 ${choosing || unsure ? "hidden" : "flex"}`}>
        <h2 className="flex items-center gap-2.5 text-[17px] font-bold">
          <Num n={1} />
          {t("payStep1")}
        </h2>
        {android &&
          UPI_APPS.map(([name, pkg]) => (
            <a key={pkg} href={appLink(pkg)} onClick={() => (left.current = true)} className={appBtn}>
              {name}
              {pay}
            </a>
          ))}
        {phone && (
          <a href={uri} onClick={() => (left.current = true)} className={appBtn}>
            {t(android ? "payOther" : "payOpen")}
            {pay}
          </a>
        )}
        <details open={!phone} className="rounded-[16px] border border-slate-200 bg-white px-4 py-3 text-center">
          <summary className="cursor-pointer py-1 text-[15px] font-bold text-[var(--shop)]">{t("payQr")}</summary>
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="UPI QR" className="mx-auto mt-2 h-52 w-52" />
          )}
          <div className="text-sm font-semibold">{shop.upiId}</div>
          <p className="mt-1 text-left text-[13px] leading-relaxed text-slate-600">{t("payQrHint")}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <a href={qr || undefined} download={`upi-${amount}.png`} className="flex h-11 items-center justify-center rounded-[11px] border border-slate-300 text-sm font-semibold">
              {t("saveQr")}
            </a>
            <button
              className="h-11 rounded-[11px] border border-slate-300 text-sm font-semibold"
              onClick={() =>
                navigator.clipboard?.writeText(shop.upiId).then(
                  () => setCopied(true),
                  () => undefined,
                )
              }
            >
              {copied ? `✓ ${t("copied")}` : t("copyUpi")}
            </button>
          </div>
        </details>
      </section>
      <section ref={step2} className="flex scroll-mt-16 flex-col gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-bold">
          <Num n={2} />
          {t("payStep2")}
        </h2>
        <label className="block rounded-[16px] border border-slate-200 bg-white px-4 py-2.5 text-[13px] text-slate-600">
          {t("ref12")}
          <input id="k-order-ref" inputMode="text" autoComplete="off" value={ref} onChange={(e) => setRef(e.target.value)} className="h-10 w-full bg-transparent text-lg font-semibold tracking-wider text-slate-900 outline-none" />
        </label>
        <Shot t={t} value={shot} onChange={setShot} onError={setErr} label={t("orShot")} />
        {err && (
          <p id="k-pay-err" className="rounded-[12px] bg-red-50 px-3.5 py-3 text-sm text-red-800">
            {err}
          </p>
        )}
        {offline && <p className="text-sm text-amber-900">{t("notifErrOffline")}</p>}
        <p className="text-sm leading-relaxed text-slate-600">{t("payCheck")}</p>
      </section>
      <Bar>
        <div className="flex-1">
          <Btn onClick={send} disabled={busy || choosing || offline}>
            {busy ? t("sending") : t("placeOrder")}
          </Btn>
        </div>
      </Bar>
    </div>
  );
}

/* ---------------- Orders ---------------- */

const prepaid = (r: PortalRequest) => r.amount > 0;
const pickBy = (r: PortalRequest) => new Date(`${addDays(indiaDate(r.updatedAt), ORDER_DAYS)}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const OPEN = ["unpaid", "new", "received", "ready", "not_received"];
export const orderOpen = (r: PortalRequest) => r.kind === "order" && (OPEN.includes(r.status) || (r.refund ?? 0) > (r.refunded ?? 0));

function orderLabel(t: T, r: PortalRequest): { text: string; tone: string } {
  const good = "bg-emerald-100 text-emerald-900";
  const wait = "bg-amber-100 text-amber-900";
  const bad = "bg-red-100 text-red-900";
  switch (r.status) {
    case "unpaid":
      return { text: t("ohUnpaid"), tone: wait };
    case "new":
      return { text: t(prepaid(r) ? "os_checking" : "st_new"), tone: wait };
    case "received":
      return { text: t("os_packing"), tone: wait };
    case "ready":
      return { text: t("st_ready"), tone: good };
    case "done":
      return { text: t("st_done"), tone: good };
    case "not_received":
      return { text: t("st_not_received"), tone: bad };
    case "rejected":
      return { text: t("os_no"), tone: bad };
    default:
      return { text: t(`st_${r.status}` as KKey), tone: "bg-slate-200 text-slate-800" };
  }
}

export function OrderList({ list, t, go }: { list: PortalRequest[]; t: T; go: Go }) {
  const now = list.filter(orderOpen);
  const old = list.filter((r) => !orderOpen(r));
  const card = (r: PortalRequest) => {
    const l = orderLabel(t, r);
    return (
      <button key={r.id} id={`k-order-${r.id}`} onClick={() => go({ v: "order", id: r.id })} className="block w-full rounded-[14px] border border-slate-200 bg-white p-4 text-left">
        <span className="flex items-start justify-between gap-2">
          <span className="text-[15px] font-bold">{t("ordOf", { date: fmtDate(indiaDate(r.createdAt)) })}</span>
          <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${l.tone}`}>{l.text}</span>
        </span>
        <span className="mt-1 line-clamp-2 block text-sm text-slate-600">{(r.items ?? []).map((i) => `${i.name} × ${i.qty}`).join(", ")}</span>
        {prepaid(r) && <span className="mt-1 block text-[15px] font-bold">{isToken(r) ? t("listToken", { a: rs(r.amount), b: rs(orderTotal(r)) }) : rs(r.amount)}</span>}
      </button>
    );
  };
  if (!list.length)
    return (
      <div className="py-12 text-center">
        <p className="mb-4 text-slate-600">{t("noOrders")}</p>
        <Btn onClick={() => go({ v: "home" })}>{t("shopNow")}</Btn>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      {now.map(card)}
      {old.length > 0 && now.length > 0 && <h2 className="mt-1 text-base font-bold">{t("ordOld")}</h2>}
      {old.map(card)}
    </div>
  );
}

export function OrderPage({ id, data, t, go, offline, onSent, notify }: { id: string; data: PortalData; t: T; go: Go; offline: boolean; onSent: () => void; notify: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const r = data.requests.find((x) => x.id === id);
  if (!r) return <p className="py-16 text-center text-slate-600">{offline ? t("notifErrOffline") : t("sending")}</p>;
  const paid = prepaid(r);
  const items = r.items ?? [];
  const packed = orderLines({ items, answer_items: r.answerItems ?? [] });
  const refund = Number(r.refund ?? 0);
  const returned = Number(r.refunded ?? 0);
  const part = isToken(r);
  const due = part ? dueAtShop(items, r.answerItems ?? [], r.amount) : 0;
  const value = part && ["ready", "done"].includes(r.status) ? givenValue(items, r.answerItems ?? []) : orderTotal(r);
  const drop = async () => {
    if (!confirm(t(paid ? "dropQ" : "ordCancelQ"))) return;
    setBusy(true);
    setErr("");
    try {
      await cancelOrder(AUTH.token, AUTH.pin, r.id);
    } catch (e) {
      const m = (e as Error)?.message;
      setErr(m === "too_late" ? t("ordTooLate") : m === "paid" ? t("cancelPaid") : sendError(t, e));
    } finally {
      setBusy(false);
      onSent();
    }
  };
  const head = ((): { title: string; text: string; tone: "wait" | "good" | "bad" | "plain" } => {
    switch (r.status) {
      case "unpaid":
        return { title: t("ohUnpaid"), text: t("ohUnpaidText", { amt: rs(r.amount) }), tone: "wait" };
      case "new":
        return { title: t("ordSent"), text: paid ? t("ohChecking", { amt: rs(r.amount) }) : t("ordWait"), tone: "wait" };
      case "received":
        return { title: t("ohPacking"), text: t("ohPackingText"), tone: "wait" };
      case "ready":
        return { title: t("ohReady"), text: `${t("ohPickBy", { date: pickBy(r) })}${paid ? (due > 0 ? `. ${t("payDue", { amt: rs(due) })}` : "") : `. ${t("ohPayThere")}`}`, tone: "good" };
      case "done":
        return { title: t("st_done"), text: "", tone: "good" };
      case "not_received":
        return { title: t("ohNotFound"), text: t("ohNotFoundText"), tone: "bad" };
      case "rejected":
        return { title: t("ohNo"), text: "", tone: "bad" };
      default:
        return { title: t(`st_${r.status}` as KKey), text: "", tone: "plain" };
    }
  })();
  const tone = { wait: "bg-[#FFF1D6] text-[#4A2A00]", good: "bg-[#0F4D34] text-white", bad: "bg-red-50 text-red-950", plain: "bg-slate-200 text-slate-900" }[head.tone];
  // How far a paid order has come.
  const at = { unpaid: 0, new: 1, not_received: 1, received: 2, ready: 3, done: 4 }[r.status as "new"] ?? -1;
  const steps: { title: string; sub: string }[] = [
    { title: t("tlPlaced"), sub: when(r.createdAt) },
    at >= 2 ? { title: t("ohPacking"), sub: t("tlPaidSub", { amt: rs(r.amount) }) } : { title: t("tlPaying"), sub: r.ref ? `UPI ${r.ref}` : "" },
    { title: t("tlPacked"), sub: at === 3 ? when(r.updatedAt) : at < 3 ? t("tlCode") : "" },
    { title: t("tlPick"), sub: at === 4 ? when(r.updatedAt) : t("tlPickSub") },
  ];
  return (
    <div className="flex flex-col gap-3.5">
      <section id="k-order-head" className={`rounded-[18px] p-5 ${tone}`}>
        <div className="text-[22px] font-bold leading-tight">{head.title}</div>
        {head.text && <div className="mt-1 text-[15px] leading-snug">{head.text}</div>}
        {r.reply && <div className="mt-2 text-[15px] leading-snug">{t("shopReply", { text: r.reply })}</div>}
        {r.status === "ready" && r.code && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-[14px] bg-white px-4 py-3.5 text-slate-900">
            <span className="text-sm leading-snug text-slate-600">{t("codeShow")}</span>
            <span id="k-code" className="text-[34px] font-bold leading-none tracking-[.12em]">
              {r.code}
            </span>
          </div>
        )}
      </section>
      {(r.status === "unpaid" || r.status === "not_received") && paid && (
        <Btn onClick={() => go({ v: "pay", id: r.id, amount: r.amount, total: r.total })} disabled={offline}>
          {t(r.status === "unpaid" ? "contPay" : "sendAgain")}
        </Btn>
      )}
      {refund > 0 && (
        <p id="k-refund" className={`rounded-[14px] px-4 py-3 text-[15px] font-semibold ${returned >= refund ? "bg-emerald-50 text-emerald-900" : "bg-[#FFF1D6] text-[#4A2A00]"}`}>
          {returned >= refund ? t("refundDone", { amt: rs(refund) }) : t("refundDue", { amt: rs(refund - returned) })}
          {returned >= refund && r.refundRef ? ` · UPI ${r.refundRef}` : ""}
        </p>
      )}
      {paid && at >= 1 && r.status !== "not_received" && (
        <Card>
          <ol>
            {steps.map((s, i) => {
              const done = i < at || at === 4;
              const cur = i === at && at < 4;
              return (
                <li key={s.title} className="flex gap-3.5">
                  <span className="flex flex-col items-center">
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full ${done ? "bg-emerald-800 text-white" : cur ? "border-[3px] border-[var(--shop)]" : "border-[3px] border-slate-300"}`}>
                      {done ? <Icon name="check" size={15} stroke={3} /> : cur ? <span className="h-2.5 w-2.5 rounded-full bg-[var(--shop)]" /> : null}
                    </span>
                    {i < 3 && <span className={`w-[3px] flex-1 ${done ? "bg-emerald-800" : "bg-slate-300"}`} />}
                  </span>
                  <span className={i < 3 ? "pb-4" : ""}>
                    <span className="block text-base font-bold leading-7">{s.title}</span>
                    {s.sub && <span className="block text-sm text-slate-600">{s.sub}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
      )}
      <Card className="!py-1.5">
        {items.map((i) => {
          const got = packed.find((x) => x.id === i.id)?.qty ?? 0;
          const x = data.stock.find((y) => y.id === i.id);
          return (
            <div key={i.id} className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-0">
              <Picture x={x ?? { name: i.name, category: "other", unit: i.unit, photo: "" }} art={34} className="h-[54px] w-12 rounded-[10px]" />
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">
                {i.name}
                {got === i.qty ? <span className="font-normal text-slate-600"> × {i.qty}</span> : <span className="block text-sm text-orange-800">{t("ordGiven", { n: got, all: i.qty })}</span>}
              </span>
              {(i.rate ?? 0) > 0 && <span className="text-[15px] font-bold">{rs(Math.round(i.rate! * i.qty * 100) / 100)}</span>}
            </div>
          );
        })}
        {paid && !part && (
          <div className="flex justify-between py-3 text-base font-bold">
            <span>{t(r.paidAt ? "paidTot" : r.status === "unpaid" ? "toPay" : "totalWord")}</span>
            <span>{rs(r.amount)}</span>
          </div>
        )}
        {part && (
          <div id="k-token-rows" className="flex flex-col gap-1.5 py-3 text-[15px]">
            <div className="flex justify-between">
              <span>{t("orderTot")}</span>
              <span className="font-bold">{rs(value)}</span>
            </div>
            <div className="flex justify-between">
              <span>{t(r.paidAt ? "tokenPaid" : r.status === "unpaid" ? "tokenToPay" : "tokenSent")}</span>
              <span className="font-bold">{rs(r.amount)}</span>
            </div>
            {OPEN.includes(r.status) && (
              <div className="flex justify-between text-base font-bold">
                <span>{t("atShop")}</span>
                <span>{rs(due)}</span>
              </div>
            )}
          </div>
        )}
      </Card>
      {["new", "received"].includes(r.status) && notify}
      {data.shop.phone && (
        <a href={`tel:${data.shop.phone}`}>
          <Btn kind="light">
            <span className="inline-flex items-center gap-2">
              <Icon name="phone" size={18} />
              {t("callShop")}
            </span>
          </Btn>
        </a>
      )}
      {err && <p className="text-sm text-red-800">{err}</p>}
      {paid && ["new", "received", "ready"].includes(r.status) && <p className="text-center text-[13px] text-slate-600">{t("cancelPaid")}</p>}
      {(r.status === "unpaid" || r.status === "not_received" || (!paid && ["new", "ready"].includes(r.status))) && (
        <button onClick={drop} disabled={busy || offline} className="min-h-[44px] text-sm font-semibold text-slate-600 underline disabled:opacity-50">
          {t(paid ? "dropOrder" : "ordCancel")}
        </button>
      )}
    </div>
  );
}
