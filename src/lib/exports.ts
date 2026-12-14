// Files for other systems: Tally import XML, GST e-invoice JSON (IRP schema
// 1.1) and e-way bill bulk JSON. The app does not send anything to the
// government portals; the owner or CA uploads these files.
import { r2 } from "./calc";
import type { LineItem, Party, Payment, Purchase, Return, Sale, Shop } from "./types";

export const STATE_CODES: Record<string, string> = {
  "Jammu and Kashmir": "01", "Himachal Pradesh": "02", Punjab: "03", Chandigarh: "04", Uttarakhand: "05",
  Haryana: "06", Delhi: "07", Rajasthan: "08", "Uttar Pradesh": "09", Bihar: "10", Sikkim: "11",
  "Arunachal Pradesh": "12", Nagaland: "13", Manipur: "14", Mizoram: "15", Tripura: "16", Meghalaya: "17",
  Assam: "18", "West Bengal": "19", Jharkhand: "20", Odisha: "21", Chhattisgarh: "22", "Madhya Pradesh": "23",
  Gujarat: "24", "Dadra and Nagar Haveli and Daman and Diu": "26", Maharashtra: "27", Karnataka: "29", Goa: "30",
  Lakshadweep: "31", Kerala: "32", "Tamil Nadu": "33", Puducherry: "34", "Andaman and Nicobar Islands": "35",
  Telangana: "36", "Andhra Pradesh": "37", Ladakh: "38",
};

/** GST unit quantity codes (UQC) for common shop units. */
const UQC: Record<string, string> = {
  bag: "BAG", kg: "KGS", ltr: "LTR", l: "LTR", ml: "MLT", g: "GMS", gm: "GMS", pkt: "PAC", btl: "BTL", nos: "NOS", pcs: "PCS", box: "BOX", can: "CAN",
};
export const uqc = (u: string) => UQC[u.trim().toLowerCase()] ?? "OTH";

const ddmmyyyy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const tallyDate = (d: string) => d.replace(/-/g, "");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ---------------- Tally ---------------- */

export interface TallyLedgers {
  sales: string;
  purchase: string;
  cash: string;
  bank: string;
  cgst: string;
  sgst: string;
  igst: string;
  roundOff: string;
  walkIn: string;
}

export const DEFAULT_LEDGERS: TallyLedgers = {
  sales: "Sales", purchase: "Purchase", cash: "Cash", bank: "Bank", cgst: "Output CGST", sgst: "Output SGST",
  igst: "Output IGST", roundOff: "Round Off", walkIn: "Cash Sales",
};

function entry(ledger: string, amount: number, debit: boolean) {
  // Tally: debit amounts are negative with ISDEEMEDPOSITIVE Yes.
  const a = r2(Math.abs(amount));
  return `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${esc(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit ? "Yes" : "No"}</ISDEEMEDPOSITIVE><AMOUNT>${debit ? -a : a}</AMOUNT></ALLLEDGERENTRIES.LIST>`;
}

function taxSplit(items: LineItem[], inter: boolean) {
  const tax = r2(items.reduce((s, i) => s + i.tax, 0));
  const taxable = r2(items.reduce((s, i) => s + i.taxable, 0));
  return inter ? { taxable, igst: tax, cgst: 0, sgst: 0 } : { taxable, igst: 0, cgst: r2(tax / 2), sgst: r2(tax - r2(tax / 2)) };
}

function voucher(type: string, date: string, no: string, party: string, narration: string, entries: string[]) {
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="${type}" ACTION="Create"><DATE>${tallyDate(date)}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(no)}</VOUCHERNUMBER><PARTYLEDGERNAME>${esc(party)}</PARTYLEDGERNAME><NARRATION>${esc(narration)}</NARRATION>${entries.join("")}</VOUCHER></TALLYMESSAGE>`;
}

function ledgerMaster(name: string, parent: string, gstin = "", state = "") {
  return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${esc(name)}" ACTION="Create"><NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST><PARENT>${esc(parent)}</PARENT>${gstin ? `<PARTYGSTIN>${esc(gstin)}</PARTYGSTIN>` : ""}${state ? `<LEDSTATENAME>${esc(state)}</LEDSTATENAME>` : ""}<ISBILLWISEON>Yes</ISBILLWISEON></LEDGER></TALLYMESSAGE>`;
}

