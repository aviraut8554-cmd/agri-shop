import { addDays, calcPurchaseLine, calcSaleLine } from "./calc";
import { audit, db, nowIso, stamp, today } from "./db";
import {
  addOpeningStock, adjustStock, batchesWithStock, cashBook, saveReturn, savePayment, savePurchase, saveSale,
  type Ctx, type PurchaseLineInput,
} from "./ops";
import type { Category, LineItem, Party, Product } from "./types";

/** Sample data for demos: at least one entry on every screen. All entries go
 * through the normal business logic, so totals, stock and khata are consistent. */
export async function seedDemo(ctx: Ctx): Promise<void> {
  if ((await db.products.count()) > 0 || (await db.sales.count()) > 0) {
    throw new Error("This shop already has data. Demo data can only be loaded into an empty shop.");
  }
  const td = today();
  const d = (n: number) => addDays(td, n);
  const shop = await db.shops.get(ctx.shopId);
  const state = shop?.state || "Maharashtra";

  if (shop && !shop.address) {
    await db.shops.update(shop.id, {
      address: "Main Road, Shirur, Dist. Pune 412210",
      phone: "9800000000",
      gstin: "27ABCDE1234F1Z5",
      updatedAt: nowIso(),
    });
  }

  /* Products with opening stock */
  type P = [name: string, local: string, cat: Category, company: string, tech: string, pack: string, unit: string, hsn: string, gst: number, mrp: number, sale: number, reorder: number, batch: string, expiryDays: number, qty: number, cost: number];
  const list: P[] = [
    ["Coragen 60ml", "कोराजन", "pesticide", "FMC", "Chlorantraniliprole 18.5% SC", "60 ml", "btl", "3808", 18, 650, 620, 5, "CG2411", 420, 10, 480],
    ["Ampligo 80ml", "एम्प्लिगो", "pesticide", "Syngenta", "Chlorantraniliprole + Lambda-cyhalothrin", "80 ml", "btl", "3808", 18, 520, 500, 4, "AM2402", 45, 12, 400],
    ["Saaf 250g", "साफ", "pesticide", "UPL", "Carbendazim 12% + Mancozeb 63% WP", "250 g", "pkt", "3808", 18, 290, 280, 10, "SF2405", 300, 6, 215],
    ["Roundup 1L", "राउंडअप", "pesticide", "Bayer", "Glyphosate 41% SL", "1 L", "btl", "3808", 18, 690, 670, 3, "RU2401", 500, 2, 560],
    ["Imidacloprid 100ml", "इमिडा", "pesticide", "Dhanuka", "Imidacloprid 17.8% SL", "100 ml", "btl", "3808", 18, 180, 170, 2, "IM2302", -20, 4, 120],
    ["DAP 50kg", "डीएपी", "fertilizer", "IFFCO", "Di-ammonium phosphate 18:46:0", "50 kg", "bag", "3105", 5, 1350, 1350, 10, "D-1124", 900, 30, 1250],
    ["Urea 45kg", "युरिया", "fertilizer", "RCF", "Urea 46% N (neem coated)", "45 kg", "bag", "3102", 5, 266.5, 266.5, 20, "U-1124", 900, 80, 242],
    ["10:26:26 50kg", "१०:२६:२६", "fertilizer", "Mahadhan", "NPK 10:26:26", "50 kg", "bag", "3105", 5, 1470, 1470, 5, "M-1024", 900, 10, 1380],
    ["Soybean JS-335 30kg", "सोयाबीन बियाणे", "seed", "Mahabeej", "Soybean JS-335", "30 kg", "bag", "1201", 0, 2800, 2750, 3, "MB-SY-24", 200, 4, 2500],
    ["Bt Cotton 475g", "कापूस बियाणे", "seed", "Rasi Seeds", "Bt cotton hybrid", "475 g", "pkt", "1207", 0, 864, 864, 10, "RS-659", 240, 20, 760],
    ["Neem Oil 1L", "निम तेल", "bio", "Organic India", "Azadirachtin 1500 ppm", "1 L", "btl", "3808", 5, 350, 340, 3, "NO-24", 360, 8, 260],
  ];
  const P: Record<string, Product> = {};
  for (const [name, local, cat, company, tech, pack, unit, hsn, gst, mrp, sale, reorder, batch, exp, qty, cost] of list) {
    const p = stamp(ctx.shopId, ctx.user, {
      name, nameLocal: local, category: cat, company, technical: tech, code: "", hsn, gstRate: gst, mrp, saleRate: sale,
      unit, packSize: pack, reorderLevel: reorder, batchTracked: 1 as const, active: 1 as const,
    });
    await db.products.add(p);
    await addOpeningStock(ctx, p.id, batch, d(exp), qty, cost, mrp);
    P[name] = p;
  }

  /* Farmers and suppliers */
  const party = async (type: "farmer" | "supplier", name: string, local: string, village: string, phone: string, extra: Partial<Party> = {}) => {
    const x = stamp(ctx.shopId, ctx.user, {
      type, name, nameLocal: local, village, phone, gstin: "", state, creditLimit: 0, creditDays: type === "supplier" ? 30 : 0,
      openingBalance: 0, companies: "", notes: "", ...extra,
    });
    await db.parties.add(x);
    return x;
  };
  const ramesh = await party("farmer", "Ramesh Patil", "रमेश पाटील", "Shirur", "9800000001", { openingBalance: 2500, creditLimit: 50000, notes: "8 acre, soybean and gram" });
  const suresh = await party("farmer", "Suresh Jadhav", "सुरेश जाधव", "Pabal", "9800000002", { creditLimit: 30000 });
  const ganesh = await party("farmer", "Ganesh More", "गणेश मोरे", "Shirur", "9800000003");
  const sunita = await party("farmer", "Sunita Pawar", "सुनीता पवार", "Talegaon", "9800000004", { creditLimit: 20000 });
  const mahesh = await party("farmer", "Mahesh Shinde", "महेश शिंदे", "Pabal", "9800000005");
  const vijay = await party("farmer", "Vijay Gaikwad", "विजय गायकवाड", "Kendur", "9800000006", { openingBalance: -500, notes: "Advance paid" });
  const shree = await party("supplier", "Shree Agro Distributors", "", "Pune", "9800000011", { gstin: "27AAACS1111A1Z1", creditDays: 30, companies: "FMC, Syngenta, Bayer, UPL" });
  const kisan = await party("supplier", "Kisan Fertilizers", "", "Shikrapur", "9800000012", { gstin: "27AAACK2222B1Z2", creditDays: 15, companies: "IFFCO, RCF, Mahadhan" });
  const mahabeej = await party("supplier", "Mahabeej Depot", "", "Pune", "9800000013", { gstin: "27AAACM3333C1Z3", creditDays: 45, openingBalance: 12000 });

  /* Purchases on credit */
  const pl = async (name: string, batch: string, expDays: number, qty: number, free: number, rate: number, disc = 0): Promise<PurchaseLineInput> => {
    const p = P[name];
    return {
      ...calcPurchaseLine({
        productId: p.id, batchId: "", name: p.name, hsn: p.hsn, batchNo: batch, expiry: d(expDays), unit: p.unit,
        qty, freeQty: free, rate, discountPct: disc, gstRate: p.gstRate, taxable: 0, tax: 0, amount: 0,
      }),
      mrp: p.mrp,
      mfgDate: "",
    };
  };
  const p1 = await savePurchase(ctx, shree, "SA-1021", d(-50), "", state, [
    await pl("Coragen 60ml", "CG2411", 420, 20, 1, 500, 4),
    await pl("Roundup 1L", "RU2401", 500, 10, 0, 560),
  ]);
  await savePurchase(ctx, kisan, "KF-332", d(-10), "", state, [
    await pl("DAP 50kg", "D-1124", 900, 40, 0, 1190),
    await pl("Urea 45kg", "U-1124", 900, 50, 0, 230),
    await pl("10:26:26 50kg", "M-1024", 900, 20, 0, 1315),
  ]);
  await savePurchase(ctx, mahabeej, "MB-77", d(-5), "", state, [
    await pl("Soybean JS-335 30kg", "MB-SY-24", 200, 15, 0, 2500),
    await pl("Bt Cotton 475g", "RS-659", 240, 30, 0, 760),
  ]);

  /* Sales: cash, UPI, credit and mixed */
  const sl = async (name: string, qty: number, discountPct = 0): Promise<LineItem> => {
    const p = P[name];
    const b = (await batchesWithStock(p.id)).find((x) => x.qty > 0 && (!x.expiry || x.expiry >= td))!;
    return calcSaleLine({
      productId: p.id, batchId: b.id, name: p.name, hsn: p.hsn, batchNo: b.batchNo, expiry: b.expiry, unit: p.unit,
      qty, rate: p.saleRate, discountPct, gstRate: p.gstRate, taxable: 0, tax: 0, amount: 0,
    });
  };
  const sell = async (date: string, who: Party | null, items: LineItem[], pay: "cash" | "upi" | "credit" | number, dueDays = 100, season = "Rabi 2027 harvest") => {
    const total = Math.round(items.reduce((s, i) => s + i.amount, 0));
    const paidCash = pay === "cash" ? total : typeof pay === "number" ? pay : 0;
    const paidUpi = pay === "upi" ? total : 0;
    return saveSale(ctx, { date, party: who, partyState: who?.state || state, shopState: state, items, paidCash, paidUpi, dueDate: addDays(date, dueDays), season });
  };
  await sell(d(-40), ramesh, [await sl("DAP 50kg", 4), await sl("Coragen 60ml", 2)], "credit", 30, "Kharif 2026 harvest");
  await sell(d(-30), null, [await sl("Urea 45kg", 5)], "cash");
  await sell(d(-20), suresh, [await sl("Soybean JS-335 30kg", 2)], 2000);
  const g = await sell(d(-12), ganesh, [await sl("Roundup 1L", 1), await sl("Neem Oil 1L", 2)], "upi");
  await sell(d(-6), sunita, [await sl("Bt Cotton 475g", 4), await sl("10:26:26 50kg", 2)], "credit");
  await sell(d(-2), mahesh, [await sl("Saaf 250g", 2, 5)], "cash");
  await sell(d(-1), ramesh, [await sl("Ampligo 80ml", 1)], "credit");
  await sell(td, null, [await sl("Urea 45kg", 2)], "cash");
  await sell(td, vijay, [await sl("DAP 50kg", 2), await sl("Urea 45kg", 4)], "credit");

  /* Payments */
  await savePayment(ctx, ramesh, { date: d(-8), amount: 5000, mode: "cash", reference: "", chequeDate: "", note: "Part payment" });
  await savePayment(ctx, suresh, { date: d(-3), amount: 1000, mode: "upi", reference: "UPI 4521", chequeDate: "", note: "" });
  await savePayment(ctx, shree, { date: d(-15), amount: 8000, mode: "bank", reference: "NEFT 77812", chequeDate: "", note: "" });
  await savePayment(ctx, mahabeej, { date: d(-4), amount: 5000, mode: "cheque", reference: "CHQ 001245", chequeDate: d(-4), note: "" });

  /* Returns: farmer returns a bottle (cash back); damaged item back to supplier (credit note pending) */
  const neem = g.items.find((i) => i.name === "Neem Oil 1L")!;
  await saveReturn(ctx, "sale", g.id, g.billNo, ganesh.id, [calcSaleLine({ ...neem, qty: 1 })], "cash");
  const ru = p1.items.find((i) => i.name === "Roundup 1L")!;
  await saveReturn(ctx, "purchase", p1.id, p1.billNo, shree.id, [calcPurchaseLine({ ...ru, qty: 1, freeQty: 0 })], "credit");

  /* Stock adjustment */
  const nb = (await batchesWithStock(P["Neem Oil 1L"].id))[0];
  await adjustStock(ctx, nb, -1, "leakage", "Bottle leaked");

  /* Expenses */
  const expense = async (date: string, head: string, amount: number, mode: "cash" | "bank" | "upi", note = "") => {
    const e = stamp(ctx.shopId, ctx.user, { date, head, amount, mode, note });
    await db.expenses.add(e);
    await audit(ctx.shopId, ctx.user, "expenses", e.id, "create", `${head} ${amount}`);
  };
  await expense(d(-30), "Rent", 8000, "bank", "Shop rent");
  await expense(d(-1), "Hamali / loading", 300, "cash", "Unloading DAP");
  await expense(td, "Tea / misc", 60, "cash");

  /* Close yesterday's day */
  const y = await cashBook(d(-1));
  await db.dayClosings.add(stamp(ctx.shopId, ctx.user, { date: d(-1), expectedCash: y.closing, countedCash: y.closing, note: "Demo" }));

  /* Licences (insecticide renewal due soon) */
  for (const [kind, number, days] of [["insecticide", "LCIS/PUN/2023/1187", 40], ["fertilizer", "FCO/PUN/2022/0456", 300], ["seed", "SL/PUN/2021/0932", 500]] as const) {
    await db.licences.add(stamp(ctx.shopId, ctx.user, { kind, number, validTill: d(days) }));
  }
}
