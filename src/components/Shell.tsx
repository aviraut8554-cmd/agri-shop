"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "./AppProvider";
import { cx } from "./ui";
import { Bell } from "./Bell";
import { InstallButton } from "./Install";
import { SECTIONS, matches, sectionOf, type NavItem } from "./nav";
import { REMIND_DAYS } from "@/lib/plans";
import { BACKUP_WARN_DAYS, newestBackup } from "@/lib/backup";
import { useLiveQuery } from "dexie-react-hooks";
import type { Lang } from "@/lib/types";

export function Shell({ children }: { children: ReactNode }) {
  const { t, shop, user, logout, lang, setLang, online, sync, runSync, can, has, isAdmin, member, access } = useApp();
  // Backup warning: nothing backed up for more than a week (a brand-new shop gets a week first).
  const newest = useLiveQuery(async () => {
    const n = await newestBackup(shop.id);
    const age = (iso: string) => (Date.now() - Date.parse(iso)) / 86400000;
    return { at: n.at, old: n.at ? age(n.at) > BACKUP_WARN_DAYS : !!shop.createdAt && age(shop.createdAt) > BACKUP_WARN_DAYS };
  }, [shop.id, shop.createdAt]);
  const backupOld = !!newest?.old;
  const path = usePathname() || "/";
  const [more, setMore] = useState(false);
  const [full, setFull] = useState(false);
  // "Show full version" on a phone: remembered on this device.
  useEffect(() => {
    let on = false;
    try {
      on = localStorage.getItem("fullView") === "1";
    } catch {}
    document.body.classList.toggle("full-view", on);
    const id = setTimeout(() => setFull(on), 0);
    return () => clearTimeout(id);
  }, []);
  const setFullView = (on: boolean) => {
    setFull(on);
    document.body.classList.toggle("full-view", on);
    try {
      localStorage.setItem("fullView", on ? "1" : "0");
    } catch {}
  };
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

  const allowed = (i: NavItem) =>
    (!i.perm || can(i.perm)) && (!i.admin || isAdmin) && (!i.feature || has(i.feature)) && !(i.notStaff && member.role === "staff");
  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter(allowed) })).filter((s) => s.items.length);
  const current = sectionOf(path);
  const tabs = sections.find((s) => s.id === current.id)?.items ?? [];
  const activeTab = tabs.filter((i) => matches(path, i.href)).sort((a, b) => b.href.length - a.href.length)[0];

  // Phone bottom bar: Today · Bill · Khata · Stock · More (accounts and more open a sheet).
  const bottom = [
    { id: "today", href: "/", icon: "🏠", label: t("sec_today") },
    { id: "sales", href: "/billing/", icon: "🧾", label: t("bill") },
    { id: "khata", href: "/farmers/", icon: "👨‍🌾", label: t("sec_khata") },
    { id: "stock", href: "/products/", icon: "📦", label: t("sec_stock") },
  ];
  const moreSections = sections.filter((s) => s.id === "accounts" || s.id === "more");

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="no-print sticky top-0 hidden h-screen w-52 shrink-0 overflow-y-auto border-r border-slate-200 bg-white lg:block">
        <div className="px-4 py-4">
          <div className="truncate text-base font-bold text-emerald-800">{shop.name}</div>
          <div className="text-xs text-slate-500">{t("appName")}</div>
        </div>
        <nav className="flex flex-col gap-1 p-2">
          {sections.map((s) => (
            <Link
              key={s.id}
              href={s.items[0].href}
              className={cx(
                "flex items-center gap-3 rounded-lg px-3 py-3 text-[15px] font-semibold",
                current.id === s.id ? "bg-emerald-700 text-white" : "text-slate-700 hover:bg-emerald-50",
              )}
            >
              <span className="w-6 text-center text-lg">{s.icon}</span>
              {t(s.key)}
            </Link>
          ))}
        </nav>
        <div className="px-4 pt-4 text-xs text-slate-400">F2 = {t("billing")}</div>
        <div className="m-2 mt-6 rounded-lg border border-slate-200 p-3">
          <div className="truncate text-sm font-semibold">👤 {user.name}</div>
          <div className="truncate text-xs text-slate-500">{member.email}</div>
          <div className="text-xs text-slate-500">{t(member.role)}</div>
          <button onClick={logout} className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100">
            ⎋ {t("signOut")}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-2 sm:gap-2">
          <div className="truncate text-base font-bold text-emerald-800 lg:hidden">{shop.name}</div>
          <div className="flex-1" />
          {(() => {
            // Say exactly where the data is: on this device only, or in the cloud too.
            const last = sync.lastSync ? new Date(sync.lastSync).toLocaleString("en-IN") : "—";
            const st =
              sync.state === "error"
                ? { cls: "bg-red-100 text-red-800", icon: "🔴", short: "", long: t("syncFailing") }
                : sync.pending < 0 || (sync.state === "syncing" && sync.pending === 0)
                  ? { cls: "bg-slate-100 text-slate-700", icon: "⟳", short: "", long: t("syncChecking") }
                  : sync.state === "syncing"
                  ? { cls: "bg-sky-100 text-sky-800", icon: "⟳", short: `☁ ${sync.pending}`, long: t("syncSending").replace("{n}", String(sync.pending)) }
                  : sync.pending > 0
                    ? { cls: "bg-amber-100 text-amber-900", icon: "📱", short: `☁ ${sync.pending}`, long: t("syncLocalOnly").replace("{n}", String(sync.pending)) }
                    : { cls: "bg-emerald-100 text-emerald-800", icon: "✅", short: "", long: t("syncAllSaved") };
            return (
              <button
                onClick={runSync}
                title={`${st.long}${sync.error ? ` — ${t(sync.error)}` : ""} · ${t("lastSync")}: ${last}`}
                className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium", st.cls)}
              >
                {st.icon}
                {st.short && <span className="sm:hidden"> {st.short}</span>}
                <span className="hidden sm:inline"> {st.long}</span>
              </button>
            );
          })()}
          <Bell />
          <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="ph-hide rounded-md border border-slate-300 px-2 py-1.5 text-sm" aria-label={t("language")}>
            <option value="en">EN</option>
            <option value="hi">हिं</option>
            <option value="mr">मरा</option>
          </select>
          <button
            onClick={logout}
            className="ph-hide whitespace-nowrap rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            title={`${user.name} · ${member.email}`}
          >
            ⎋ {t("signOut")}
          </button>
        </header>

        {tabs.length > 1 && (
          <div className="no-print sticky top-[53px] z-20 border-b border-slate-200 bg-white">
            <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 sm:px-5" role="tablist">
              {tabs.map((i) => (
                <Link
                  key={i.href}
                  href={i.href}
                  role="tab"
                  aria-selected={activeTab?.href === i.href}
                  className={cx(
                    "whitespace-nowrap border-b-[3px] px-3 py-3 text-sm font-semibold",
                    activeTab?.href === i.href ? "border-emerald-700 text-emerald-800" : "border-transparent text-slate-600 hover:text-slate-900",
                  )}
                >
                  {t(i.key)}
                </Link>
              ))}
            </div>
          </div>
        )}

        {sync.pending > 0 && sync.stale && sync.oldestPending && (
          <div className="no-print bg-red-100 px-4 py-2 text-center text-sm text-red-900">
            ⚠ {t("syncStale").replace("{n}", String(sync.pending)).replace("{date}", new Date(sync.oldestPending).toLocaleDateString("en-IN"))}
          </div>
        )}
        {member.role === "owner" && backupOld && (
          <Link href="/settings/?tab=data" className="no-print block bg-red-100 px-4 py-2 text-center text-sm text-red-900 underline-offset-2 hover:underline">
            ⚠ {newest?.at ? t("backupOld").replace("{date}", newest.at) : t("backupNever")}
          </Link>
        )}
        {access.mode === "readOnly" ? (
          <div className="no-print flex flex-wrap items-center justify-center gap-2 bg-red-100 px-4 py-2 text-center text-sm text-red-900">
            <span>
              🔒 {t("ro_" + access.reason).replace("{date}", access.endsOn).replace("{device}", access.mainDeviceName)} {t("roStillSee")}
            </span>
            {member.contactNote && access.reason !== "otherDevice" && <span className="text-red-800">{member.contactNote}</span>}
            {access.reason !== "otherDevice" && online && (
              <button className="rounded-lg border border-red-300 bg-white px-3 py-1 font-semibold" onClick={runSync}>{t("checkAgain")}</button>
            )}
            {access.reason === "otherDevice" && member.role === "owner" && (
              <button
                className="rounded-lg border border-red-300 bg-white px-3 py-1 font-semibold"
                onClick={async () => {
                  if (confirm(t("useThisDeviceConfirm").replace("{device}", access.mainDeviceName))) await access.useThisDevice();
                }}
              >
                {t("useThisDevice")}
              </button>
            )}
          </div>
        ) : (
          access.daysLeft !== null &&
          access.daysLeft <= REMIND_DAYS &&
          member.role === "owner" && (
            <div className="no-print bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
              {t("planEndsSoon").replace("{n}", String(access.daysLeft)).replace("{date}", access.endsOn)}
            </div>
          )
        )}
        <main className="mx-auto w-full max-w-6xl flex-1 p-3 pb-24 sm:p-5 sm:pb-24 lg:pb-5">{children}</main>
      </div>

      {/* Phone and tablet: fixed bottom bar. */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {bottom.map((b) => {
          const on = current.id === b.id && !more;
          return (
            <Link key={b.id} href={b.href} onClick={() => setMore(false)} className={cx("flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold", on ? "text-emerald-700" : "text-slate-600")}>
              {b.id === "sales" ? (
                <span className="-mt-5 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-700 text-2xl text-white shadow-lg">＋</span>
              ) : (
                <span className={cx("text-xl", on && "scale-110")}>{b.icon}</span>
              )}
              {b.label}
            </Link>
          );
        })}
        <button
          onClick={() => setMore((m) => !m)}
          className={cx("flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold", more || current.id === "accounts" || current.id === "more" ? "text-emerald-700" : "text-slate-600")}
        >
          <span className="text-xl">☰</span>
          {t("sec_more")}
        </button>
      </nav>

      {more && (
        <div className="no-print fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMore(false)}>
          <div className="absolute inset-x-0 bottom-[60px] max-h-[75vh] overflow-y-auto rounded-t-2xl bg-white p-4 pb-6" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-slate-200 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">👤 {user.name}</div>
                <div className="truncate text-xs text-slate-500">{member.email} · {t(member.role)}</div>
              </div>
              <button onClick={logout} className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">
                ⎋ {t("signOut")}
              </button>
            </div>
            {(full ? [...moreSections, ...sections.filter((s) => s.id !== "accounts" && s.id !== "more" && s.id !== "today")] : moreSections).map((s) => (
              <div key={s.id} className="mb-4">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{s.icon} {t(s.key)}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {s.items.filter((i) => full || !i.pcOnly).map((i) => (
                    <Link
                      key={i.href}
                      href={i.href}
                      onClick={() => setMore(false)}
                      className={cx("rounded-xl border px-3 py-3 text-sm font-semibold", matches(path, i.href) ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-700")}
                    >
                      {t(i.key)}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t("appGroup")}</div>
            <div className="grid grid-cols-2 gap-2">
              <select value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="rounded-xl border border-slate-200 px-3 py-3 text-sm font-semibold" aria-label={t("language")}>
                <option value="mr">मराठी</option>
                <option value="hi">हिंदी</option>
                <option value="en">English</option>
              </select>
              <InstallButton />
            </div>
            <label className="mt-3 flex items-start gap-3 rounded-xl border border-slate-200 px-3 py-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-5 w-5" checked={full} onChange={(e) => setFullView(e.target.checked)} />
              <span><span className="font-semibold">{t("fullView")}</span><span className="block text-xs text-slate-500">{t("fullViewHint")}</span></span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
