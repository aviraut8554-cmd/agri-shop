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
  mainDeviceId?: string; // Starter plan: the one device that may make entries
  lastCloudBackup?: string; // date of the newest daily cloud copy
  address: string;
  phone: string;
  gstin: string;
  state: string; // state name, e.g. "Maharashtra"
  billFooter: string;
  paperSize: PaperSize;
  billLang: Lang;
  pin?: string; // postal PIN code (e-invoice / e-way bill)
  upiId?: string; // shown as QR on bills and in payment reminders
  interestPctMonth?: number; // interest on overdue farmer credit, % per month (0 = off)
  interestGraceDays?: number; // days after due date before interest starts
  creditStopDays?: number; // no new udhaar (staff) for farmers with a bill this many days late; 0/empty = off
  staffCanPurchase?: 0 | 1; // billing staff may enter purchases (default yes)
  features?: Partial<Record<Feature, 0 | 1>>; // optional parts of the app (missing = on)
  cropProfilePromptEnabled?: boolean; // owner can suppress the annual first-bill prompt without disabling crop records
  kisanApp?: KisanAppSettings; // what farmers see in the Kisan app (Pro Max)
  monthlyExpenses?: MonthlyExpense[]; // rent, salaries, electricity… reminded on Today when due
}

/** Shop-side settings for the farmer app. */
export interface KisanAppSettings {
  name?: string; // shown at the top of the farmer's app (default: shop name)
  logo?: string; // small square picture as a data URL
  color?: string; // hex colour for the farmer app header
  lang?: Lang; // first language for farmers (they can switch)
  showStock?: boolean; // show "in stock / out of stock" for chosen products
  showRates?: boolean; // also show today's rate for those products
  stockIds?: string[]; // products shown in the stock list (and open for orders)
  takeOrders?: boolean; // farmers can buy those products in the app, paid by UPI, for pick-up at the shop (default off)
  advancePct?: number; // default advance for bookings, % (default 10)
  timings?: string; // shop timings shown under "About shop"
  shortName?: string; // name under the icon on the farmer's home screen (up to 12 letters)
  icons?: { s192?: string; s512?: string; key?: string }; // home-screen icons made from the logo (PNG data URLs)
  askPin?: boolean; // farmers also type a 4-digit PIN the shop gave them
  notifyDue?: boolean; // bill-date reminders on the phone (default on)
  notifyRequests?: boolean; // "payment received" and "booking ready" (default on)
  notifyOffers?: boolean; // posts with "Send a notification" ticked (default on)
  notifyBill?: boolean; // tell the farmer when a new udhaar bill is made (default on)
  notifyReceipt?: boolean; // tell the farmer when a khata payment is recorded (default on)
  notifyPlan?: boolean; // instalment-due reminders (default on)
  notifyPromise?: boolean; // remind on the day the farmer promised to pay (default on)
  notifyHarvest?: boolean; // a soft nudge on the 10th of a harvest month (default off)
  notifyHour?: number; // hour (IST, 0-23) the daily reminders go out (default 19)
}

/** Something the shop shows in the Kisan app: banner, offer, video, notice or a booking. */
export type PostKind = "banner" | "offer" | "video" | "notice" | "booking";
export interface Post extends SyncFields {
  kind: PostKind;
  title: string;
  body: string;
  image: string; // data URL ("" = none), made small before saving
  link: string; // YouTube / Instagram / any https link ("" = none)
  from: string; // yyyy-mm-dd ("" = from now)
  till: string; // yyyy-mm-dd ("" = no end)
  status: "live" | "draft" | "stopped";
  notify?: boolean; // also send a phone notification to farmers who agreed to offers (once)
  // Booking only
  productId?: string;
  itemName?: string; // what is booked, e.g. "DAP 50kg"
  unitLabel?: string; // "bag"
  rate?: number; // today's rate per unit, for the advance
  maxQty?: number; // per farmer (0 = no limit)
  advancePct?: number; // % of qty x rate asked as advance (0 = no advance)
  pickupFrom?: string; // yyyy-mm-dd
}

/** Optional parts of the app the owner can switch off to keep screens simple. */
export type Feature = "estimates" | "orders" | "schemes" | "interest" | "compliance" | "insights" | "reminders" | "recovery" | "marketing" | "reorder" | "kisanApp";
export const FEATURES: Feature[] = ["compliance", "estimates", "orders", "schemes", "interest", "insights", "reminders", "recovery", "marketing", "reorder", "kisanApp"];

