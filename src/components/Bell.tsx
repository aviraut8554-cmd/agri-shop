"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { computeAlerts, snooze, snoozed, type Alert, type AlertGroup } from "@/lib/alerts";
import { money } from "@/lib/calc";
import { useApp } from "./AppProvider";
import { useKisanRequests } from "./KisanRequests";
import { cx } from "./ui";

const GROUPS: [AlertGroup, string][] = [
  ["stock", "grpStock"],
  ["farmers", "grpFarmers"],
  ["suppliers", "grpSuppliers"],
  ["compliance", "grpCompliance"],
  ["shop", "grpShop"],
];
const DOT = { red: "bg-red-500", amber: "bg-amber-500", blue: "bg-sky-500" };

/** Bell icon in the header with everything that needs attention today. */
export function Bell() {
  const { t, can, sync } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [hidden, setHidden] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, s] = await Promise.all([
        computeAlerts(t, { owner: can("payments"), syncPending: sync.pending, syncError: sync.error }),
        snoozed(),
      ]);
      setAlerts(list);
      setHidden(s);
    } catch {
      // Alerts are a convenience; never break the screen.
    }
  }, [t, can, sync.pending, sync.error]);

  useEffect(() => {
    const first = setTimeout(refresh, 300);
    const timer = setInterval(refresh, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // New payments, bookings and orders from the Kisan app come first.
  const kisan = useKisanRequests();
  const fromApp: Alert[] = (kisan.on ? (kisan.list ?? []) : [])
    .filter((r) => r.status === "new")
    .slice(0, 8)
    .map((r) => ({
      id: `kreq:${r.id}`,
      level: "amber",
      group: "farmers",
      title: t(r.kind === "order" ? "alOrder" : r.kind === "booking" ? "alBooking" : "alAppPay").replace("{name}", r.party_name),
      detail: r.kind === "payment" ? money(r.amount) : r.item,
      href: "/",
    }));

  const visible = [...fromApp, ...alerts].filter((a) => !hidden[a.id]);
  const urgent = visible.filter((a) => a.level !== "blue").length;

  return (
    <div className="relative" ref={box}>
      <button
        onClick={() => {
          setOpen(!open);
          if (!open) refresh();
        }}
        className="relative rounded-lg px-2.5 py-1.5 text-xl hover:bg-slate-100"
        aria-label={t("alerts")}
        title={t("alerts")}
      >
        🔔
        {urgent > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white">
            {urgent > 99 ? "99+" : urgent}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-14 z-50 max-h-[75vh] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[420px]">
          <div className="sticky top-0 flex items-center justify-between border-b border-slate-100 bg-white px-4 py-3">
            <span className="font-semibold">{t("alerts")}</span>
            {visible.length > 0 && (
              <button
                className="text-xs text-slate-500 underline"
                onClick={async () => {
                  await snooze(visible.map((a) => a.id));
                  refresh();
                }}
              >
                {t("hideAll")}
              </button>
            )}
          </div>
          {visible.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">{t("noAlerts")}</p>}
          {GROUPS.map(([g, label]) => {
            const items = visible.filter((a) => a.group === g);
            if (!items.length) return null;
            return (
              <div key={g} className="border-b border-slate-100 py-1 last:border-0">
                <div className="px-4 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{t(label)}</div>
                {items.map((a) => (
                  <div key={a.id} className="group flex items-start gap-3 px-4 py-2 hover:bg-slate-50">
                    <span className={cx("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", DOT[a.level])} />
                    <button
                      className="flex-1 text-left"
                      onClick={() => {
                        setOpen(false);
                        router.push(a.href);
                      }}
                    >
                      <div className="text-sm font-medium text-slate-900">{a.title}</div>
                      {a.detail && <div className="text-xs text-slate-500">{a.detail}</div>}
                    </button>
                    <button
                      className="px-1 text-lg leading-none text-slate-300 hover:text-slate-600"
                      title={t("hideToday")}
                      aria-label={t("hideToday")}
                      onClick={async () => {
                        await snooze([a.id]);
                        refresh();
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