/** Accounting vouchers (Sales, Purchase, Receipt, Payment, Credit/Debit Note) + party ledgers. */
export function tallyXml(
  company: string,
  d: { sales: Sale[]; purchases: Purchase[]; payments: Payment[]; returns: Return[]; parties: Map<string, Party> },
  L: TallyLedgers = DEFAULT_LEDGERS,
): string {
  const msgs: string[] = [];
  const used = new Set<string>();
  const partyName = (id: string, fallback: string) => d.parties.get(id)?.name || fallback;
  for (const p of d.parties.values()) {
    if (p.deleted) continue;
    msgs.push(ledgerMaster(p.name, p.type === "farmer" ? "Sundry Debtors" : "Sundry Creditors", p.gstin, p.state));
    used.add(p.name);
  }
  for (const s of d.sales) {
    if (s.status !== "active") continue;
    const party = s.partyId ? partyName(s.partyId, s.partyName) : L.walkIn;
    const x = taxSplit(s.items, !!s.interState);
    const e = [entry(party, s.total, true), entry(L.sales, x.taxable, false)];
    if (x.cgst) e.push(entry(L.cgst, x.cgst, false), entry(L.sgst, x.sgst, false));
    if (x.igst) e.push(entry(L.igst, x.igst, false));
    if (s.roundOff) e.push(entry(L.roundOff, s.roundOff, s.roundOff < 0));
    msgs.push(voucher("Sales", s.date, s.billNo, party, `Bill ${s.billNo}`, e));
    // Money paid at the counter: a receipt against the same party.
    const paid = r2(s.paidCash + s.paidUpi);
    if (paid > 0 && s.partyId) {
      const r = [entry(party, paid, false)];
      if (s.paidCash) r.push(entry(L.cash, s.paidCash, true));
      if (s.paidUpi) r.push(entry(L.bank, s.paidUpi, true));
      msgs.push(voucher("Receipt", s.date, `${s.billNo}-R`, party, `Paid at bill ${s.billNo}`, r));
    }
  }
  for (const p of d.purchases) {
    if (p.status !== "active") continue;
    const party = partyName(p.supplierId, p.supplierName);
    const x = taxSplit(p.items, !!p.interState);
    const e = [entry(party, p.total, false), entry(L.purchase, x.taxable, true)];
    if (x.cgst) e.push(entry(L.cgst.replace("Output", "Input"), x.cgst, true), entry(L.sgst.replace("Output", "Input"), x.sgst, true));
    if (x.igst) e.push(entry(L.igst.replace("Output", "Input"), x.igst, true));
    if (p.roundOff) e.push(entry(L.roundOff, p.roundOff, p.roundOff > 0));
    msgs.push(voucher("Purchase", p.date, p.billNo, party, `Supplier bill ${p.billNo}`, e));
  }
  for (const p of d.payments) {
    if (p.deleted) continue;
    const party = partyName(p.partyId, "");
    if (!party) continue;
    const money = p.mode === "cash" ? L.cash : L.bank;
    const inward = p.direction === "in";
    msgs.push(
      voucher(inward ? "Receipt" : "Payment", p.date, p.id.slice(0, 8), party, [p.mode, p.reference, p.note].filter(Boolean).join(" "), [
        entry(party, p.amount, !inward),
        entry(money, p.amount, inward),
      ]),
    );
  }
  for (const r of d.returns) {
    if (r.deleted) continue;
    const party = partyName(r.partyId, "");
    if (!party) continue;
    const x = taxSplit(r.items, false);
    const sale = r.kind === "sale";
    const e = [entry(party, r.total, !sale), entry(sale ? L.sales : L.purchase, x.taxable, sale)];
    if (x.cgst) {
      const cg = sale ? L.cgst : L.cgst.replace("Output", "Input");
      const sg = sale ? L.sgst : L.sgst.replace("Output", "Input");
      e.push(entry(cg, x.cgst, sale), entry(sg, x.sgst, sale));
    }
    const diff = r2(r.total - x.taxable - x.cgst - x.sgst - x.igst);
    if (diff) e.push(entry(L.roundOff, diff, sale ? diff > 0 : diff < 0));
    msgs.push(voucher(sale ? "Credit Note" : "Debit Note", r.date, r.creditNoteNo || r.refNo, party, `Return against ${r.refNo}`, e));
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>
${msgs.join("\n")}
</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

/* ---------------- e-invoice (IRP JSON schema 1.1) ---------------- */

export function einvoiceProblems(shop: Shop, s: Sale, buyer: Party | undefined): string[] {
  const p: string[] = [];
  if (!/^[0-9]{2}[A-Z0-9]{13}$/.test(shop.gstin || "")) p.push("shopGstin");
  if (!/^[1-9][0-9]{5}$/.test(shop.pin || "")) p.push("shopPin");
  if (!shop.address) p.push("shopAddress");
  if (!buyer?.gstin || !/^[0-9]{2}[A-Z0-9]{13}$/.test(buyer.gstin)) p.push("buyerGstin");
  if (!/^[1-9][0-9]{5}$/.test(buyer?.pin || "")) p.push("buyerPin");
  if (s.items.some((i) => !/^[0-9]{4,8}$/.test(i.hsn))) p.push("hsn");
  return p;
}

export function einvoiceJson(shop: Shop, list: { sale: Sale; buyer: Party }[]) {
  return list.map(({ sale: s, buyer }) => {
    const inter = !!s.interState;
    const sellerSt = STATE_CODES[shop.state] ?? shop.gstin.slice(0, 2);
    const buyerSt = buyer.gstin.slice(0, 2) || STATE_CODES[buyer.state];
    const items = s.items.map((i, n) => {
      const gross = r2(i.qty * (i.rate / (1 + i.gstRate / 100)));
      const disc = r2(gross - i.taxable);
      return {
        SlNo: String(n + 1),
        PrdDesc: i.name,
        IsServc: "N",
        HsnCd: i.hsn,
        BchDtls: i.batchNo ? { Nm: i.batchNo, ExpDt: i.expiry ? ddmmyyyy(i.expiry) : undefined } : undefined,
        Qty: i.qty,
        Unit: uqc(i.unit),
        UnitPrice: r2(i.rate / (1 + i.gstRate / 100)),
        TotAmt: gross,
        Discount: disc > 0 ? disc : 0,
        AssAmt: i.taxable,
        GstRt: i.gstRate,
        IgstAmt: inter ? i.tax : 0,
        CgstAmt: inter ? 0 : r2(i.tax / 2),
        SgstAmt: inter ? 0 : r2(i.tax - r2(i.tax / 2)),
        TotItemVal: i.amount,
      };
    });
    const sum = (k: "AssAmt" | "IgstAmt" | "CgstAmt" | "SgstAmt") => r2(items.reduce((a, x) => a + x[k], 0));
    return {
      Version: "1.1",
      TranDtls: { TaxSch: "GST", SupTyp: "B2B", RegRev: "N", IgstOnIntra: "N" },
      DocDtls: { Typ: "INV", No: s.billNo, Dt: ddmmyyyy(s.date) },
      SellerDtls: { Gstin: shop.gstin, LglNm: shop.name, Addr1: shop.address.slice(0, 100), Loc: shop.address.split(",").pop()?.trim().slice(0, 50) || shop.state, Pin: Number(shop.pin), Stcd: sellerSt, Ph: shop.phone.replace(/\D/g, "").slice(-10) || undefined },
      BuyerDtls: { Gstin: buyer.gstin, LglNm: buyer.name, Pos: buyerSt, Addr1: (buyer.address || buyer.village || buyer.state).slice(0, 100), Loc: (buyer.village || buyer.state).slice(0, 50), Pin: Number(buyer.pin), Stcd: buyerSt, Ph: buyer.phone.replace(/\D/g, "").slice(-10) || undefined },
      ItemList: items,
      ValDtls: { AssVal: sum("AssAmt"), CgstVal: sum("CgstAmt"), SgstVal: sum("SgstAmt"), IgstVal: sum("IgstAmt"), RndOffAmt: s.roundOff, TotInvVal: s.total },
    };
  });
}

/* ---------------- e-way bill (bulk upload JSON) ---------------- */

export interface Transport {
  distanceKm: number;
  vehicleNo: string;
  mode: "1" | "2" | "3" | "4"; // road, rail, air, ship
  transporterId: string;
}

export function ewayBillJson(shop: Shop, list: { sale: Sale; buyer: Party | undefined }[], tr: Transport) {
  const fromSt = Number(STATE_CODES[shop.state] ?? shop.gstin.slice(0, 2));
  return {
    version: "1.0.0621",
    billLists: list.map(({ sale: s, buyer }) => {
      const inter = !!s.interState;
      const toSt = Number((buyer?.gstin || "").slice(0, 2) || STATE_CODES[buyer?.state || s.partyState] || fromSt);
      const allTax = r2(s.items.reduce((a, i) => a + i.tax, 0));
      const tax = (k: "cgst" | "sgst" | "igst") =>
        k === "igst" ? (inter ? allTax : 0) : inter ? 0 : k === "cgst" ? r2(allTax / 2) : r2(allTax - r2(allTax / 2));
      return {
        userGstin: shop.gstin,
        supplyType: "O",
        subSupplyType: 1,
        subSupplyDesc: "",
        docType: "INV",
        docNo: s.billNo,
        docDate: ddmmyyyy(s.date),
        fromGstin: shop.gstin,
        fromTrdName: shop.name,
        fromAddr1: shop.address.slice(0, 120),
        fromAddr2: "",
        fromPlace: shop.address.split(",").pop()?.trim().slice(0, 50) || shop.state,
        fromPincode: Number(shop.pin || 0),
        actFromStateCode: fromSt,
        fromStateCode: fromSt,
        toGstin: buyer?.gstin || "URP",
        toTrdName: s.partyName,
        toAddr1: (buyer?.address || buyer?.village || "").slice(0, 120),
        toAddr2: "",
        toPlace: (buyer?.village || s.partyState).slice(0, 50),
        toPincode: Number(buyer?.pin || 0),
        actToStateCode: toSt,
        toStateCode: toSt,
        transactionType: 1,
        otherValue: s.roundOff,
        totalValue: s.taxable,
        cgstValue: tax("cgst"),
        sgstValue: tax("sgst"),
        igstValue: tax("igst"),
        cessValue: 0,
        cessNonAdvolValue: 0,
        totInvValue: s.total,
        transporterId: tr.transporterId,
        transporterName: "",
        transDocNo: "",
        transMode: tr.mode,
        transDistance: String(Math.round(tr.distanceKm)),
        transDocDate: "",
        vehicleNo: tr.vehicleNo.replace(/\s/g, "").toUpperCase(),
        vehicleType: "R",
        itemList: s.items.map((i, n) => ({
          itemNo: n + 1,
          productName: i.name,
          productDesc: i.name,
          hsnCode: Number(i.hsn) || 0,
          quantity: i.qty,
          qtyUnit: uqc(i.unit),
          taxableAmount: i.taxable,
          sgstRate: inter ? 0 : i.gstRate / 2,
          cgstRate: inter ? 0 : i.gstRate / 2,
          igstRate: inter ? i.gstRate : 0,
          cessRate: 0,
          cessNonadvol: 0,
        })),
      };
    }),
  };
}

export function downloadText(text: string, name: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
