"use client";

// Small parts of the Kisan app, used by its main screen (page.tsx) and its shop (Shop.tsx).
import { useRef } from "react";
import { money } from "@/lib/calc";
import { shrinkImage } from "@/lib/kisan";
import type { KKey } from "@/lib/kisanText";

export type T = (k: KKey, p?: Record<string, string | number>) => string;

/** The order being made: { product id: quantity }, saved on the phone. */
export const CART_KEY = "kisanCart";

/** Who this phone is, for sending payments, bookings and orders (set by the app once it opens). */
export const AUTH = { token: "", pin: "" };

/**
 * The shop in the address (/s/<shop>/), as it stands there. Each shop's app has its own address,
 * install file, saved account and notifications, so one phone can hold the apps of many shops.
 * "" on the old shared address (/k/), which only apps installed before this still use.
 */
export function pathShop(): string {
  return typeof window === "undefined"
    ? ""
    : (window.location.pathname.match(/^\/s\/([^/]+)/)?.[1] ?? "");
}

/** Saved on the phone, separately for each shop. */
export function store(name: string, value?: string): string {
  const key = pathShop() ? `${name}:${pathShop()}` : name;
  try {
    if (value === undefined) return localStorage.getItem(key) ?? "";
    localStorage.setItem(key, value);
  } catch {
    /* private mode: works without saving */
  }
  return value ?? "";
}

export function when(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
}

export function Btn({
  children,
  onClick,
  disabled,
  kind = "main",
  type = "button",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  kind?: "main" | "light" | "line";
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`min-h-[48px] w-full rounded-xl px-4 py-3 text-base font-bold disabled:opacity-50 ${kind === "main" ? "bg-[var(--shop)] text-white" : kind === "line" ? "border-[1.5px] border-[var(--shop)] bg-white text-[var(--shop)]" : "bg-white text-slate-900 ring-1 ring-slate-300"}`}
    >
      {children}
    </button>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[14px] border border-slate-200 bg-white p-4 ${className}`}
    >
      {children}
    </div>
  );
}

/** Whole rupees when there are no paise (₹4,386), as in the design. */
export function rs(n: number): string {
  return money(n).replace(/\.00$/, "");
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "K"
  );
}

export function ShopLogo({
  logo,
  name,
  color,
  size = 36,
}: {
  logo: string;
  name: string;
  color: string;
  size?: number;
}) {
  if (logo)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logo}
        alt=""
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[10px] object-cover ring-1 ring-slate-200"
      />
    );
  return (
    <span
      style={{
        width: size,
        height: size,
        background: color,
        fontSize: Math.round(size * 0.38),
      }}
      className="flex shrink-0 items-center justify-center rounded-[10px] font-bold text-white"
    >
      {initials(name)}
    </span>
  );
}

export function Segs<V extends string>({
  value,
  onChange,
  items,
}: {
  value: V;
  onChange: (v: V) => void;
  items: [V, string][];
}) {
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {items.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`h-9 rounded-full px-3.5 text-sm font-semibold ${value === v ? "bg-[var(--shop)] text-white" : "border border-slate-300 bg-white text-slate-900"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Shot({
  t,
  value,
  onChange,
  onError,
  label,
}: {
  t: T;
  value: string;
  onChange: (v: string) => void;
  onError: (e: string) => void;
  label?: string;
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
          {label ?? t("addShot")}
        </button>
      )}
    </div>
  );
}

export function sendError(t: T, e: unknown): string {
  const m = (e as Error)?.message ?? "";
  if (m === "bad_ref") return t("errRef");
  if (m === "dup_ref") return t("errDupRef");
  if (m === "bad_amount") return t("errAmount");
  if (m === "too_many") return t("errTooMany");
  if (m === "booking_closed") return t("errClosed");
  if (m === "bad_qty") return t("errQty");
  if (m === "bad_screenshot") return t("errPicture");
  if (m === "pin") return t("pinEnter");
  return t("errSend");
}

export function StatusTag({ t, s }: { t: T; s: string }) {
  const cls =
    s === "ready" || s === "received" || s === "done"
      ? "bg-emerald-100 text-emerald-800"
      : s === "rejected" ||
          s === "not_received" ||
          s === "cancelled" ||
          s === "expired"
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

/** The shop's own colour for buttons, darkened when white text on it would be hard to read. */
export function shopColor(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#1f6f43";
  let c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  const light = (v: number[]) => {
    const [r, g, b] = v.map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let i = 0; i < 20 && 1.05 / (light(c) + 0.05) < 4.6; i++) c = c.map((x) => Math.round(x * 0.92));
  return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}
