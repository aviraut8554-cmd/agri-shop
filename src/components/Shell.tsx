"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useApp, type Perm } from "./AppProvider";
import { cx } from "./ui";
import { Bell } from "./Bell";
import { accessInfo } from "@/lib/cloud";
import type { Lang } from "@/lib/types";

const NAV: { href: string; key: string; icon: string; perm?: Perm; admin?: boolean }[] = [
  { href: "/", key: "dashboard", icon: "▦" },
  { href: "/billing/", key: "billing", icon: "＋" },
  { href: "/sales/", key: "sales", icon: "🧾" },
  { href: "/estimates/", key: "estimates", icon: "📝" },
  { href: "/purchase/", key: "purchase", icon: "⇩", perm: "purchase" },
  { href: "/purchases/", key: "purchases", icon: "📦", perm: "purchase" },
  { href: "/orders/", key: "orders", icon: "🛒", perm: "purchase" },
  { href: "/farmers/", key: "farmers", icon: "👨‍🌾" },
  { href: "/suppliers/", key: "suppliers", icon: "🏭" },
  { href: "/dues/", key: "dues", icon: "⏰" },
  { href: "/products/", key: "products", icon: "🌱" },
  { href: "/stock/", key: "stock", icon: "📊" },
  { href: "/compliance/", key: "compliance", icon: "📋" },
  { href: "/schemes/", key: "schemes", icon: "🎯", perm: "seeCost" },
  { href: "/cashbook/", key: "cashbook", icon: "₹" },
  { href: "/insights/", key: "insights", icon: "💡", perm: "seeCost" },
  { href: "/reports/", key: "reports", icon: "📈" },
  { href: "/settings/", key: "settings", icon: "⚙" },
  { href: "/admin/", key: "admin", icon: "🛡", admin: true },
];

export function Shell({ children }: { children: ReactNode }) {
  const { t, shop, user, logout, lang, setLang, online, sync, runSync, can, isAdmin, member } = useApp();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // F2 anywhere: start a new bill.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F2") return;
      e.preventDefault();
      if (window.location.pathname.startsWith("/billing")) window.dispatchEvent(new Event("new-bill"));
      else router.push("/billing/");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const nav = (
    <nav className="flex flex-col gap-0.5 p-2">
      {NAV.filter((n) => (!n.perm || can(n.perm)) && (!n.admin || isAdmin)).map((n) => (
        <Link
          key={n.href}
          href={n.href}
          onClick={() => setOpen(false)}
          className={cx(
            "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium",
            active(n.href) ? "bg-emerald-700 text-white" : "text-slate-700 hover:bg-emerald-50",
          )}
        >
          <span className="w-5 text-center">{n.icon}</span>
          {t(n.key)}
        </Link>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="no-print sticky top-0 hidden h-screen w-56 shrink-0 overflow-y-auto border-r border-slate-200 bg-white lg:block">
        <div className="px-4 py-4">
          <div className="truncate text-base font-bold text-emerald-800">{shop.name}</div>
          <div className="text-xs text-slate-500">{t("appName")}</div>
        </div>
        {nav}
      </aside>
      {open && (
        <div className="no-print fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-64 overflow-y-auto bg-white" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-4 text-base font-bold text-emerald-800">{shop.name}</div>
            {nav}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center gap-1.5 border-b sm:gap-2 border-slate-200 bg-white px-3 py-2">
          <button className="rounded-lg px-2 py-2 text-xl lg:hidden" onClick={() => setOpen(true)} aria-label="Menu">
            ☰
          </button>
          <Link href="/billing/" className="whitespace-nowrap rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white lg:hidden">
            + <span className="hidden sm:inline">{t("billing")}</span><span className="sm:hidden">{t("bill")}</span>
          </Link>
          <div className="flex-1" />
          <button
            onClick={runSync}
            title={sync.error ? `${t("syncError")}: ${t(sync.error)}` : `${t("lastSync")}: ${sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString("en-IN") : "—"}`}
            className={cx(
              "whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium",
              sync.state === "error" ? "bg-red-100 text-red-800" : !online ? "bg-amber-100 text-amber-800" : sync.pending > 0 || sync.state === "syncing" ? "bg-sky-100 text-sky-800" : "bg-emerald-100 text-emerald-800",
            )}
          >
            {sync.state === "syncing" ? "⟳" : "●"}
            <span className="hidden sm:inline"> {sync.state === "error" ? t("syncError") : !online ? t("offline") : t("online")}</span>
            {sync.pending > 0 && <span> {sync.pending}<span className="hidden sm:inline"> {t("pending")}</span></span>}
          </button>
          <Bell />
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as Lang)}
            className="rounded-md border border-slate-300 px-2 py-1.5 text-sm"
            aria-label={t("language")}
          >
            <option value="en">EN</option>
            <option value="hi">हिं</option>
            <option value="mr">मरा</option>
          </select>
          <button onClick={logout} className="whitespace-nowrap rounded-md px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100" title={`${user.name} · ${t("signOut")}`}>
            <span className="hidden sm:inline">{user.name} </span>⇄
          </button>
        </header>
        {(() => {
          const a = accessInfo(member);
          return a.daysLeft !== null && a.daysLeft <= 7 && member.role === "owner" ? (
            <div className="no-print bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
              {t("planEndsSoon").replace("{n}", String(a.daysLeft)).replace("{date}", a.endsOn)}
            </div>
          ) : null;
        })()}
        <main className="mx-auto w-full max-w-6xl flex-1 p-3 sm:p-5">{children}</main>
      </div>
    </div>
  );
}
