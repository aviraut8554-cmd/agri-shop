// Shop expenses: heads, and the monthly ones (rent, salaries, electricity) to remind.
import { db } from "./db";
import type { Expense, MonthlyExpense } from "./types";

export const EXPENSE_HEADS = ["Rent", "Salary", "Electricity", "Transport", "Hamali / loading", "Phone / internet", "Tea / misc", "Other"];

/** Last day (yyyy-mm-dd) of a month given as yyyy-mm. */
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(d).padStart(2, "0")}`;
}

export async function expensesOfMonth(month: string): Promise<Expense[]> {
  return (await db.expenses.where("date").between(`${month}-01`, monthEnd(month), true, true).toArray()).filter((e) => !e.deleted);
}

/** For each monthly item: the expense that paid it this month, if any. */
export function monthlyStatus(list: MonthlyExpense[], paid: Expense[]) {
  const byId = new Map<string, Expense>();
  for (const e of paid) if (e.monthlyId) byId.set(e.monthlyId, e);
  return list.map((m) => ({ item: m, paid: byId.get(m.id) ?? null }));
}
