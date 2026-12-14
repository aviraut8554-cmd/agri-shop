import type { LineItem } from "./types";

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Sale lines: rate is GST inclusive (MRP style). */
export function calcSaleLine(li: LineItem): LineItem {
  // Round the amount and the taxable value first; tax is the difference, so
  // taxable + tax always equals the line amount to the paisa.
  const amount = r2(li.qty * li.rate * (1 - (li.discountPct || 0) / 100));
  const taxable = r2(amount / (1 + li.gstRate / 100));
  return { ...li, taxable, tax: r2(amount - taxable), amount };
}

/** Purchase lines: rate excludes GST (as on supplier bills). */
export function calcPurchaseLine(li: LineItem): LineItem {
  const taxable = r2(li.qty * li.rate * (1 - (li.discountPct || 0) / 100));
  const tax = r2((taxable * li.gstRate) / 100);
  return { ...li, taxable, tax, amount: r2(taxable + tax) };
}

export function totals(items: LineItem[]) {
  const taxable = r2(items.reduce((s, i) => s + i.taxable, 0));
  const tax = r2(items.reduce((s, i) => s + i.tax, 0));
  const raw = r2(taxable + tax);
  const total = Math.round(raw);
  return { taxable, tax, roundOff: r2(total - raw), total };
}

/** GST rate-wise summary used on bills and GST reports. */
export function gstSummary(items: LineItem[], interState: boolean) {
  const map = new Map<number, { taxable: number; tax: number }>();
  for (const i of items) {
    const m = map.get(i.gstRate) ?? { taxable: 0, tax: 0 };
    m.taxable += i.taxable;
    m.tax += i.tax;
    map.set(i.gstRate, m);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, v]) => ({
      rate,
      taxable: r2(v.taxable),
      igst: interState ? r2(v.tax) : 0,
      // SGST takes the odd paisa so CGST + SGST equals the tax exactly.
      cgst: interState ? 0 : r2(v.tax / 2),
      sgst: interState ? 0 : r2(r2(v.tax) - r2(v.tax / 2)),
    }));
}

export function money(n: number): string {
  return "₹" + (n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function fy(date: string): string {
  const [y, m] = date.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00");
  d.setDate(d.getDate() + days);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round(
    (new Date(b + "T00:00:00").getTime() - new Date(a + "T00:00:00").getTime()) /
      86400000,
  );
}

export function fmtDate(d: string): string {
  if (!d) return "";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir",
  "Ladakh", "Lakshadweep", "Puducherry",
];
