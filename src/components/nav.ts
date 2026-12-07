import type { Perm } from "./AppProvider";

export interface NavItem {
  href: string;
  key: string; // label key
  perm?: Perm;
  admin?: boolean;
}

export interface Section {
  id: string;
  key: string;
  icon: string;
  items: NavItem[];
  /** Extra paths that belong to this section without their own tab. */
  also?: string[];
}

// Six sections instead of nineteen menu items. Pages inside a section show as tabs.
export const SECTIONS: Section[] = [
  { id: "today", key: "sec_today", icon: "🏠", items: [{ href: "/", key: "dashboard" }] },
  {
    id: "sales",
    key: "sec_sales",
    icon: "🧾",
    items: [
      { href: "/billing/", key: "billing" },
      { href: "/sales/", key: "tabBills" },
      { href: "/estimates/", key: "estimates" },
    ],
  },
  {
    id: "khata",
    key: "sec_khata",
    icon: "👨‍🌾",
    items: [
      { href: "/farmers/", key: "farmers" },
      { href: "/dues/", key: "dues" },
      { href: "/suppliers/", key: "suppliers" },
    ],
    also: ["/party/"],
  },
  {
    id: "stock",
    key: "sec_stock",
    icon: "📦",
    items: [
      { href: "/products/", key: "products" },
      { href: "/stock/", key: "stock" },
      { href: "/purchase/", key: "purchase", perm: "purchase" },
      { href: "/purchases/", key: "purchases", perm: "purchase" },
      { href: "/orders/", key: "orders", perm: "purchase" },
    ],
  },
  {
    id: "accounts",
    key: "sec_accounts",
    icon: "📊",
    items: [
      { href: "/cashbook/", key: "cashbook" },
      { href: "/reports/", key: "reports" },
      { href: "/insights/", key: "insights", perm: "seeCost" },
    ],
  },
  {
    id: "more",
    key: "sec_more",
    icon: "⚙",
    items: [
      { href: "/compliance/", key: "compliance" },
      { href: "/schemes/", key: "schemes", perm: "seeCost" },
      { href: "/settings/", key: "settings" },
      { href: "/admin/", key: "admin", admin: true },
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
