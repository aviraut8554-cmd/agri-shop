import type { Category } from "./types";

/**
 * Ready product list so a new shop picks its products instead of typing them.
 * Prices are left at 0 for the shop to fill. HSN codes and GST rates are the common
 * ones, but rates change (the 2025 GST revision changed several): the shop confirms
 * each with its CA. Pack sizes are the usual ones; a shop simply skips any it does not stock.
 */
export type Kind = "fertilizer" | "watersoluble" | "micronutrient" | "organic" | "insecticide" | "fungicide" | "herbicide" | "growth" | "seed" | "vegseed";

export interface CatalogItem {
  key: string; // stable id: name + pack
  name: string; // what goes on the bill, e.g. "Coragen 60 ml"
  brand: string;
  company: string;
  technical: string;
  category: Category;
  kind: Kind;
  hsn: string;
  gstRate: number;
  unit: string;
  packSize: string;
}

interface Group {
  brand: string;
  company: string;
  technical: string;
  kind: Kind;
  packs: string[];
}

const KIND: Record<Kind, { category: Category; hsn: string; gst: number }> = {
  fertilizer: { category: "fertilizer", hsn: "3105", gst: 5 },
  watersoluble: { category: "fertilizer", hsn: "3105", gst: 5 },
  micronutrient: { category: "fertilizer", hsn: "3105", gst: 5 },
  organic: { category: "bio", hsn: "3101", gst: 5 },
  insecticide: { category: "pesticide", hsn: "38089199", gst: 18 },
  fungicide: { category: "pesticide", hsn: "38089290", gst: 18 },
  herbicide: { category: "pesticide", hsn: "38089390", gst: 18 },
  growth: { category: "pesticide", hsn: "38089340", gst: 18 },
  seed: { category: "seed", hsn: "1209", gst: 0 },
  vegseed: { category: "seed", hsn: "1209", gst: 0 },
};

/** Exact HSN where it differs from the kind's default. */
const HSN: Record<string, string> = {
  Urea: "31021000",
  "Ammonium Sulphate": "31022100",
  "Calcium Nitrate": "31026000",
  MOP: "31042000",
  SSP: "31031900",
  DAP: "31053000",
  "Soybean seed": "1201",
  "Wheat seed": "1001",
  "Maize hybrid seed": "1005",
  "Paddy seed": "1006",
  "Jowar seed": "1007",
  "Bajra hybrid seed": "1008",
  "Groundnut seed": "1202",
  "Sunflower seed": "1206",
  "Cotton seed BG II": "1207",
  "Gram (chana) seed": "0713",
  "Tur (arhar) seed": "0713",
  "Moong seed": "0713",
  "Urad seed": "0713",
};

const G = (brand: string, company: string, technical: string, kind: Kind, packs: string[]): Group => ({ brand, company, technical, kind, packs });

