import type { Feature } from "./types";

/** Paid tiers, lowest first. "trial" gets everything so a new shop can try it all. */
export type Tier = "starter" | "pro" | "promax";
export const TIERS: Tier[] = ["starter", "pro", "promax"];

const RANK: Record<string, number> = { starter: 1, basic: 1, pro: 2, promax: 3, trial: 3 };

/** The lowest tier that includes each optional part of the app. */
export const FEATURE_TIER: Record<Feature, Tier> = {
  compliance: "starter",
  estimates: "pro",
  orders: "pro",
  schemes: "pro",
  interest: "pro",
  insights: "pro",
  reminders: "pro",
  recovery: "promax",
  marketing: "promax",
  reorder: "promax",
  kisanApp: "promax",\n  cropTracking: "starter",
};

/** Plan names saved before the three tiers existed. */
export function normalPlan(plan: string): string {
  return plan === "basic" ? "starter" : plan || "trial";
}

export function planRank(plan: string): number {
  return RANK[normalPlan(plan)] ?? 1;
}

export function planIncludes(plan: string, f: Feature): boolean {
  return planRank(plan) >= RANK[FEATURE_TIER[f]];
}

/** Starter is sold for one device; every other plan (and the trial) allows many. */
export function oneDeviceOnly(plan: string): boolean {
  return normalPlan(plan) === "starter";
}

/** Days without reaching the server after which a shop must check its plan online. */
export const OFFLINE_DAYS_LIMIT = 30;
/** Days before the plan ends when reminders start. */
export const REMIND_DAYS = 15;

export type AccessMode = "full" | "readOnly";

/**
 * What the shop may do today. Read-only keeps every record visible and exportable,
 * but no new bills, payments or stock entries are saved.
 */
export function accessMode(o: { usable: boolean; lastOnlineCheck: string; todayIso: string }): { mode: AccessMode; reason: "" | "ended" | "offlineTooLong" } {
  if (!o.usable) return { mode: "readOnly", reason: "ended" };
  if (o.lastOnlineCheck) {
    const days = (Date.parse(o.todayIso) - Date.parse(o.lastOnlineCheck.slice(0, 10))) / 86400000;
    if (days > OFFLINE_DAYS_LIMIT) return { mode: "readOnly", reason: "offlineTooLong" };
  }
  return { mode: "full", reason: "" };
}
