"use client";

import { useEffect, useState } from "react";
import { useApp } from "./AppProvider";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let saved: PromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    saved = e as PromptEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    saved = null;
    listeners.forEach((f) => f());
  });
}

function installed() {
  return typeof window !== "undefined" && (window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
}

/** "Install app" when the browser offers it; otherwise how to install from the browser menu. */
export function InstallButton() {
  const { t } = useApp();
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }, []);
  if (installed()) return null;
  if (!saved) return <p className="rounded-xl border border-slate-200 px-3 py-3 text-xs text-slate-600">{t("installManual")}</p>;
  return (
    <button
      className="rounded-xl bg-emerald-700 px-3 py-3 text-sm font-semibold text-white"
      onClick={async () => {
        const e = saved;
        if (!e) return;
        await e.prompt();
        await e.userChoice;
        saved = null;
        tick((n) => n + 1);
      }}
    >
      ⇩ {t("installApp")}
    </button>
  );
}