const GROUPS: Group[] = [
  // ---------- Fertilizers ----------
  G("Urea", "", "Urea 46% N (neem coated)", "fertilizer", ["45 kg"]),
  G("DAP", "", "Di-ammonium phosphate 18:46:0", "fertilizer", ["50 kg"]),
  G("MOP", "", "Muriate of potash 0:0:60", "fertilizer", ["50 kg"]),
  G("SSP", "", "Single super phosphate 16% P2O5", "fertilizer", ["50 kg"]),
  G("NPK 10:26:26", "", "NPK 10:26:26", "fertilizer", ["50 kg"]),
  G("NPK 12:32:16", "", "NPK 12:32:16", "fertilizer", ["50 kg"]),
  G("NPK 20:20:0:13", "", "Ammonium phosphate sulphate 20:20:0:13", "fertilizer", ["50 kg"]),
  G("NPK 15:15:15", "", "NPK 15:15:15", "fertilizer", ["50 kg"]),
  G("NPK 24:24:0", "", "NPK 24:24:0", "fertilizer", ["50 kg"]),
  G("NPK 28:28:0", "", "NPK 28:28:0", "fertilizer", ["50 kg"]),
  G("NPK 14:35:14", "", "NPK 14:35:14", "fertilizer", ["50 kg"]),
  G("Ammonium Sulphate", "", "Ammonium sulphate 20.6% N", "fertilizer", ["50 kg"]),
  G("IFFCO Nano Urea", "IFFCO", "Nano urea (liquid)", "fertilizer", ["500 ml"]),
  G("IFFCO Nano DAP", "IFFCO", "Nano DAP (liquid)", "fertilizer", ["500 ml"]),
  // Water-soluble
  G("NPK 19:19:19", "", "Water-soluble NPK 19:19:19", "watersoluble", ["1 kg", "25 kg"]),
  G("NPK 0:52:34", "", "Mono potassium phosphate 0:52:34", "watersoluble", ["1 kg", "25 kg"]),
  G("NPK 12:61:0", "", "Mono ammonium phosphate 12:61:0", "watersoluble", ["1 kg", "25 kg"]),
  G("NPK 13:0:45", "", "Potassium nitrate 13:0:45", "watersoluble", ["1 kg", "25 kg"]),
  G("NPK 0:0:50", "", "Sulphate of potash 0:0:50", "watersoluble", ["1 kg", "25 kg"]),
  G("Calcium Nitrate", "", "Calcium nitrate", "watersoluble", ["1 kg", "25 kg"]),
  // Micronutrients and secondary
  G("Zinc Sulphate 21%", "", "Zinc sulphate heptahydrate 21% Zn", "micronutrient", ["1 kg", "5 kg"]),
  G("Zinc Sulphate 33%", "", "Zinc sulphate monohydrate 33% Zn", "micronutrient", ["1 kg", "5 kg"]),
  G("Magnesium Sulphate", "", "Magnesium sulphate 9.6% Mg", "micronutrient", ["1 kg", "25 kg"]),
  G("Boron 20%", "", "Disodium octaborate tetrahydrate 20% B", "micronutrient", ["500 g", "1 kg"]),
  G("Ferrous Sulphate", "", "Ferrous sulphate 19% Fe", "micronutrient", ["1 kg", "5 kg"]),
  G("Bentonite Sulphur 90%", "", "Elemental sulphur 90% (bentonite)", "micronutrient", ["3 kg", "10 kg"]),
  G("Micronutrient Mixture (Grade II)", "", "Mixed micronutrients (Fe, Mn, Zn, Cu, B)", "micronutrient", ["500 g", "1 kg"]),
  // Organic
  G("Neem Cake", "", "Neem seed cake", "organic", ["50 kg"]),
  G("Vermicompost", "", "Vermicompost", "organic", ["40 kg"]),

  // ---------- Insecticides ----------
  G("Coragen", "FMC", "Chlorantraniliprole 18.5% SC", "insecticide", ["10 ml", "30 ml", "60 ml", "150 ml"]),
  G("Ampligo", "Syngenta", "Chlorantraniliprole 9.3% + Lambda-cyhalothrin 4.6% ZC", "insecticide", ["80 ml", "200 ml"]),
  G("Alika", "Syngenta", "Thiamethoxam 12.6% + Lambda-cyhalothrin 9.5% ZC", "insecticide", ["80 ml", "200 ml"]),
  G("Actara", "Syngenta", "Thiamethoxam 25% WG", "insecticide", ["50 g", "100 g", "250 g"]),
  G("Proclaim", "Syngenta", "Emamectin benzoate 5% SG", "insecticide", ["50 g", "100 g", "250 g"]),
  G("Pegasus", "Syngenta", "Diafenthiuron 50% WP", "insecticide", ["100 g", "250 g", "500 g"]),
  G("Karate", "Syngenta", "Lambda-cyhalothrin 5% EC", "insecticide", ["100 ml", "250 ml", "500 ml"]),
  G("Curacron", "Syngenta", "Profenofos 50% EC", "insecticide", ["250 ml", "500 ml", "1 L"]),
  G("Ekalux", "Syngenta", "Quinalphos 25% EC", "insecticide", ["250 ml", "500 ml", "1 L"]),
  G("Confidor", "Bayer", "Imidacloprid 17.8% SL", "insecticide", ["50 ml", "100 ml", "250 ml"]),
  G("Admire", "Bayer", "Imidacloprid 70% WG", "insecticide", ["15 g", "30 g"]),
  G("Fame", "Bayer", "Flubendiamide 39.35% SC", "insecticide", ["10 ml", "50 ml", "100 ml"]),
  G("Oberon", "Bayer", "Spiromesifen 22.9% SC", "insecticide", ["100 ml", "250 ml"]),
  G("Solomon", "Bayer", "Beta-cyfluthrin 8.49% + Imidacloprid 19.81% OD", "insecticide", ["100 ml", "250 ml"]),
  G("Takumi", "Tata Rallis", "Flubendiamide 20% WG", "insecticide", ["50 g", "100 g"]),
  G("Asataf", "Tata Rallis", "Acephate 75% SP", "insecticide", ["250 g", "500 g", "1 kg"]),
  G("Tracer", "Corteva", "Spinosad 45% SC", "insecticide", ["75 ml", "150 ml"]),
  G("Delegate", "Corteva", "Spinetoram 11.7% SC", "insecticide", ["90 ml", "180 ml"]),
  G("Regent", "BASF", "Fipronil 5% SC", "insecticide", ["250 ml", "500 ml", "1 L"]),
  G("Ulala", "UPL", "Flonicamid 50% WG", "insecticide", ["60 g", "120 g"]),
  G("Lancer Gold", "UPL", "Acephate 50% + Imidacloprid 1.8% SP", "insecticide", ["250 g", "500 g"]),
  // Generic insecticides
  G("Imidacloprid 17.8% SL", "", "Imidacloprid 17.8% SL", "insecticide", ["100 ml", "250 ml", "500 ml"]),
  G("Thiamethoxam 25% WG", "", "Thiamethoxam 25% WG", "insecticide", ["100 g", "250 g"]),
  G("Emamectin Benzoate 5% SG", "", "Emamectin benzoate 5% SG", "insecticide", ["100 g", "250 g"]),
  G("Acephate 75% SP", "", "Acephate 75% SP", "insecticide", ["250 g", "500 g", "1 kg"]),
  G("Chlorpyrifos 20% EC", "", "Chlorpyrifos 20% EC", "insecticide", ["500 ml", "1 L"]),
  G("Profenofos 50% EC", "", "Profenofos 50% EC", "insecticide", ["500 ml", "1 L"]),
  G("Lambda-cyhalothrin 5% EC", "", "Lambda-cyhalothrin 5% EC", "insecticide", ["250 ml", "500 ml"]),
  G("Fipronil 5% SC", "", "Fipronil 5% SC", "insecticide", ["250 ml", "500 ml", "1 L"]),
  G("Chlorantraniliprole 18.5% SC", "", "Chlorantraniliprole 18.5% SC", "insecticide", ["30 ml", "60 ml", "150 ml"]),

  // ---------- Fungicides ----------
  G("Amistar Top", "Syngenta", "Azoxystrobin 18.2% + Difenoconazole 11.4% SC", "fungicide", ["100 ml", "200 ml", "500 ml"]),
  G("Score", "Syngenta", "Difenoconazole 25% EC", "fungicide", ["100 ml", "250 ml"]),
  G("Tilt", "Syngenta", "Propiconazole 25% EC", "fungicide", ["100 ml", "250 ml", "500 ml"]),
  G("Ridomil Gold", "Syngenta", "Metalaxyl-M 4% + Mancozeb 64% WP", "fungicide", ["250 g", "500 g", "1 kg"]),
  G("Kavach", "Syngenta", "Chlorothalonil 75% WP", "fungicide", ["250 g", "500 g", "1 kg"]),
  G("Thiovit Jet", "Syngenta", "Sulphur 80% WG", "fungicide", ["1 kg", "3 kg"]),
  G("Nativo", "Bayer", "Tebuconazole 50% + Trifloxystrobin 25% WG", "fungicide", ["50 g", "100 g"]),
  G("Folicur", "Bayer", "Tebuconazole 25.9% EC", "fungicide", ["250 ml", "500 ml"]),
  G("Antracol", "Bayer", "Propineb 70% WP", "fungicide", ["500 g", "1 kg"]),
  G("Cabrio Top", "BASF", "Pyraclostrobin 5% + Metiram 55% WG", "fungicide", ["300 g", "600 g"]),
  G("Indofil M-45", "Indofil", "Mancozeb 75% WP", "fungicide", ["500 g", "1 kg"]),
  G("Saaf", "UPL", "Carbendazim 12% + Mancozeb 63% WP", "fungicide", ["100 g", "250 g", "500 g", "1 kg"]),
  G("Blitox", "Tata Rallis", "Copper oxychloride 50% WP", "fungicide", ["500 g", "1 kg"]),
  G("Contaf Plus", "Tata Rallis", "Hexaconazole 5% SC", "fungicide", ["250 ml", "500 ml", "1 L"]),
  G("Taqat", "Tata Rallis", "Captan 70% + Hexaconazole 5% WP", "fungicide", ["250 g", "500 g"]),
  // Generic fungicides
  G("Mancozeb 75% WP", "", "Mancozeb 75% WP", "fungicide", ["500 g", "1 kg"]),
  G("Carbendazim 50% WP", "", "Carbendazim 50% WP", "fungicide", ["250 g", "500 g"]),
  G("Copper Oxychloride 50% WP", "", "Copper oxychloride 50% WP", "fungicide", ["500 g", "1 kg"]),
  G("Hexaconazole 5% SC", "", "Hexaconazole 5% SC", "fungicide", ["500 ml", "1 L"]),
  G("Sulphur 80% WDG", "", "Sulphur 80% WDG", "fungicide", ["1 kg", "3 kg"]),

  // ---------- Herbicides ----------
  G("Roundup", "Bayer", "Glyphosate 41% SL", "herbicide", ["500 ml", "1 L", "5 L"]),
  G("Pursuit", "BASF", "Imazethapyr 10% SL", "herbicide", ["250 ml", "500 ml", "1 L"]),
  G("Odyssey", "BASF", "Imazethapyr 35% + Imazamox 35% WG", "herbicide", ["40 g", "100 g"]),
  G("Tynzer", "BASF", "Topramezone 33.6% SC", "herbicide", ["30 ml", "50 ml"]),
  G("Stomp Xtra", "BASF", "Pendimethalin 38.7% CS", "herbicide", ["700 ml", "1 L"]),
  G("Targa Super", "Dhanuka", "Quizalofop-ethyl 5% EC", "herbicide", ["250 ml", "500 ml", "1 L"]),
  G("Atrataf", "Tata Rallis", "Atrazine 50% WP", "herbicide", ["500 g", "1 kg"]),
  // Generic herbicides
  G("Glyphosate 41% SL", "", "Glyphosate 41% SL", "herbicide", ["500 ml", "1 L", "5 L"]),
  G("Atrazine 50% WP", "", "Atrazine 50% WP", "herbicide", ["500 g", "1 kg"]),
  G("2,4-D Amine Salt 58% SL", "", "2,4-D amine salt 58% SL", "herbicide", ["500 ml", "1 L"]),
  G("Pendimethalin 30% EC", "", "Pendimethalin 30% EC", "herbicide", ["1 L"]),
  G("Imazethapyr 10% SL", "", "Imazethapyr 10% SL", "herbicide", ["500 ml", "1 L"]),
  G("Quizalofop-ethyl 5% EC", "", "Quizalofop-ethyl 5% EC", "herbicide", ["500 ml", "1 L"]),

  // ---------- Growth and nutrition sprays ----------
  G("Isabion", "Syngenta", "Amino acids and peptides (biostimulant)", "growth", ["250 ml", "500 ml", "1 L"]),
  G("Gibberellic Acid 0.001% L", "", "Gibberellic acid 0.001% L", "growth", ["250 ml", "500 ml"]),

  // ---------- Field crop seeds (fill in the variety) ----------
  G("Soybean seed", "", "Soybean", "seed", ["25 kg", "30 kg"]),
  G("Cotton seed BG II", "", "Cotton Bt (Bollgard II)", "seed", ["475 g"]),
  G("Maize hybrid seed", "", "Maize hybrid", "seed", ["4 kg", "5 kg"]),
  G("Wheat seed", "", "Wheat", "seed", ["40 kg"]),
  G("Gram (chana) seed", "", "Bengal gram", "seed", ["20 kg", "30 kg"]),
  G("Tur (arhar) seed", "", "Pigeon pea", "seed", ["2 kg", "4 kg"]),
  G("Moong seed", "", "Green gram", "seed", ["2 kg", "4 kg"]),
  G("Urad seed", "", "Black gram", "seed", ["2 kg", "4 kg"]),
  G("Jowar seed", "", "Sorghum", "seed", ["2 kg", "4 kg"]),
  G("Bajra hybrid seed", "", "Pearl millet hybrid", "seed", ["1.5 kg"]),
  G("Paddy seed", "", "Paddy", "seed", ["10 kg", "25 kg"]),
  G("Groundnut seed", "", "Groundnut", "seed", ["20 kg", "30 kg"]),
  G("Sunflower seed", "", "Sunflower hybrid", "seed", ["2 kg"]),

  // ---------- Vegetable seeds ----------
  G("Onion seed", "", "Onion", "vegseed", ["500 g", "1 kg"]),
  G("Tomato hybrid seed", "", "Tomato hybrid", "vegseed", ["10 g", "50 g"]),
  G("Chilli hybrid seed", "", "Chilli hybrid", "vegseed", ["10 g", "50 g"]),
  G("Brinjal hybrid seed", "", "Brinjal hybrid", "vegseed", ["10 g", "50 g"]),
  G("Okra (bhindi) seed", "", "Okra", "vegseed", ["250 g", "500 g"]),
  G("Cabbage hybrid seed", "", "Cabbage hybrid", "vegseed", ["10 g"]),
  G("Cauliflower hybrid seed", "", "Cauliflower hybrid", "vegseed", ["10 g"]),
  G("Cucumber hybrid seed", "", "Cucumber hybrid", "vegseed", ["10 g", "50 g"]),
  G("Watermelon hybrid seed", "", "Watermelon hybrid", "vegseed", ["50 g"]),
  G("Coriander seed", "", "Coriander", "vegseed", ["500 g", "1 kg"]),
  G("Methi (fenugreek) seed", "", "Fenugreek", "vegseed", ["500 g", "1 kg"]),
];

