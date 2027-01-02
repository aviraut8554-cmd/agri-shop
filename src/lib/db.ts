import Dexie, { type Table } from "dexie";
import type {
  AuditEntry,
  Batch,
  DayClosing,
  Expense,
  CashMove,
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
  Device,
  Adjustment,
  Estimate,
  PurchaseOrder,
  Scheme,
  PosCheck,
  Post,
  CropProfile,
  CropActivity,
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
  cashMoves!: Table<CashMove, string>;
  dayClosings!: Table<DayClosing, string>;
  licences!: Table<Licence, string>;
  audit!: Table<AuditEntry, string>;
  outbox!: Table<OutboxEntry, number>;
  settings!: Table<Setting, string>;
  devices!: Table<Device, string>;
  adjustments!: Table<Adjustment, string>;
  estimates!: Table<Estimate, string>;
  purchaseOrders!: Table<PurchaseOrder, string>;
  schemes!: Table<Scheme, string>;
  posChecks!: Table<PosCheck, string>;
  posts!: Table<Post, string>;
  cropProfiles!: Table<CropProfile, string>;
  cropActivities!: Table<CropActivity, string>;
  /** Local only: things a browser can remember but not sync, such as the backup folder. */
  handles!: Table<{ key: string; value: unknown }, string>;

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
    this.version(2).stores({ devices: "id, prefix" });
    this.version(3).stores({
      adjustments: "id, partyId, date, kind",
      estimates: "id, no, date, partyId, status",
      purchaseOrders: "id, no, date, supplierId, status",
      schemes: "id, company, supplierId, to, status",
      posChecks: "id, date, productId",
    });
    this.version(4).stores({ handles: "key" });
    this.version(5).stores({ posts: "id, kind, status, till" });
    this.version(6).stores({ cashMoves: "id, date, kind" });
    this.version(7).stores({ cropProfiles: "id, shopId, farmerId, season, cropName, status, updatedAt", cropActivities: "id, shopId, cropId, farmerId, date, kind, updatedAt" });
  }
}

export const db = new AgriDB();

/** Tables that sync to the cloud. Local-only: users, settings, outbox. */
export const SYNC_TABLES = [
  "shops", "products", "batches", "stockMoves", "parties", "sales", "purchases",
  "returns", "payments", "expenses", "dayClosings", "licences", "audit", "devices",
  "adjustments", "estimates", "purchaseOrders", "schemes", "posChecks", "posts", "cashMoves", "cropProfiles", "cropActivities",
] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

/** Writes made by the sync engine run in a transaction marked as remote, so
 * they are not sent back to the cloud. Every other write marks the record
 * dirty (_dirty = 1) until it is pushed. */
type MarkedTx = { __remote?: boolean };
export function markRemote() {
  const tx = Dexie.currentTransaction as unknown as MarkedTx | null;
  if (tx) tx.__remote = true;
}
/** Read-only mode (plan ended, plan not checked for too long, or a second device on a
 * one-device plan): no new or changed shop records on this device. Records from the
 * cloud still arrive, the shop record (settings) can change, and devices can register. */
let writeLock = "";
export function setWriteLock(reason: string) {
  writeLock = reason;
}
export function isWriteLocked(): string {
  return writeLock;
}
const ALWAYS_WRITABLE = new Set<string>(["shops", "devices"]);

/* ---------- Whole-table read cache ----------
 * Big shops have tens of thousands of bills and stock moves. Many screens (and the
 * bell) read whole tables; reading them again on every screen made pages take
 * several seconds. allRows() keeps one copy per table in memory and reads again
 * only after a write to that table (local or from the cloud) has happened. */
const tableVersion = new Map<string, number>();
const bumped = new WeakMap<object, Set<string>>();
function bump(name: string, tx?: unknown) {
  tableVersion.set(name, (tableVersion.get(name) ?? 0) + 1);
  if (!tx) return;
  // Also after the commit, so a read that started before it is not kept.
  const seen = bumped.get(tx as object) ?? new Set<string>();
  if (seen.has(name)) return;
  seen.add(name);
  bumped.set(tx as object, seen);
  (tx as { on?: (ev: string, fn: () => void) => void }).on?.("complete", () => bump(name));
}
const rowCache = new Map<string, { v: number; data: unknown[] }>();
const inflight = new Map<string, { v: number; p: Promise<unknown[]> }>();
export async function allRows<T>(table: Table<T, string>): Promise<T[]> {
  const name = table.name;
  await table.count(); // cheap; lets a live query know this table matters
  const v = tableVersion.get(name) ?? 0;
  const c = rowCache.get(name);
  if (c && c.v === v) return c.data.slice() as T[];
  const f = inflight.get(name);
  if (f && f.v === v) return ((await f.p) as T[]).slice();
  const p = table.toArray().then((d) => {
    if ((tableVersion.get(name) ?? 0) === v) rowCache.set(name, { v, data: d });
    if (inflight.get(name)?.p === p) inflight.delete(name);
    return d as unknown[];
  });
  inflight.set(name, { v, p });
  return ((await p) as T[]).slice();
}
/** Forget every cached table (after clearing local data or a restore). */
export function dropRowCache() {
  rowCache.clear();
  inflight.clear();
  for (const k of [...tableVersion.keys()]) bump(k);
}

for (const name of SYNC_TABLES) {
  const table = db.table(name);
  table.hook("deleting", (_key, _obj, tx) => {
    bump(name, tx);
  });
  table.hook("creating", (_key, obj, tx) => {
    bump(name, tx);
    const remote = (tx as unknown as MarkedTx).__remote;
    if (!remote && writeLock && !ALWAYS_WRITABLE.has(name)) throw new Error("errReadOnly");
    (obj as { _dirty?: number })._dirty = remote ? 0 : 1;
  });
  table.hook("updating", (mods, _key, _obj, tx) => {
    bump(name, tx);
    if ((tx as unknown as MarkedTx).__remote) return undefined;
    if ("_dirty" in (mods as object)) return undefined;
    if (writeLock && !ALWAYS_WRITABLE.has(name)) throw new Error("errReadOnly");
    return { _dirty: 1 };
  });
}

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
