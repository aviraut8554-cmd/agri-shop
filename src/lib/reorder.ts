/**
 * How much to order, from the shop's own sales (a calculation, not a forecast model):
 * need = the larger of (recent daily sales × days to cover) and (what sold in the same
 * days last year, for seasonal items); order = need − stock − already on order.
 */
export interface ReorderInput {
  productId: string;
  soldRecent: number; // units sold in the last `recentDays`
  soldLastYear: number; // units sold in the next `cover` days, one year ago
  stock: number;
  onOrder: number;
}

export function suggestOrder(x: ReorderInput, recentDays: number, cover: number): { need: number; order: number; basis: "recent" | "lastYear" } {
  const recent = (x.soldRecent / recentDays) * cover;
  const basis = x.soldLastYear > recent ? "lastYear" : "recent";
  const need = Math.max(recent, x.soldLastYear);
  const order = Math.max(0, Math.ceil(need - Math.max(0, x.stock) - x.onOrder));
  return { need: Math.round(need * 10) / 10, order, basis };
}
