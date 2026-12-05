// Core data types. Every record carries sync fields so the same shape can be
// pushed to the cloud database later (see PRD: Data model).

export interface SyncFields {
  id: string;
  shopId: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
  createdBy?: string;
  deleted?: 0 | 1;
}

export type Lang = "en" | "hi" | "mr";
export type Role = "owner" | "staff" | "accountant";
export type Category =
  | "seed"
  | "fertilizer"
  | "pesticide"
  | "bio"
  | "other";
export type PayMode = "cash" | "upi" | "bank" | "cheque";
export type PaperSize = "58mm" | "80mm" | "a4";

export interface Shop extends SyncFields {
  name: string;
  address: string;
  phone: string;
  gstin: string;
  state: string; // state name, e.g. "Maharashtra"
  billFooter: string;
  paperSize: PaperSize;
  billLang: Lang;
}

export interface User extends SyncFields {
  name: string;
  role: Role;
  pin: string; // 4 digits, local only
  discountLimitPct: number;
  active: 0 | 1;
}

export interface Product extends SyncFields {
  name: string;
  nameLocal: string;
  category: Category;
  company: string;
  technical: string;
  code: string; // short code / barcode
  hsn: string;
  gstRate: number; // percent
  mrp: number; // per unit, GST inclusive
  saleRate: number; // per unit, GST inclusive
  unit: string; // bag, kg, ltr, pkt, btl, nos
  packSize: string;
  reorderLevel: number;
  batchTracked: 0 | 1;
  active: 0 | 1;
}

export interface Batch extends SyncFields {
  productId: string;
  batchNo: string;
  mfgDate: string; // yyyy-mm-dd or ""
  expiry: string; // yyyy-mm-dd or ""
  purchaseRate: number; // per unit, excluding GST
  mrp: number;
}

export type MoveReason =
  | "opening"
  | "purchase"
  | "sale"
  | "sale_return"
  | "purchase_return"
  | "damage"
  | "leakage"
  | "sample"
  | "count"
  | "cancel";

export interface StockMove extends SyncFields {
  batchId: string;
  productId: string;
  qty: number; // + in, - out
  reason: MoveReason;
  refType: "" | "sale" | "purchase" | "return" | "adjust";
  refId: string;
  date: string; // yyyy-mm-dd
  note: string;
}

export type PartyType = "farmer" | "supplier";

export interface Party extends SyncFields {
  type: PartyType;
  name: string;
  nameLocal: string;
  village: string;
  phone: string;
  gstin: string;
  state: string;
  creditLimit: number; // farmer; 0 = no limit
  creditDays: number; // supplier default
  openingBalance: number; // + = they owe us (farmer) / we owe them (supplier)
  companies: string; // supplier: principal certificate companies
  notes: string;
}

export interface LineItem {
  productId: string;
  batchId: string;
  name: string;
  hsn: string;
  batchNo: string;
  expiry: string;
  unit: string;
  qty: number;
  freeQty?: number;
  rate: number; // sale: GST inclusive; purchase: GST exclusive
  discountPct: number;
  gstRate: number;
  taxable: number;
  tax: number;
  amount: number; // taxable + tax
}

export interface Sale extends SyncFields {
  billNo: string;
  date: string;
  partyId: string; // "" = walk-in
  partyName: string;
  partyState: string;
  items: LineItem[];
  taxable: number;
  tax: number;
  interState: 0 | 1;
  roundOff: number;
  total: number;
  paidCash: number;
  paidUpi: number;
  credit: number; // amount put on khata
  dueDate: string;
  season: string; // e.g. "Kharif 2027 harvest"
  status: "active" | "cancelled";
}

export interface Purchase extends SyncFields {
  supplierId: string;
  supplierName: string;
  billNo: string; // supplier's bill number
  date: string;
  dueDate: string;
  items: LineItem[];
  taxable: number;
  tax: number;
  interState: 0 | 1;
  roundOff: number;
  total: number;
  status: "active" | "cancelled";
}

export interface Return extends SyncFields {
  kind: "sale" | "purchase";
  refId: string; // sale or purchase id
  refNo: string;
  partyId: string;
  date: string;
  items: LineItem[];
  total: number;
  settle: "credit" | "cash"; // credit = adjust balance, cash = paid back
  creditNoteNo: string; // purchase: supplier's credit note no, when received
  creditNoteReceived: 0 | 1;
}

export interface Allocation {
  docId: string; // sale or purchase id
  amount: number;
}

export interface Payment extends SyncFields {
  partyId: string;
  direction: "in" | "out"; // in = from farmer, out = to supplier
  date: string;
  amount: number;
  mode: PayMode;
  reference: string;
  chequeDate: string;
  allocations: Allocation[];
  note: string;
}

export interface Expense extends SyncFields {
  date: string;
  head: string;
  amount: number;
  mode: PayMode;
  note: string;
}

export interface DayClosing extends SyncFields {
  date: string;
  expectedCash: number;
  countedCash: number;
  note: string;
}

export interface Licence extends SyncFields {
  kind: "seed" | "fertilizer" | "insecticide" | "gst" | "other";
  number: string;
  validTill: string;
}

export interface AuditEntry {
  id: string;
  shopId: string;
  at: string;
  user: string;
  table: string;
  recordId: string;
  action: "create" | "update" | "cancel" | "delete";
  detail: string;
}

export interface OutboxEntry {
  id?: number;
  table: string;
  recordId: string;
  at: string;
}

export interface Setting {
  key: string;
  value: string;
}

/** A billing device of the shop; each has its own bill-number prefix. */
export interface Device extends SyncFields {
  name: string;
  prefix: string;
}
