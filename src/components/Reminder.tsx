"use client";

import { useApp } from "./AppProvider";
import { Button } from "./ui";
import { fmtDate, money } from "@/lib/calc";
import { payLink, whatsappLink } from "@/lib/ops2";
import type { Party } from "@/lib/types";

/** Opens WhatsApp with a polite due reminder and (if a UPI ID is set) a payment link. */
export function reminderText(t: (k: string) => string, shopName: string, shopPhone: string, party: Party, due: number, overdueSince: string, link: string, total?: number) {
  // On an instalment plan (total given) the message asks only for the instalment due.
  const lines = [
    t("remindHello").replace("{name}", party.name),
    total !== undefined
      ? t("remindPartBody").replace("{amt}", money(due)).replace("{shop}", shopName).replace("{total}", money(total))
      : t("remindBody").replace("{amt}", money(due)).replace("{shop}", shopName),
    overdueSince ? t("remindSince").replace("{date}", fmtDate(overdueSince)) : "",
    link ? t("remindPay").replace("{link}", link) : "",
    t("remindThanks").replace("{shop}", shopName) + (shopPhone ? ` · ${shopPhone}` : ""),
  ];
  return lines.filter(Boolean).join("\n");
}

export function ReminderButton({ party, due, overdueSince, small }: { party: Party; due: number; overdueSince: string; small?: boolean }) {
  const { t, shop } = useApp();
  if (due <= 0 || !party.phone) return null;
  const link = payLink(shop, due, `${shop.name} - ${party.name}`);
  const href = whatsappLink(party.phone, reminderText(t, shop.name, shop.phone, party, due, overdueSince, link));
  if (small)
    return (
      <a href={href} target="_blank" rel="noreferrer" className="whitespace-nowrap rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200" title={t("sendReminder")}>
        WhatsApp
      </a>
    );
  return (
    <a href={href} target="_blank" rel="noreferrer">
      <Button variant="secondary">{t("sendReminder")}</Button>
    </a>
  );
}
