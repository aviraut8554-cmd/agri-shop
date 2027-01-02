import type { Perm } from "./AppProvider";
import type { Feature } from "@/lib/types";

export interface NavItem {
  href: string;
  key: string; // label key
  perm?: Perm;
  admin?: boolean;
  feature?: Feature; // hidden when the owner switches this part off
  notStaff?: boolean; // billing staff do not see it
  pcOnly?: boolean; // hidden in the phone menu unless the full version is on
}

export interface Section {
  id: string;
  key: string;
  icon: string;
  items: NavItem[];
  /** Extra paths that belong to this section without their own tab. */
  also?: string[];
}

// A few sections instead of nineteen menu items. Pages inside a section show as tabs.
export const SECTIONS: Section[] = [
  { id: "today", key: "sec_today", icon: "🏠", items: [{ href: "/", key: "dashboard" }] },
  // The owner's dashboard: PC only (the phone keeps the daily basics).
  { id: "dash", key: "sec_dash", icon: "📈", items: [{ href: "/dashboard/", key: "dashPage", notStaff: true, pcOnly: true }] },
  {
    id: "sales",
    key: "sec_sales",
    icon: "🧾",
    items: [
      { href: "/billing/", key: "billing" },
      { href: "/sales/", key: "tabBills" },
      { href: "/estimates/", key: "estimates", feature: "estimates" },
    ],
  },
  {
    id: "khata",
    key: "sec_khata",
    icon: "👨‍🌾",
    items: [
      { href: "/farmers/", key: "farmers" },\n      { href: "/crops/", key: "cropTracking", feature: "cropTracking" },
      { href: "/dues/", key: "dues" },
      { href: "/recovery/", key: "recovery", feature: "reminders", notStaff: true },
      { href: "/offers/", key: "offers", feature: "marketing", notStaff: true },
      { href: "/suppliers/", key: "suppliers", notStaff: true },
    ],
    also: ["/party/"],
  },
  // Its own section: managed from the PC only.
  { id: "kisan", key: "sec_kisan", icon: "📱", items: [
      { href: "/kisan/", key: "kisanApp", feature: "kisanApp", notStaff: true, pcOnly: true },
      { href: "/kisan/products/", key: "osTitle", feature: "kisanApp", notStaff: true, pcOnly: true },
    ] },
  {
    id: "stock",
    key: "sec_stock",
    icon: "📦",
    items: [
      { href: "/products/", key: "products" },
      { href: "/stock/", key: "stock" },
      { href: "/purchase/", key: "purchase", perm: "purchase" },
      { href: "/purchases/", key: "purchases", perm: "purchase" },
      { href: "/orders/", key: "orders", perm: "purchase", feature: "orders" },
      { href: "/reorder/", key: "reorder", perm: "purchase", feature: "reorder" },
    ],
  },
  {
    id: "accounts",
    key: "sec_accounts",
    icon: "📊",
    items: [
      { href: "/close/", key: "closeDay", notStaff: true },
      { href: "/cashbook/", key: "cashbook", notStaff: true },
      { href: "/reports/", key: "reports", notStaff: true },
      { href: "/expenses/", key: "expensesTab", notStaff: true },
    ],
    also: ["/insights/"],
  },
  {
    id: "more",
    key: "sec_more",
    icon: "⚙",
    items: [
      { href: "/compliance/", key: "compliance", feature: "compliance", notStaff: true, pcOnly: true },
      { href: "/board/", key: "board", feature: "compliance", notStaff: true },
      { href: "/schemes/", key: "schemes", perm: "seeCost", feature: "schemes", pcOnly: true },
      { href: "/settings/", key: "settings" },
      { href: "/admin/", key: "admin", admin: true, pcOnly: true },
    ],
  },
];

export function matches(path: string, href: string) {
  if (href === "/") return path === "/";
  // "/purchase/" must not match "/purchases/".
  return path === href || path.startsWith(href) || path === href.replace(/\/$/, "");
}

export function sectionOf(path: string): Section {
  return (
    SECTIONS.find((s) => s.items.some((i) => i.href !== "/" && matches(path, i.href)) || (s.also ?? []).some((a) => matches(path, a))) ??
    SECTIONS[0]
  );
}