export interface CropProfile extends SyncFields {
  farmerId: string;
  season: string;
  cropName: string;
  variety: string;
  acreage: number;
  sowingDate: string;
  irrigation: string;
  soilType: string;
  notes: string;
  status: "active" | "completed";
}
export interface CropActivity extends SyncFields {
  cropId: string;
  farmerId: string;
  kind: "fertilizer" | "pesticide" | "irrigation" | "pest_observation" | "harvest";
  date: string;
  productName: string;
  quantity: number;
  unit: string;
  area: number;
  actualCost: number;
  notes: string;
  followUpDate?: string;
  saleItemId?: string;
  sourceSaleId?: string;
  sourceSaleItemIndex?: number;
  target?: string; // pest or disease observed
  severity?: "low" | "medium" | "high" | "severe";
  irrigationSource?: string;
  durationMinutes?: number;
  qualityGrade?: string;
  sellingPrice?: number; // amount per recorded harvest unit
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
  photo?: string; // picture for the Kisan app: path in the product-photos storage ("" = none)
  scarce?: 0 | 1; // short supply (e.g. urea/DAP shortage): warn before selling it on udhaar to late payers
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
  address?: string;
  pin?: string;
  noInterest?: 0 | 1; // farmer: never charge interest
  agristackId?: string; // farmer: government AgriStack Farmer ID
  marketingOk?: 0 | 1; // farmer agreed to receive offers and advice
  lastRemindedAt?: string; // when the last udhaar reminder was sent
  followUpDate?: string; // farmer promised to pay by this date (no reminders before it)
  followUpNote?: string; // what the farmer said
  promiseAmount?: number;
  cropPromptSkippedYear?: string; // year in which staff skipped the automatic crop setup prompt
  portalToken?: string; // farmer: secret part of his Kisan app link
  portalPin?: string; // farmer: hash of his 4-digit Kisan app PIN (never the PIN itself)
  harvestMonths?: number[]; // farmer: months (1-12) his crops are harvested; reminders go then
  plan?: InstalmentPlan; // farmer: agreed instalments for old udhaar
}

/** Old udhaar split into dated instalments. Reminders ask only for what is due. */
export interface InstalmentPlan {
  start: string; // yyyy-mm-dd the plan was agreed
  parts: { date: string; amount: number }[];
  note?: string;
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
  orderId?: string; // made from this Kisan app order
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
  monthlyId?: string; // set when this pays a monthly expense
}

/** Cash that leaves or enters the drawer without being income or an expense. */
export interface CashMove extends SyncFields {
  date: string;
  kind: "bank" | "home" | "add"; // bank = deposited in bank, home = owner took home, add = cash put into the drawer
  amount: number;
  note: string;
}

/** A bill that comes every month (rent, salary, electricity). */
export interface MonthlyExpense {
  id: string;
  head: string;
  amount: number; // usual amount; the actual can differ when paid
  day: number; // day of the month it falls due (1-28)
  mode: PayMode;
  note: string; // e.g. the staff member's name for a salary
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

/** Manual change to a party balance: interest charged, discount / write-off
 * given at settlement, or a company scheme credit note. amount > 0 raises the
 * balance (farmer owes more / we owe supplier more); < 0 lowers it. */
export interface Adjustment extends SyncFields {
  partyId: string;
  date: string;
  amount: number;
  kind: "interest" | "discount" | "writeoff" | "scheme" | "other";
  refNo: string;
  note: string;
}

export interface Estimate extends SyncFields {
  no: string;
  date: string;
  validTill: string;
  partyId: string;
  partyName: string;
  partyState: string;
  items: LineItem[];
  taxable: number;
  tax: number;
  interState: 0 | 1;
  roundOff: number;
  total: number;
  status: "open" | "converted" | "cancelled";
  saleId: string;
  note: string;
}

export interface OrderLine {
  productId: string;
  name: string;
  unit: string;
  qty: number;
  rate: number; // expected purchase rate, excl. GST
}

export interface PurchaseOrder extends SyncFields {
  no: string;
  date: string;
  supplierId: string;
  supplierName: string;
  items: OrderLine[];
  total: number;
  status: "open" | "received" | "cancelled";
  purchaseId: string;
  note: string;
}

export interface SchemeSlab {
  min: number; // target reached (rupees or units)
  rate: number;
  kind: "pct" | "perUnit" | "fixed";
}

/** A company scheme: buy above a target in a period, earn a rebate. */
export interface Scheme extends SyncFields {
  name: string;
  company: string;
  supplierId: string; // who issues the credit note
  from: string;
  to: string;
  basis: "value" | "qty";
  category: "" | Category;
  slabs: SchemeSlab[];
  status: "running" | "claimed" | "settled" | "lost";
  claimDate: string;
  claimAmount: number;
  settledAmount: number;
  creditNoteNo: string;
  note: string;
}

/** Stock shown on the fertilizer PoS (iFMS) machine on a date. */
export interface PosCheck extends SyncFields {
  date: string;
  productId: string;
  posQty: number;
  bookQty: number;
  note: string;
}
