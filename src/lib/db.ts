import Dexie, { type Table } from "dexie";
import type {
  AuditEntry,
  Batch,
  DayClosing,
  Expense,
  Licence,
  OutboxEntry,
  Party,
  Payment,
  Product,
  Purchase,
  Return,
  Sale,
  Setting,
  Shop,
  StockMove,
  SyncFields,
  User,
} from "./types";

// Local, offline-first database (IndexedDB). Every screen reads and writes
// here; a later sync step pushes the outbox to the cloud.
export class AgriDB extends Dexie {
  shops!: Table<Shop, string>;
  users!: Table<User, string>;
  products!: Table<Product, string>;
  batches!: Table<Batch, string>;
  stockMoves!: Table<StockMove, string>;
  parties!: Table<Party, string>;
  sales!: Table<Sale, string>;
  purchases!: Table<Purchase, string>;
  returns!: Table<Return, string>;
  payments!: Table<Payment, string>;
  expenses!: Table<Expense, string>;
  dayClosings!: Table<DayClosing, string>;
  licences!: Table<Licence, string>;
  audit!: Table<AuditEntry, string>;
  outbox!: Table<OutboxEntry, number>;
  settings!: Table<Setting, string>;

  constructor() {
    super("agri-shop");
    this.version(1).stores({
      shops: "id",
      users: "id, name",
      products: "id, name, category, company, code, updatedAt",
      batches: "id, productId, expiry, batchNo",
      stockMoves: "id, batchId, productId, date, refId, reason",
      parties: "id, type, name, village, phone",
      sales: "id, billNo, date, partyId, status",
      purchases: "id, supplierId, date, dueDate, billNo, status",
      returns: "id, kind, refId, partyId, date",
      payments: "id, partyId, date, direction",
      expenses: "id, date, head",
      dayClosings: "id, date",
      licences: "id, validTill",
      audit: "id, at, table, recordId",
      outbox: "++id, table",
      settings: "key",
    });
  }
}

export const db = new AgriDB();

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function today(): string {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export async function getSetting(key: string, fallback = ""): Promise<string> {
  const s = await db.settings.get(key);
  return s?.value ?? fallback;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db.settings.put({ key, value });
}

export const SHOP_ID_KEY = "shopId";
export const CURRENT_USER_KEY = "currentUser";

/** Fill sync fields for a new record. */
export function stamp<T extends object>(
  shopId: string,
  user: string,
  rec: T,
): T & SyncFields {
  const t = nowIso();
  return {
    id: uid(),
    shopId,
    createdAt: t,
    updatedAt: t,
    createdBy: user,
    deleted: 0,
    ...rec,
  } as T & SyncFields;
}

export async function audit(
  shopId: string,
  user: string,
  table: string,
  recordId: string,
  action: AuditEntry["action"],
  detail = "",
): Promise<void> {
  await db.audit.add({
    id: uid(),
    shopId,
    at: nowIso(),
    user,
    table,
    recordId,
    action,
    detail,
  });
  await db.outbox.add({ table, recordId, at: nowIso() });
}
