import type { Category } from "./types";

/**
 * A starter list of common, unbranded agri inputs so a new shop does not type everything.
 * Prices are left at 0 for the shop to fill. HSN codes and GST rates are common ones,
 * but rates change (the 2025 GST revision changed several); the shop must confirm each
 * with its CA before billing.
 */
export interface CatalogItem {
  name: string;
  category: Category;
  technical: string;
  hsn: string;
  gstRate: number;
  unit: string;
  packSize: string;
}

const F = (name: string, hsn: string, pack: string, technical = ""): CatalogItem => ({ name, category: "fertilizer", technical, hsn, gstRate: 5, unit: "bag", packSize: pack });
const P = (name: string, hsn: string, pack: string, unit = "btl"): CatalogItem => ({ name, category: "pesticide", technical: name, hsn, gstRate: 18, unit, packSize: pack });
const S = (name: string, hsn: string, pack: string, unit = "pkt"): CatalogItem => ({ name, category: "seed", technical: "", hsn, gstRate: 0, unit, packSize: pack });

const INSECT = "38089199";
const FUNGI = "38089290";
const HERB = "38089390";

export const CATALOG: CatalogItem[] = [
  F("Urea", "31021000", "45 kg"),
  F("DAP 18:46:0", "31053000", "50 kg"),
  F("MOP (Potash)", "31042000", "50 kg"),
  F("SSP (Single Super Phosphate)", "31031900", "50 kg"),
  F("NPK 10:26:26", "31052000", "50 kg"),
  F("NPK 12:32:16", "31052000", "50 kg"),
  F("NPK 19:19:19 (water soluble)", "31052000", "1 kg"),
  F("Ammonium Phosphate Sulphate 20:20:0:13", "31055900", "50 kg"),
  F("Ammonium Sulphate", "31022100", "50 kg"),
  F("Calcium Nitrate", "31026000", "25 kg"),
  P("Chlorpyrifos 20% EC", INSECT, "1 ltr"),
  P("Imidacloprid 17.8% SL", INSECT, "100 ml"),
  P("Thiamethoxam 25% WG", INSECT, "100 g", "pkt"),
  P("Emamectin Benzoate 5% SG", INSECT, "100 g", "pkt"),
  P("Lambda-cyhalothrin 5% EC", INSECT, "250 ml"),
  P("Acephate 75% SP", INSECT, "500 g", "pkt"),
  P("Profenofos 50% EC", INSECT, "500 ml"),
  P("Fipronil 5% SC", INSECT, "250 ml"),
  P("Chlorantraniliprole 18.5% SC", INSECT, "60 ml"),
  P("Mancozeb 75% WP", FUNGI, "500 g", "pkt"),
  P("Carbendazim 50% WP", FUNGI, "250 g", "pkt"),
  P("Copper Oxychloride 50% WP", FUNGI, "500 g", "pkt"),
  P("Hexaconazole 5% SC", FUNGI, "500 ml"),
  P("Sulphur 80% WDG", FUNGI, "1 kg", "pkt"),
  P("Tebuconazole 25.9% EC", FUNGI, "250 ml"),
  P("Glyphosate 41% SL", HERB, "1 ltr"),
  P("Atrazine 50% WP", HERB, "500 g", "pkt"),
  P("2,4-D Amine Salt 58% SL", HERB, "500 ml"),
  P("Pendimethalin 30% EC", HERB, "1 ltr"),
  S("Soybean seed", "1201", "30 kg", "bag"),
  S("Wheat seed", "1001", "40 kg", "bag"),
  S("Maize hybrid seed", "1005", "4 kg"),
  S("Cotton seed (BG II)", "1207", "475 g"),
  S("Onion seed", "1209", "500 g"),
  S("Tomato hybrid seed", "1209", "10 g"),
];