const UNIT = (kind: Kind, pack: string) => {
  if (kind === "fertilizer" || kind === "organic") return /ml/.test(pack) ? "btl" : "bag";
  if (/\b(ml|L)\b/.test(pack)) return "btl";
  if (/kg/.test(pack) && Number.parseFloat(pack) >= 20) return "bag";
  return "pkt";
};

export const CATALOG: CatalogItem[] = GROUPS.flatMap((g) => {
  const k = KIND[g.kind];
  return g.packs.map((pack) => {
    const name = `${g.brand} ${pack.replace(/ /g, "")}`;
    return {
      key: `${g.brand}|${pack}`,
      name,
      brand: g.brand,
      company: g.company,
      technical: g.technical,
      category: k.category,
      kind: g.kind,
      hsn: HSN[g.brand] ?? k.hsn,
      gstRate: k.gst,
      unit: UNIT(g.kind, pack),
      packSize: pack,
    };
  });
});

export const KINDS: Kind[] = ["fertilizer", "watersoluble", "micronutrient", "organic", "insecticide", "fungicide", "herbicide", "growth", "seed", "vegseed"];

/** Catalog entries matching typed text (brand, technical or company), for suggestions while adding a product. */
export function searchCatalog(q: string, limit = 8): CatalogItem[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return CATALOG.filter((c) => {
    const hay = `${c.name} ${c.technical} ${c.company}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).slice(0, limit);
}
