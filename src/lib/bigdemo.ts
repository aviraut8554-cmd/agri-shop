/* Big-shop test data for the platform admin: two years of a busy agri-input shop
 * (about ₹5 crore of sales, ~1,100 farmers, 18 suppliers, 240 products).
 * Every bill, purchase, payment and return goes through the normal business logic
 * (ops.ts) with a moving clock, so totals, stock, khata and day closings agree.
 * Written into the local database; the normal sync then sends it to the cloud. */
import { audit, db, stamp } from "./db";
import * as ops from "./ops";
import { addDays, calcPurchaseLine, calcSaleLine, r2 } from "./calc";
import { CATALOG } from "./catalog";
import type { Batch, LineItem, Party, PayMode, Product, Purchase } from "./types";

export const BIG_SHOP_NAME = "Sai Krishi Seva Kendra (2-year test)";

export async function generateBigShop(shopId: string, endDate: string, onProgress?: (msg: string) => void, SCALE = 0.9, QF = 0.33) {
  const RealDate = Date;
  let NOW = RealDate.parse(addDays(endDate, -729) + "T09:00:00+05:30");
  class FakeDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(NOW);
      else super(...(a as [string]));
    }
    static now() {
      return NOW;
    }
  }
  const g = globalThis as { Date: DateConstructor };
  g.Date = FakeDate as unknown as DateConstructor;
  try {
    return await run();
  } finally {
    g.Date = RealDate;
  }

  async function run() {
  /* ---------- seeded random ---------- */
  let seed = 20261215;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const wpick = <T,>(xs: [T, number][]) => {
    const tot = xs.reduce((s, x) => s + x[1], 0);
    let r = rnd() * tot;
    for (const [x, w] of xs) if ((r -= w) <= 0) return x;
    return xs[xs.length - 1][0];
  };
  const setClock = (date: string, hh = 10, mm = 0) => {
    NOW = RealDate.parse(`${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ri(0, 59)).padStart(2, "0")}+05:30`);
  };

  const END = endDate;
  const START = addDays(END, -729);
  const owner = { shopId, user: "Avi" };
  const staff = { shopId, user: "Rahul" };
  const state = "Maharashtra";

  /* ---------- shop ---------- */
  setClock(START, 9);
  await db.shops.add({
    ...stamp(shopId, "Avi", {
      name: "Sai Krishi Seva Kendra (2-year test)",
      address: "Market Yard Road, Shirur, Dist. Pune 412210",
      phone: "9000000000",
      gstin: "27AAAPT1234K1Z9",
      state,
      billFooter: "Goods once sold will be taken back only as per rules. Use as per label.",
      paperSize: "80mm" as const,
      billLang: "mr" as const,
      pin: "412210",
      upiId: "saikrishi@upi",
      features: { estimates: 1, orders: 1, schemes: 1, interest: 0, insights: 1, compliance: 1 },
      monthlyExpenses: [
        { id: "m-rent", head: "Rent", amount: 15000, day: 1, mode: "bank" as const, note: "Shop rent" },
        { id: "m-rahul", head: "Salary", amount: 14000, day: 1, mode: "bank" as const, note: "Rahul" },
        { id: "m-sagar", head: "Salary", amount: 11000, day: 1, mode: "cash" as const, note: "Sagar (helper)" },
        { id: "m-light", head: "Electricity", amount: 2500, day: 5, mode: "upi" as const, note: "MSEB" },
        { id: "m-phone", head: "Phone / internet", amount: 599, day: 15, mode: "upi" as const, note: "" },
      ],
    }),
    id: shopId,
  });

  /* ---------- products from the ready list, with prices ---------- */
  const fertCo = ["IFFCO", "RCF", "Chambal", "Coromandel", "Mahadhan", "NFL", "Deepak"];
  const packQty = (pack: string) => {
    const m = /([\d.]+)\s*(kg|g|l|ml|L)/i.exec(pack);
    if (!m) return { v: 1, u: "pc" };
    const v = Number(m[1]);
    const u = m[2].toLowerCase();
    return u === "g" ? { v: v / 1000, u: "kg" } : u === "ml" ? { v: v / 1000, u: "l" } : { v, u };
  };
  const basePrice = (c: (typeof CATALOG)[number]): number => {
    const q = packQty(c.packSize).v;
    const n = c.name.toLowerCase();
    switch (c.kind) {
      case "fertilizer":
        if (n.startsWith("urea")) return 266.5;
        if (n.startsWith("dap")) return 1350;
        if (n.startsWith("mop")) return 1700;
        if (n.startsWith("ssp")) return 560;
        if (n.includes("20:20")) return 1300;
        return 1470;
      case "watersoluble":
        return Math.round((150 + rnd() * 120) * Math.max(q, 0.5));
      case "micronutrient":
        return Math.round((90 + rnd() * 200) * Math.max(q, 0.5));
      case "organic":
        return Math.round(Math.max(q, 1) * (12 + rnd() * 10));
      case "insecticide":
        return Math.round((1800 + rnd() * 6000) * q + 40);
      case "fungicide":
        return Math.round((900 + rnd() * 2500) * q + 30);
      case "herbicide":
        return Math.round((500 + rnd() * 1800) * q + 30);
      case "growth":
        return Math.round((800 + rnd() * 2500) * q + 40);
      case "seed": {
        if (n.includes("cotton")) return 864;
        if (n.includes("soybean")) return Math.round(q * 95);
        if (n.includes("wheat")) return Math.round(q * 52);
        if (n.includes("gram")) return Math.round(q * 110);
        if (n.includes("maize")) return Math.round(q * 340);
        if (n.includes("groundnut")) return Math.round(q * 150);
        if (n.includes("paddy")) return Math.round(q * 70);
        return Math.round(q * 260 + 60);
      }
      case "vegseed":
        return Math.round(300 + rnd() * 1200);
    }
  };
  type PInfo = { p: Product; kind: string; cost: number; supplier: string; shelfDays: number; pop: number };
  const products: PInfo[] = [];
  for (const c of CATALOG) {
    const company = c.company || (c.category === "fertilizer" ? pick(fertCo) : c.category === "seed" ? pick(["Mahabeej", "Nuziveedu", "Rasi Seeds", "Ankur", "Kaveri"]) : "Local");
    const sale = basePrice(c);
    const p = stamp(shopId, "Avi", {
      name: c.name, nameLocal: "", category: c.category, company, technical: c.technical, code: "", hsn: c.hsn, gstRate: c.gstRate,
      mrp: Math.round(sale * 1.04), saleRate: sale, unit: c.unit, packSize: c.packSize,
      reorderLevel: c.category === "fertilizer" ? 20 : 4, batchTracked: 1 as const, active: 1 as const,
    });
    await db.products.add(p);
    const margin = c.category === "fertilizer" ? 0.06 : c.category === "seed" ? 0.1 : 0.18 + rnd() * 0.1;
    const pre = c.gstRate ? sale / (1 + c.gstRate / 100) : sale;
    const pop = c.kind === "fertilizer" ? 8 : c.kind === "seed" ? 3 : c.kind === "vegseed" ? 0.6 : c.kind === "organic" ? 0.8 : 1 + rnd() * 1.5;
    products.push({ p, kind: c.kind, cost: r2(pre * (1 - margin)), supplier: "", shelfDays: c.category === "seed" ? 300 : c.category === "fertilizer" ? 1500 : 720, pop });
  }

  /* ---------- suppliers ---------- */
  const mkParty = async (x: Partial<Party> & { type: "farmer" | "supplier"; name: string }) => {
    const p = stamp(shopId, "Avi", {
      nameLocal: "", village: "", phone: "", gstin: "", state, creditLimit: 0, creditDays: 0, openingBalance: 0, companies: "", notes: "", ...x,
    }) as Party;
    await db.parties.add(p);
    return p;
  };
  const supDefs: [string, string, number, (pi: PInfo) => boolean][] = [
    ["Kisan Fertilizers", "Shikrapur", 15, (pi) => pi.kind === "fertilizer" && rnd() < 0.6],
    ["Maharashtra Agro Fert Depot", "Pune", 21, (pi) => pi.kind === "fertilizer"],
    ["Shree Agro Distributors", "Pune", 30, (pi) => ["insecticide", "fungicide"].includes(pi.kind) && rnd() < 0.5],
    ["Om Sai Pesticides", "Ahmednagar", 45, (pi) => ["insecticide", "herbicide"].includes(pi.kind) && rnd() < 0.6],
    ["Ganesh Crop Care", "Shirur", 30, (pi) => ["fungicide", "growth", "herbicide"].includes(pi.kind) && rnd() < 0.6],
    ["Patil Agencies", "Baramati", 60, (pi) => ["insecticide", "fungicide", "herbicide", "growth"].includes(pi.kind)],
    ["Mahabeej Depot", "Pune", 45, (pi) => pi.kind === "seed" && rnd() < 0.5],
    ["Nandan Seeds Corporation", "Jalna", 60, (pi) => pi.kind === "seed"],
    ["Green Gold Veg Seeds", "Nashik", 30, (pi) => pi.kind === "vegseed"],
    ["Bharat Water Soluble", "Pune", 30, (pi) => pi.kind === "watersoluble"],
    ["Jivan Micronutrients", "Satara", 30, (pi) => pi.kind === "micronutrient" || pi.kind === "organic"],
    ["Raje Agro Traders", "Shikrapur", 30, () => false],
    ["Sahyadri Bio Inputs", "Pune", 30, () => false],
    ["Vitthal Krishi Wholesale", "Ahmednagar", 15, () => false],
    ["Laxmi Seeds & Pesticides", "Daund", 45, () => false],
    ["Mauli Agro Distributors", "Talegaon", 30, () => false],
    ["Kalyan Fertilizers", "Chakan", 21, () => false],
    ["Shivam Crop Science", "Pune", 45, () => false],
  ];
  const suppliers: Party[] = [];
  let sn = 1;
  for (const [name, town, days] of supDefs) {
    suppliers.push(await mkParty({
      type: "supplier", name, village: town, phone: `90000001${String(sn).padStart(2, "0")}`, creditDays: days,
      gstin: `27AAAC${String.fromCharCode(64 + sn)}${1000 + sn}A1Z${sn % 10}`, openingBalance: sn <= 6 ? ri(20000, 180000) : 0,
    }));
    sn++;
  }
  for (const pi of products) {
    const i = supDefs.findIndex((d) => d[3](pi));
    pi.supplier = suppliers[i >= 0 ? i : ri(11, 17)].id;
  }
  const supById = new Map(suppliers.map((s) => [s.id, s]));

  /* ---------- farmers ---------- */
  const first: [string, string][] = [["Ramesh", "रमेश"], ["Suresh", "सुरेश"], ["Ganesh", "गणेश"], ["Mahesh", "महेश"], ["Vijay", "विजय"], ["Sanjay", "संजय"], ["Rajendra", "राजेंद्र"], ["Dattatray", "दत्तात्रय"], ["Balasaheb", "बाळासाहेब"], ["Sopan", "सोपान"], ["Nivrutti", "निवृत्ती"], ["Bhausaheb", "भाऊसाहेब"], ["Santosh", "संतोष"], ["Prakash", "प्रकाश"], ["Ashok", "अशोक"], ["Anil", "अनिल"], ["Sunil", "सुनील"], ["Dnyaneshwar", "ज्ञानेश्वर"], ["Tukaram", "तुकाराम"], ["Shivaji", "शिवाजी"], ["Vitthal", "विठ्ठल"], ["Pandurang", "पांडुरंग"], ["Nitin", "नितीन"], ["Amol", "अमोल"], ["Sachin", "सचिन"], ["Rahul", "राहुल"], ["Kiran", "किरण"], ["Sandip", "संदीप"], ["Dilip", "दिलीप"], ["Baban", "बबन"], ["Kisan", "किसन"], ["Machhindra", "मच्छिंद्र"], ["Laxman", "लक्ष्मण"], ["Bapu", "बापू"], ["Popat", "पोपट"], ["Sunita", "सुनीता"], ["Mangal", "मंगल"], ["Sarika", "सारिका"], ["Kamal", "कमल"], ["Shobha", "शोभा"]];
  const last: [string, string][] = [["Patil", "पाटील"], ["Jadhav", "जाधव"], ["More", "मोरे"], ["Pawar", "पवार"], ["Shinde", "शिंदे"], ["Gaikwad", "गायकवाड"], ["Kale", "काळे"], ["Thorat", "थोरात"], ["Bhosale", "भोसले"], ["Kadam", "कदम"], ["Deshmukh", "देशमुख"], ["Shelke", "शेळके"], ["Dhumal", "धुमाळ"], ["Gawade", "गावडे"], ["Kolhe", "कोल्हे"], ["Wable", "वाबळे"], ["Pachpute", "पाचपुते"], ["Shirke", "शिर्के"], ["Lande", "लांडे"], ["Jagtap", "जगताप"], ["Bhalekar", "भालेकर"], ["Kharat", "खरात"], ["Nimbalkar", "निंबाळकर"], ["Ghule", "घुले"], ["Mane", "माने"], ["Sable", "साबळे"], ["Dhamale", "ढमाले"], ["Raut", "राऊत"], ["Chavan", "चव्हाण"], ["Kute", "कुटे"]];
  const villages = ["Shirur", "Pabal", "Kendur", "Talegaon Dhamdhere", "Shikrapur", "Malthan", "Nhavare", "Karde", "Ranjangaon", "Koregaon Bhima", "Sanaswadi", "Vadgaon Rasai", "Mandavgan Farata", "Inamgaon", "Takali Haji", "Kavathe Yamai", "Pimpalner", "Jategaon", "Kanhur Mesai", "Dhanore", "Sone Sangvi", "Nimgaon Mhalungi", "Amdabad", "Babhulsar", "Ganegaon", "Kondapuri", "Wadu", "Kasari"];
  type F = { p: Party; kind: "good" | "slow" | "bad"; acres: number; crop: "soy" | "cotton" | "onion" | "sugar" | "mixed"; active: boolean };
  const farmers: F[] = [];
  let phoneN = 1;
  const newFarmer = async (opening = 0) => {
    const [fe, fl] = pick(first);
    const [le, ll] = pick(last);
    const kind = wpick<F["kind"]>([["good", 60], ["slow", 30], ["bad", 10]]);
    const acres = wpick([[2, 30], [4, 30], [7, 20], [12, 12], [25, 8]] as [number, number][]);
    const f: F = {
      p: await mkParty({
        type: "farmer", name: `${fe} ${le}`, nameLocal: `${fl} ${ll}`, village: pick(villages),
        phone: rnd() < 0.9 ? `90${String(10000000 + phoneN++).padStart(8, "0")}` : "",
        creditLimit: kind === "bad" ? 15000 : acres * 6000, openingBalance: opening, notes: `${acres} acre`,
        marketingOk: rnd() < 0.5 ? 1 : 0,
      }),
      kind, acres, crop: wpick([["soy", 30], ["cotton", 20], ["onion", 20], ["sugar", 10], ["mixed", 20]] as [F["crop"], number][]), active: true,
    };
    farmers.push(f);
    return f;
  };
  for (let i = 0; i < 700 * SCALE; i++) await newFarmer(rnd() < 0.35 ? ri(5, 120) * 100 : 0);

  /* ---------- stock tracking (mirror of stock moves, for fast batch choice) ---------- */
  const batchQty = new Map<string, number>();
  const prodBatches = new Map<string, Batch[]>();
  const refreshBatches = async (productId: string) => {
    prodBatches.set(productId, (await db.batches.where("productId").equals(productId).toArray()).filter((b) => !b.deleted));
  };
  const stockOf = (productId: string, onDate: string) =>
    (prodBatches.get(productId) ?? []).reduce((s, b) => s + ((!b.expiry || b.expiry >= onDate) ? (batchQty.get(b.id) ?? 0) : 0), 0);

  /* ---------- seasons: what sells when ---------- */
  const monthWeight = [1.0, 0.7, 0.6, 0.5, 0.9, 2.4, 2.8, 1.9, 1.5, 1.7, 1.8, 1.2]; // Jan..Dec
  const kindWeight = (m: number): Record<string, number> => {
    const kharifSow = m === 6 || m === 7, rabiSow = m === 10 || m === 11, spray = [8, 9, 12, 1].includes(m);
    return {
      fertilizer: kharifSow || rabiSow ? 45 : spray ? 25 : 15,
      seed: kharifSow ? 30 : rabiSow ? 22 : 2,
      vegseed: [2, 3, 6, 9, 10].includes(m) ? 6 : 2,
      insecticide: spray ? 30 : 14,
      fungicide: spray ? 18 : 9,
      herbicide: kharifSow || m === 8 ? 12 : 5,
      watersoluble: spray ? 12 : 6,
      micronutrient: 6,
      organic: 3,
      growth: spray ? 5 : 2,
    };
  };
  const byKind = new Map<string, PInfo[]>();
  for (const pi of products) byKind.set(pi.kind, [...(byKind.get(pi.kind) ?? []), pi]);
  const pickProduct = (m: number) => {
    const kind = wpick(Object.entries(kindWeight(m)));
    const list = byKind.get(kind) ?? products;
    return wpick(list.map((x) => [x, x.pop] as [PInfo, number]));
  };
  const qtyFor = (pi: PInfo, f: F | null) => {
    const a = f ? f.acres : 1.5;
    if (pi.kind === "fertilizer") return Math.min(40, Math.max(1, Math.round(a * QF * (0.25 + rnd() * 0.7))));
    if (pi.kind === "seed") return Math.min(30, Math.max(1, Math.round(a * QF * (0.12 + rnd() * 0.35))));
    if (pi.kind === "organic") return ri(1, 3);
    return Math.max(1, Math.round((a / 7) * QF * (0.5 + rnd() * 1.2)));
  };

  /* ---------- purchases ---------- */
  let supBillNo = 1000;
  const restock = async (date: string, want: Map<string, number>, user = owner) => {
    const bySup = new Map<string, { pi: PInfo; qty: number }[]>();
    for (const [pid, qty] of want) {
      const pi = products.find((x) => x.p.id === pid)!;
      bySup.set(pi.supplier, [...(bySup.get(pi.supplier) ?? []), { pi, qty }]);
    }
    for (const [sid, lines] of bySup) {
      const sup = supById.get(sid)!;
      const ls = lines.map(({ pi, qty }) => {
        const free = pi.p.category === "pesticide" && qty >= 10 && rnd() < 0.3 ? Math.floor(qty / 10) : 0;
        return {
          ...calcPurchaseLine({
            productId: pi.p.id, batchId: "", name: pi.p.name, hsn: pi.p.hsn, batchNo: `${pi.p.name.slice(0, 2).toUpperCase()}${date.slice(2, 4)}${date.slice(5, 7)}${ri(10, 99)}`,
            expiry: addDays(date, pi.shelfDays + ri(-60, 60)), unit: pi.p.unit, qty, freeQty: free, rate: r2(pi.cost * (1 + (rnd() - 0.5) * 0.04)),
            discountPct: rnd() < 0.2 ? ri(1, 4) : 0, gstRate: pi.p.gstRate, taxable: 0, tax: 0, amount: 0,
          }),
          mrp: pi.p.mrp, mfgDate: "",
        };
      });
      setClock(date, ri(11, 17), ri(0, 59));
      const pur = await ops.savePurchase(user, sup, `${sup.name.split(" ")[0].slice(0, 3).toUpperCase()}-${supBillNo++}`, date, "", state, ls);
      for (const li of pur.items) {
        batchQty.set(li.batchId, r2((batchQty.get(li.batchId) ?? 0) + li.qty + (li.freeQty ?? 0)));
        await refreshBatches(li.productId);
      }
      openPurchases.push(pur);
      // Hamali for unloading heavy goods
      if (lines.some((l) => l.pi.kind === "fertilizer")) await expense(date, "Hamali / loading", ri(3, 12) * 100, "cash", `Unloading ${sup.name}`);
    }
  };
  const openPurchases: Purchase[] = [];

  const expense = async (date: string, head: string, amount: number, mode: "cash" | "bank" | "upi", note = "", monthlyId = "") => {
    const e = stamp(shopId, "Avi", { date, head, amount, mode, note, ...(monthlyId ? { monthlyId } : {}) });
    await db.expenses.add(e);
    await audit(shopId, "Avi", "expenses", e.id, "create", `${head} ${amount}`);
  };

  // Opening stock on day one
  setClock(START, 9, 5);
  for (const pi of products) {
    const qty = Math.round((pi.kind === "fertilizer" ? 25 : pi.kind === "seed" ? 2 : 4) * pi.pop * SCALE);
    if (qty <= 0) continue;
    await ops.addOpeningStock(owner, pi.p.id, "OPEN-24", addDays(START, Math.round(pi.shelfDays * 0.6)), qty, pi.cost, pi.p.mrp);
    await refreshBatches(pi.p.id);
    const b = prodBatches.get(pi.p.id)![0];
    batchQty.set(b.id, qty);
  }

  /* ---------- sales memory for ordering ---------- */
  const soldLog = new Map<string, [string, number][]>();
  const soldSince = (pid: string, from: string) => (soldLog.get(pid) ?? []).reduce((s2, [d2, q]) => s2 + (d2 >= from ? q : 0), 0);
  const soldBetween = (pid: string, from: string, to: string) => (soldLog.get(pid) ?? []).reduce((s2, [d2, q]) => s2 + (d2 >= from && d2 < to ? q : 0), 0);

  /* ---------- the two years, day by day ---------- */
  const farmerSales = new Map<string, number>();
  let day = START;
  let nBills = 0, salesTotal = 0;
  const priceRise = new Set(["2025-04-01", "2026-04-01"]);
  while (day <= END) {
    const d = new RealDate(day + "T12:00:00+05:30");
    const m = d.getMonth() + 1;
    const dow = d.getDay();
    const isToday = day === END;

    // Price rise every April for pesticides and seeds
    if (priceRise.has(day)) {
      for (const pi of products) {
        if (pi.p.category === "fertilizer") continue;
        const k = 1 + 0.03 + rnd() * 0.05;
        pi.p.saleRate = Math.round(pi.p.saleRate * k);
        pi.p.mrp = Math.round(pi.p.mrp * k);
        pi.cost = r2(pi.cost * k);
        setClock(day, 9);
        await db.products.update(pi.p.id, { saleRate: pi.p.saleRate, mrp: pi.p.mrp, updatedAt: new Date().toISOString() });
      }
    }
    // New customers keep coming
    const newToday = rnd() < 0.55 * SCALE ? ri(1, 2) : 0;
    setClock(day, 9, 30);
    for (let i = 0; i < newToday; i++) await newFarmer();

    // Weekly restock (Mon): order what sold in the last 4 weeks, scaled to the coming season.
    if (dow === 1) {
      const want = new Map<string, number>();
      const nextW = monthWeight[m % 12], curW = monthWeight[m - 1];
      for (const pi of products) {
        const recent = soldSince(pi.p.id, addDays(day, -28));
        const lastYear = soldBetween(pi.p.id, addDays(day, -365), addDays(day, -337));
        const base = Math.max(recent * (nextW / curW), lastYear) || (pi.pop * (pi.kind === "fertilizer" ? 8 : 2) * curW);
        const target = Math.ceil(base * 1.1);
        const have = stockOf(pi.p.id, addDays(day, 30));
        if (have < target * 0.6) want.set(pi.p.id, Math.max(1, Math.ceil(target - have)));
      }
      if (want.size) await restock(day, want);
    }

    // Bills of the day
    const nToday = Math.max(0, Math.round((14 + rnd() * 10) * monthWeight[m - 1] * (dow === 0 ? 0.6 : 1) * SCALE * (isToday ? 0.5 : 1)));
    for (let b = 0; b < nToday; b++) {
      const walkIn = rnd() < 0.28;
      const f = walkIn ? null : (() => {
        const act = farmers.filter((x) => x.active);
        return act[Math.floor(Math.pow(rnd(), 1.6) * act.length)];
      })();
      const nItems = walkIn ? ri(1, 2) : wpick([[1, 42], [2, 30], [3, 17], [4, 8], [6, 3]] as [number, number][]);
      const items: LineItem[] = [];
      const used = new Set<string>();
      for (let k = 0; k < nItems; k++) {
        const pi = pickProduct(m);
        if (used.has(pi.p.id)) continue;
        let qty = qtyFor(pi, f);
        const batches = (prodBatches.get(pi.p.id) ?? [])
          .filter((x) => (batchQty.get(x.id) ?? 0) > 0 && (!x.expiry || x.expiry >= day))
          .sort((a, c) => (a.expiry || "9").localeCompare(c.expiry || "9"));
        if (!batches.length) continue; // out of stock: the farmer goes elsewhere
        const bt = batches[0];
        qty = Math.min(qty, batchQty.get(bt.id) ?? 0);
        if (qty <= 0) continue;
        used.add(pi.p.id);
        const disc = pi.p.category === "pesticide" && rnd() < 0.15 ? ri(2, 8) : 0;
        items.push(calcSaleLine({
          productId: pi.p.id, batchId: bt.id, name: pi.p.name, hsn: pi.p.hsn, batchNo: bt.batchNo, expiry: bt.expiry, unit: pi.p.unit,
          qty, rate: pi.p.saleRate, discountPct: disc, gstRate: pi.p.gstRate, taxable: 0, tax: 0, amount: 0,
        }));
      }
      if (!items.length) continue;
      const total = Math.round(items.reduce((s, x) => s + x.amount, 0));
      let cash = 0, upi = 0;
      const upiShare = day < "2025-06-01" ? 0.3 : 0.45;
      if (walkIn) {
        if (rnd() < upiShare) upi = total; else cash = total;
      } else {
        const mode = wpick([["cash", 25], ["upi", 20], ["credit", 43], ["part", 12]] as [string, number][]);
        if (mode === "cash") cash = total;
        else if (mode === "upi") upi = total;
        else if (mode === "part") {
          const paid = Math.min(total - 1, Math.max(100, Math.round((total * ri(2, 6)) / 10 / 100) * 100));
          if (rnd() < upiShare) upi = paid; else cash = paid;
        }
      }
      const kharifDue = m >= 5 && m <= 9;
      const dueDate = kharifDue ? `${day.slice(0, 4)}-11-30` : m >= 10 ? `${Number(day.slice(0, 4)) + 1}-04-15` : `${day.slice(0, 4)}-04-15`;
      const season = kharifDue ? `Kharif ${day.slice(0, 4)} harvest` : `Rabi ${m >= 10 ? Number(day.slice(0, 4)) + 1 : day.slice(0, 4)} harvest`;
      setClock(day, ri(8, 19), ri(0, 59));
      const s = await ops.saveSale(rnd() < 0.55 ? staff : owner, {
        date: day, party: f?.p ?? null, partyState: state, shopState: state, items, paidCash: cash, paidUpi: upi,
        dueDate: dueDate > day ? dueDate : addDays(day, 60), season,
      });
      for (const li of s.items) {
        batchQty.set(li.batchId, r2((batchQty.get(li.batchId) ?? 0) - li.qty));
        soldLog.set(li.productId, [...(soldLog.get(li.productId) ?? []), [day, li.qty]]);
      }
      nBills++;
      salesTotal += s.total;
      if (f) farmerSales.set(f.p.id, (farmerSales.get(f.p.id) ?? 0) + s.credit);
      // A few returns (wrong product, extra bottle)
      if (rnd() < 0.006 && s.items.length) {
        const li = s.items[0];
        const rq = Math.max(1, Math.floor(li.qty / 2));
        setClock(addDays(day, 0), 19, 30);
        await ops.saveReturn(owner, "sale", s.id, s.billNo, s.partyId, [calcSaleLine({ ...li, qty: rq })], s.credit > 0 ? "credit" : "cash");
        batchQty.set(li.batchId, r2((batchQty.get(li.batchId) ?? 0) + rq));
      }
    }

    // Farmers paying udhaar: mostly after harvest (Oct–Dec, Mar–May)
    const collect = [10, 11, 12, 3, 4, 5].includes(m) ? 1 : 0.25;
    const owing = [...farmerSales.entries()].filter(([, v]) => v > 50);
    const nPay = Math.round(owing.length * 0.012 * collect * (1 + rnd()));
    for (let k = 0; k < nPay && owing.length; k++) {
      const [pid] = owing.splice(Math.floor(rnd() * owing.length), 1)[0];
      const f = farmers.find((x) => x.p.id === pid)!;
      const bal = (await ops.ledger(f.p)).balance;
      if (bal <= 0) {
        farmerSales.set(pid, 0);
        continue;
      }
      const frac = f.kind === "good" ? (rnd() < 0.7 ? 1 : 0.5) : f.kind === "slow" ? 0.3 + rnd() * 0.4 : rnd() < 0.3 ? 0.2 : 0;
      const amt = frac >= 1 ? bal : Math.round((bal * frac) / 100) * 100;
      if (amt < 100) continue;
      setClock(day, ri(9, 19), ri(0, 59));
      const mode = wpick([["cash", 45], ["upi", 40], ["bank", 10], ["cheque", 5]] as [PayMode, number][]);
      await ops.savePayment(rnd() < 0.5 ? staff : owner, f.p, {
        date: day, amount: amt, mode, reference: mode === "upi" ? `UPI ${ri(100000000, 999999999)}` : mode === "cheque" ? `CHQ ${ri(100000, 999999)}` : "",
        chequeDate: mode === "cheque" ? day : "", note: frac >= 1 ? "Full" : "Part payment",
      });
      farmerSales.set(pid, frac >= 1 ? 0 : (farmerSales.get(pid) ?? 0));
    }
    // Some farmers stop coming
    if (rnd() < 0.05) {
      const f = pick(farmers);
      if (f.kind === "bad") f.active = false;
    }

    // Paying suppliers: on or a little after the due date
    for (const pur of [...openPurchases]) {
      const late = ri(0, 25);
      if (addDays(pur.dueDate, late) <= day && rnd() < 0.5) {
        const sup = supById.get(pur.supplierId)!;
        setClock(day, 16, ri(0, 59));
        const bal = (await ops.ledger(sup)).balance;
        if (bal > 0) {
          const amt = Math.min(bal, pur.total);
          await ops.savePayment(owner, sup, {
            date: day, amount: r2(amt), mode: rnd() < 0.85 ? "bank" : "cheque", reference: `NEFT ${ri(10000000, 99999999)}`, chequeDate: "", note: `Bill ${pur.billNo}`,
          });
        }
        openPurchases.splice(openPurchases.indexOf(pur), 1);
      }
    }

    // Unsold seed goes back to the supplier after the sowing season; expired stock is written off.
    if (day.endsWith("-08-20") || day.endsWith("-12-20")) {
      for (const pi of products) {
        if (pi.p.category !== "seed") continue;
        for (const b of prodBatches.get(pi.p.id) ?? []) {
          const q = batchQty.get(b.id) ?? 0;
          if (q <= 0) continue;
          const pur = (await db.stockMoves.where("batchId").equals(b.id).toArray()).find((x) => x.reason === "purchase");
          setClock(day, 17, 0);
          if (pur) {
            const doc = (await db.purchases.get(pur.refId))!;
            const li = doc.items.find((x) => x.batchId === b.id)!;
            const back = Math.min(q, li.qty);
            await ops.saveReturn(owner, "purchase", doc.id, doc.billNo, doc.supplierId, [calcPurchaseLine({ ...li, qty: back, freeQty: 0 })], "credit");
            batchQty.set(b.id, r2(q - back));
          }
        }
      }
    }
    if (day.endsWith("-03-31")) {
      for (const pi of products) for (const b of prodBatches.get(pi.p.id) ?? []) {
        const q = batchQty.get(b.id) ?? 0;
        if (q > 0 && b.expiry && b.expiry < day && rnd() < 0.7) {
          setClock(day, 18, 30);
          await ops.adjustStock(owner, b, -q, "damage", "Expired, sent for disposal");
          batchQty.set(b.id, 0);
        }
      }
    }

    // Expenses
    setClock(day, 18, 0);
    if (day.endsWith("-01")) {
      await expense(day, "Rent", 15000, "bank", "Shop rent", "m-rent");
      await expense(day, "Salary", 14000, "bank", "Rahul", "m-rahul");
      await expense(day, "Salary", 11000, "cash", "Sagar (helper)", "m-sagar");
    }
    if (day.endsWith("-05")) await expense(day, "Electricity", ri(1800, 3200), "upi", "MSEB", "m-light");
    if (rnd() < 0.85) await expense(day, "Tea / misc", ri(40, 160), "cash");
    if (rnd() < 0.08) await expense(day, "Transport", ri(5, 30) * 100, "cash", "Tempo");
    if (day.endsWith("-15") && !isToday) await expense(day, "Phone / internet", 599, "upi", "", "m-phone");

    // Close the day (not today)
    if (!isToday) {
      setClock(day, 20, ri(0, 30));
      // Evening: most of the cash goes to the bank; now and then the owner takes some home.
      const pre = await ops.cashBook(day);
      const keep = ri(4, 9) * 1000;
      if (pre.closing > keep + 3000) {
        const home = rnd() < 0.06 ? Math.min(ri(5, 20) * 1000, Math.floor((pre.closing - keep) / 1000) * 1000) : 0;
        const bank = Math.floor((pre.closing - keep - home) / 1000) * 1000;
        if (home > 0) await ops.saveCashMove(owner, day, "home", home, "Household");
        if (bank > 0) await ops.saveCashMove(owner, day, "bank", bank, "Deposit");
      }
      const cb = await ops.cashBook(day);
      const diff = rnd() < 0.08 ? ri(-5, 3) * 10 : 0;
      await db.dayClosings.add(stamp(shopId, "Avi", { date: day, expectedCash: cb.closing, countedCash: r2(cb.closing + diff), note: diff ? "Small difference" : "" }));
    }
    day = addDays(day, 1);
    if (day.endsWith("-01")) onProgress?.(`${day} · ${nBills} bills · ₹${Math.round(salesTotal).toLocaleString("en-IN")}`);
  }

  /* ---------- licences ---------- */
  setClock(END, 9);
  for (const [kind, number, days] of [["insecticide", "LCIS/PUN/2023/2201", 25], ["fertilizer", "FCO/PUN/2022/0981", 210], ["seed", "SL/PUN/2021/1442", 400], ["gst", "27AAAPT1234K1Z9", 3650]] as const) {
    await db.licences.add(stamp(shopId, "Avi", { kind, number, validTill: addDays(END, days) }));
  }

    // Keep only the last two months of the change log (as a long-running shop would show).
    const oldAudit = (await db.audit.toArray()).filter((a) => String(a.at) < addDays(END, -60)).map((a) => a.id);
    await db.audit.bulkDelete(oldAudit);
    return { bills: nBills, sales: Math.round(salesTotal), farmers: farmers.length };
  }
}
