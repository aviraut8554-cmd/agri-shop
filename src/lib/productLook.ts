// How a product without a photo is drawn in the Kisan app: what it is for, the crop, the grade and the pack.
// Only what the product's own record says; when it is not clear, the drawing makes no claim.
import { packOf } from "./kisan";

export type Use = "insect" | "fungus" | "weed" | "plant" | "bio" | "fertilizer" | "seed" | "other";
export type Crop = "cotton" | "pod" | "corn" | "ear" | "flower" | "onion" | "tomato" | "chilli" | "sprout";
export type Shape = "bottle" | "can" | "pouch" | "sack" | "packet";
export interface Look {
  use: Use;
  crop?: Crop;
  shape: Shape;
  /** Fertiliser grade or plain name in big letters ("DAP", "10:26:26"), one or two lines. */
  grade: string[];
  pack: string; // "60 ml"
  ink: string;
  tint: string;
}

const INSECT = /chlorantranil|cyantranil|cyhalothrin|cypermethrin|deltamethrin|bifenthrin|cyfluthrin|thiamethoxam|imidacloprid|acetamiprid|clothianidin|dinotefuran|emamectin|abamectin|diafenthiuron|profenofos|quinalphos|chlorpyrifos|dimethoate|acephate|flubendiamide|spiromesifen|spinosad|spinetoram|fipronil|flonicamid|pymetrozine|buprofezin|indoxacarb|novaluron|lufenuron|propargite/;
const FUNGUS = /strobin|conazole|metalaxyl|mancozeb|chlorothalonil|propineb|metiram|carbendazim|copper (oxychloride|hydroxide)|captan|sulphur|sulfur|thiophanate|cymoxanil|dimethomorph|tricyclazole/;
const WEED = /glyphosate|glufosinate|imazethapyr|imazamox|topramezone|pendimethalin|quizalofop|atrazine|2,\s*4-?d\b|metribuzin|oxyfluorfen|pretilachlor|butachlor|fenoxaprop|clodinafop|sulfosulfuron|metsulfuron|bispyribac/;
const PLANT = /gibberell|amino acid|humic|seaweed|biostimulant|triacontanol|naphthyl/;

const CROPS: [RegExp, Crop][] = [
  [/cotton|kapas|kapus/, "cotton"],
  [/soy|gram|chana|tur\b|arhar|pigeon|moong|urad|pea|groundnut|bean/, "pod"],
  [/maize|corn/, "corn"],
  [/wheat|paddy|rice|jowar|sorghum|bajra|millet/, "ear"],
  [/sunflower/, "flower"],
  [/onion/, "onion"],
  [/tomato/, "tomato"],
  [/chil+i|mirchi/, "chilli"],
];

const INKS: Record<Use, string[]> = {
  insect: ["#6A3FA0", "#9C2C6B", "#433AA3"],
  fungus: ["#0F766E", "#1C6398", "#0B6E86"],
  weed: ["#55700F", "#7A5410", "#3D6A22"],
  plant: ["#8A3E74", "#55700F"],
  bio: ["#2F7D32", "#1F6F54"],
  fertilizer: ["#1D5FA8", "#8A3B1E", "#0B6B5E", "#4C5563", "#9A2B45"],
  seed: ["#8A6A00"],
  other: ["#4B5B52"],
};
const CROP_INK: Partial<Record<Crop, string>> = { cotton: "#2F6B57", pod: "#6B7A12", corn: "#A06A00", ear: "#8F6410", flower: "#A35C00", onion: "#8E2F5C", tomato: "#B23A24", chilli: "#A8261C" };

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** The same colour, mostly white: the background of the drawing. */
function tintOf(hex: string): string {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${v.map((x) => Math.round(255 - (255 - x) * 0.17).toString(16).padStart(2, "0")).join("")}`;
}

export function purposeOf(category: string, technical: string, name = ""): Use {
  if (category === "bio" || category === "fertilizer" || category === "seed") return category;
  if (category !== "pesticide") return "other";
  const s = `${technical} ${name}`.toLowerCase();
  const hits = ([["insect", INSECT], ["fungus", FUNGUS], ["weed", WEED], ["plant", PLANT]] as [Use, RegExp][]).filter(([, r]) => r.test(s));
  return hits.length === 1 ? hits[0][0] : "other"; // two different uses, or none we know: say nothing
}

/** Fertiliser in big letters: its grade when the name has one, else its plain name. */
function gradeOf(base: string): string[] {
  const g = base.match(/\d{1,2}:\d{1,2}:\d{1,2}(:\d{1,2})?/);
  if (g) return [g[0]];
  const words = base.replace(/[()]/g, " ").split(/\s+/).filter(Boolean);
  if (base.length <= 9) return [base.toUpperCase()];
  if (words.length >= 2 && words[0].length <= 10 && words[1].length <= 10) return [words[0].toUpperCase(), words[1].toUpperCase()];
  return [];
}

export function lookOf(x: { name?: string; technical?: string; category?: string; unit?: string }): Look {
  const name = x.name ?? "";
  const p = packOf(name);
  const cat = x.category ?? "other";
  const use = purposeOf(cat, x.technical ?? "", name);
  const text = `${name} ${x.technical ?? ""}`.toLowerCase();
  const crop = use === "seed" ? (CROPS.find(([r]) => r.test(text))?.[1] ?? "sprout") : undefined;
  const liquid = /ml$|^\d+(\.\d+)?\s*l$|ltr$|lit(re|er)$/i.test(p.pack) || ["btl", "ltr", "ml"].includes(x.unit ?? "");
  const sack = x.unit === "bag" || (!liquid && p.size >= 10_000);
  const shape: Shape = sack ? "sack" : use === "seed" ? "packet" : liquid ? (p.size >= 500 ? "can" : "bottle") : "pouch";
  const inks = INKS[use];
  const ink = (crop && CROP_INK[crop]) || inks[hash(p.base.toLowerCase()) % inks.length];
  return { use, crop, shape, grade: use === "fertilizer" ? gradeOf(p.base) : [], pack: p.pack.replace(/^([\d.]+)\s*(\D+)$/, "$1 $2"), ink, tint: tintOf(ink) };
}
