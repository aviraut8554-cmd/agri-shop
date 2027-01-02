"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Field, Input, NumInput, PageTitle, Select, Textarea } from "@/components/ui";
import { audit, db, nowIso, uid, today } from "@/lib/db";
import type { CropActivity, CropProfile } from "@/lib/types";

type ActivityKind = CropActivity["kind"];
const SEASONS = ["Kharif 2027", "Rabi 2026-27", "Summer 2027", "Zaid 2027", "Annual 2027"];
const CROPS = ["Soybean", "Cotton", "Tur (Pigeon pea)", "Chana (Chickpea)", "Wheat", "Maize", "Jowar", "Bajra", "Sugarcane", "Onion", "Turmeric", "Groundnut", "Vegetables", "Other"];
const VARIETIES_BY_CROP: Record<string, string[]> = {
  Soybean: ["JS-335", "MAUS-612", "KDS-344", "KDS-726", "KDS-992 (Phule Durva)", "Other"],
  Jowar: ["Maldandi (M-35-1)", "CSV-15", "CSV-20", "CSH-14", "CSH-16", "Phule Vasudha", "Other"],
  Cotton: ["Bt Cotton", "Non-Bt Cotton", "Other"],
  "Tur (Pigeon pea)": ["BDN-711", "BSMR-736", "PKV-TARA", "Other"],
  "Chana (Chickpea)": ["Vijay", "Digvijay", "Phule Vikram", "Other"],
  Wheat: ["Lok-1", "HD-2967", "GW-496", "Other"],
  Maize: ["African Tall", "HQPM-1", "Other"],
  Bajra: ["ICTP-8203", "Other"],
  Sugarcane: ["Co-86032", "CoM-0265", "Other"],
  Onion: ["N-53", "Bhima Super", "Bhima Shakti", "Other"],
  Turmeric: ["Selam", "Rajapuri", "Pratibha", "Other"],
  Groundnut: ["JL-24", "TAG-24", "Other"],
  Vegetables: ["Local variety", "Hybrid", "Other"],
};
const IRRIGATION = ["Rainfed", "Well", "Borewell", "Canal", "Drip", "Sprinkler", "Other"];
const SOILS = ["Black soil", "Medium black soil", "Deep black soil", "Red soil", "Sandy soil", "Loamy soil", "Laterite soil", "Other"];
const UNITS = ["kg", "g", "litre", "ml", "bag", "packet", "bottle", "acre", "hour", "day", "quintal", "ton"];
const WATER_SOURCES = ["Well", "Borewell", "Canal", "River", "Farm pond", "Rainwater", "Other"];
const GRADES = ["A", "B", "C", "Premium", "Standard", "Local market", "Other"];
function ChoiceField({ value, options, onChange, placeholder }: { value: string; options: string[]; onChange: (v: string) => void; placeholder: string }) {
  const choices = options.filter((option) => option !== "Other");
  const custom = value === "__custom" || (value !== "" && !choices.includes(value));
  return <div className="space-y-2">
    <Select value={custom ? "__custom" : value} onChange={(e) => onChange(e.target.value === "Other" ? "__custom" : e.target.value)}>
      <option value="">Select {placeholder}</option>
      {choices.map((option) => <option key={option} value={option}>{option}</option>)}
      <option value="__custom">Other / enter manually</option>
    </Select>
    {custom && <Input value={value === "__custom" ? "" : value} onChange={(e) => onChange(e.target.value)} placeholder={"Enter " + placeholder.toLowerCase()} />}
  </div>;
}
const KINDS: ActivityKind[] = ["fertilizer", "pesticide", "irrigation", "pest_observation", "harvest"];
const blank = (shopId: string, partyId: string, userId: string): CropProfile => ({
  id: uid(), shopId, createdAt: nowIso(), updatedAt: nowIso(), createdBy: userId,
  farmerId: partyId, season: "Kharif 2027", cropName: "", variety: "", acreage: 0,
  sowingDate: today(), irrigation: "", soilType: "", notes: "", status: "active",
});

export default function Page() {
  return <Suspended><CropPage /></Suspended>;
}

function CropPage() {
  const { shop, ctx } = useApp();
  const searchParams = useSearchParams();
  const presetFarmerId = searchParams.get("farmer") ?? "";
  const presetViewOnly = searchParams.get("view") === "1";
  const [farmerId, setFarmerId] = useState(presetFarmerId);
  const autoOpenedFor = useRef("");
  const [editing, setEditing] = useState<CropProfile | null>(null);
  const [activityCrop, setActivityCrop] = useState<CropProfile | null>(null);
  const [editingActivity, setEditingActivity] = useState<CropActivity | null>(null);
  const activitySaveLock = useRef(false);
  const [activitySaving, setActivitySaving] = useState(false);
  const [kind, setKind] = useState<ActivityKind>("fertilizer");
  const [activityDate, setActivityDate] = useState(today());
  const [product, setProduct] = useState("");
  const [sourceSaleRef, setSourceSaleRef] = useState("");
  const [customProduct, setCustomProduct] = useState("");
  const [qty, setQty] = useState(0);
  const [unit, setUnit] = useState("kg");
  const [area, setArea] = useState(0);
  const [cost, setCost] = useState(0);
  const [notes, setNotes] = useState("");
  const [target, setTarget] = useState("");
  const [severity, setSeverity] = useState<CropActivity["severity"]>("medium");
  const [irrigationSource, setIrrigationSource] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(0);
  const [qualityGrade, setQualityGrade] = useState("");
  const [sellingPrice, setSellingPrice] = useState(0);
  const [followUpDate, setFollowUpDate] = useState("");
  const [msg, setMsg] = useState("");
  const data = useLiveQuery(async () => {
    const [crops, parties, products, activities, sales] = await Promise.all([
      db.cropProfiles.toArray(),
      db.parties.toArray(),
      db.products.toArray(),
      db.cropActivities.toArray(),
      db.sales.toArray(),
    ]);
    return {
      crops: crops.filter(x => x.shopId===shop.id && !x.deleted).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),
      farmers: parties.filter(x=>x.shopId===shop.id && x.type==="farmer"&&!x.deleted).sort((a,b)=>a.name.localeCompare(b.name)),
      products: products.filter(x=>x.shopId===shop.id && x.active&&!x.deleted).sort((a,b)=>a.name.localeCompare(b.name)),
      activities: activities.filter(x=>x.shopId===shop.id && !x.deleted).sort((a,b)=>b.date.localeCompare(a.date)),
      sales: sales.filter(x=>x.shopId===shop.id && !x.deleted && x.status==="active").sort((a,b)=>b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || b.billNo.localeCompare(a.billNo)),
    };
  }, [shop.id]);
  const farmers = data?.farmers ?? [];
  const presetFarmer = farmers.find((f) => f.id === presetFarmerId);
  useEffect(() => {
    if (!presetFarmerId || presetViewOnly || !data || autoOpenedFor.current === presetFarmerId) return;
    const farmer = data.farmers.find((f) => f.id === presetFarmerId);
    if (!farmer) {
      setMsg("The farmer selected on the bill is still syncing to this device. Please sync and try again.");
      return;
    }
    autoOpenedFor.current = presetFarmerId;
    setFarmerId(farmer.id);
    setEditing(blank(shop.id, farmer.id, ctx.user));
  }, [presetFarmerId, presetViewOnly, data, shop.id, ctx.user]);
  const farmerName = (id:string) => farmers.find(x=>x.id===id)?.name ?? "Unknown farmer";
  const cropActivities = useMemo(()=>activityCrop ? (data?.activities??[]).filter(x=>x.cropId===activityCrop.id) : [],[data?.activities,activityCrop]);
  const reports = useMemo(() => {
    if (!data) return null;
    const byCrop = new Map<string, { count: number; acreage: number; expense: number }>();
    const byVillage = new Map<string, { farmers: Set<string>; acreage: number; expense: number }>();
    const bySeason = new Map<string, { count: number; acreage: number; expense: number }>();
    const byActivity = new Map<string, { count: number; expense: number }>();
    for (const crop of data.crops) {
      const cropExpense = data.activities.filter((activity) => activity.cropId === crop.id).reduce((sum, activity) => sum + activity.actualCost, 0);
      const cropRow = byCrop.get(crop.cropName) ?? { count: 0, acreage: 0, expense: 0 };
      cropRow.count += 1; cropRow.acreage += crop.acreage; cropRow.expense += cropExpense; byCrop.set(crop.cropName, cropRow);
      const seasonRow = bySeason.get(crop.season) ?? { count: 0, acreage: 0, expense: 0 };
      seasonRow.count += 1; seasonRow.acreage += crop.acreage; seasonRow.expense += cropExpense; bySeason.set(crop.season, seasonRow);
      const village = farmers.find((farmer) => farmer.id === crop.farmerId)?.village?.trim() || "Village not recorded";
      const villageRow = byVillage.get(village) ?? { farmers: new Set<string>(), acreage: 0, expense: 0 };
      villageRow.farmers.add(crop.farmerId); villageRow.acreage += crop.acreage; villageRow.expense += cropExpense; byVillage.set(village, villageRow);
    }
    return {
      cropRows: [...byCrop.entries()].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.acreage - a.acreage),
      villageRows: [...byVillage.entries()].map(([name, value]) => ({ name, farmers: value.farmers.size, acreage: value.acreage, expense: value.expense })).sort((a, b) => b.acreage - a.acreage),
      seasonRows: [...bySeason.entries()].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.acreage - a.acreage),
      activityRows: [...byActivity.entries()].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.expense - a.expense),
      acreage: data.crops.reduce((sum, crop) => sum + crop.acreage, 0),
      expense: data.activities.reduce((sum, activity) => sum + activity.actualCost, 0),
      active: data.crops.filter((crop) => crop.status === "active").length,
    };
  }, [data, farmers]);
  const saveCrop = async () => {
    if (!editing || !editing.cropName.trim() || !Number.isFinite(editing.acreage) || editing.acreage <= 0 || editing.acreage > 1000000) {
      return setMsg("Enter a valid crop name and acreage greater than 0.");
    }
    const farmer = farmers.find((f) => f.id === editing.farmerId);
    if (!farmer || farmer.shopId !== shop.id || farmer.type !== "farmer" || farmer.deleted) {
      return setMsg("This crop profile is not linked to a valid farmer in this shop.");
    }
    const row = { ...editing, shopId: shop.id, updatedAt: nowIso() };
    const existed = await db.cropProfiles.get(row.id);
    await db.cropProfiles.put(row);
    await audit(ctx.shopId, ctx.user, "cropProfiles", row.id, existed ? "update" : "create", row.cropName);
    setEditing(null); setMsg("Crop profile saved.");
  };
  const addCrop = () => {
    const farmer = farmers.find((f) => f.id === farmerId && f.shopId === shop.id && f.type === "farmer" && !f.deleted);
    if (!farmer) return setMsg("Select a valid farmer first.");
    setMsg("");
    setEditing(blank(shop.id, farmer.id, ctx.user));
  };
  const saveActivity = async () => {
    if (!activityCrop) return;
    const productName = product === "__custom" ? customProduct.trim() : product.trim();
    if (!activityDate || !Number.isFinite(qty) || qty < 0 || !Number.isFinite(area) || area < 0 || area > activityCrop.acreage || !Number.isFinite(cost) || cost < 0) {
      return setMsg("Check the activity date, quantity, area and expenditure.");
    }
    if ((kind === "fertilizer" || kind === "pesticide") && (!productName || qty <= 0 || area <= 0)) return setMsg("Select a product and enter quantity and treated area.");
    if (kind === "pest_observation" && !target.trim()) return setMsg("Enter the pest or disease observed.");
    if (kind === "harvest" && (qty <= 0 || area <= 0 || !Number.isFinite(sellingPrice) || sellingPrice < 0)) return setMsg("Enter total yield, harvested area and a valid selling price.");
    let linkedSale: { id: string; itemIndex: number } | null = null;
    if (sourceSaleRef) {
      const [saleId, itemIndexText] = sourceSaleRef.split(":");
      const itemIndex = Number(itemIndexText);
      const sale = (data?.sales ?? []).find((s) => s.id === saleId && s.partyId === activityCrop.farmerId);
      if (!sale || !Number.isInteger(itemIndex) || !sale.items[itemIndex]) return setMsg("The selected bill item could not be found for this farmer.");
      linkedSale = { id: sale.id, itemIndex };
    }
    if (activitySaveLock.current) return;
    activitySaveLock.current = true;
    setActivitySaving(true);
    try {
      const now = nowIso();
      const row: CropActivity = {
        ...(editingActivity ?? { id: uid(), shopId: shop.id, createdAt: now, createdBy: ctx.user }),
        shopId: shop.id, updatedAt: now, cropId: activityCrop.id, farmerId: activityCrop.farmerId,
        kind, date: activityDate,
        productName: kind === "fertilizer" || kind === "pesticide" ? productName : "",
        quantity: qty, unit, area, actualCost: cost, notes,
        ...(linkedSale ? { sourceSaleId: linkedSale.id, sourceSaleItemIndex: linkedSale.itemIndex } : {}),
        target: target.trim(), severity: kind === "pest_observation" ? severity : undefined,
        irrigationSource: kind === "irrigation" ? irrigationSource : "",
        durationMinutes: kind === "irrigation" ? durationMinutes : 0,
        qualityGrade: kind === "harvest" ? qualityGrade : "",
        sellingPrice: kind === "harvest" ? sellingPrice : 0,
        followUpDate,
      };
      await db.cropActivities.put(row);
      await audit(ctx.shopId, ctx.user, "cropActivities", row.id, editingActivity ? "update" : "create", kind);
      setEditingActivity(null); setProduct(""); setCustomProduct(""); setSourceSaleRef(""); setQty(0); setArea(0); setCost(0); setNotes("");
      setTarget(""); setSeverity("medium"); setIrrigationSource(""); setDurationMinutes(0);
      setQualityGrade(""); setSellingPrice(0); setFollowUpDate(""); setMsg(editingActivity ? "Activity updated." : "Activity saved.");
    } catch (error) {
      setMsg("Could not save activity: " + (error instanceof Error ? error.message : String(error)));
    } finally {
      activitySaveLock.current = false;
      setActivitySaving(false);
    }
  };
  const editActivity = (row: CropActivity) => {
    setEditingActivity(row);
    setKind(row.kind);
    setActivityDate(row.date);
    const matchesInventory = (data?.products ?? []).some((p) => p.name === row.productName);
    setProduct(row.productName ? (matchesInventory ? row.productName : "__custom") : "");
    setSourceSaleRef(row.sourceSaleId && row.sourceSaleItemIndex !== undefined ? `${row.sourceSaleId}:${row.sourceSaleItemIndex}` : "");
    setCustomProduct(matchesInventory ? "" : row.productName ?? "");
    setQty(row.quantity ?? 0); setUnit(row.unit || "kg"); setArea(row.area ?? 0);
    setCost(row.actualCost ?? 0); setNotes(row.notes ?? ""); setTarget(row.target ?? "");
    setSeverity(row.severity ?? "medium"); setIrrigationSource(row.irrigationSource ?? "");
    setDurationMinutes(row.durationMinutes ?? 0); setQualityGrade(row.qualityGrade ?? "");
    setSellingPrice(row.sellingPrice ?? 0); setFollowUpDate(row.followUpDate ?? "");
    setMsg("");
  };
  const cancelActivityEdit = () => {
    setEditingActivity(null); setProduct(""); setCustomProduct(""); setSourceSaleRef(""); setQty(0); setArea(0);
    setCost(0); setNotes(""); setTarget(""); setSeverity("medium"); setIrrigationSource("");
    setDurationMinutes(0); setQualityGrade(""); setSellingPrice(0); setFollowUpDate("");
  };
  const linkedBillLine = (row: CropActivity) => {
    if (!row.sourceSaleId || row.sourceSaleItemIndex === undefined) return null;
    const sale = (data?.sales ?? []).find((s) => s.id === row.sourceSaleId);
    const item = sale?.items[row.sourceSaleItemIndex];
    return sale && item ? sale.billNo + " · " + item.name : "Linked bill item unavailable";
  };
  const removeActivity = async (row: CropActivity) => {
    await db.cropActivities.update(row.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "cropActivities", row.id, "delete", row.kind);
  };
  return <>
    <PageTitle>Farmer Crop Profiles</PageTitle>
    <p className="mb-4 text-sm text-slate-600">Track each farmer’s fields, crop seasons, farm activities and actual input expenditure. This module does not provide pesticide or fertilizer dosage advice.</p>
    {!presetFarmerId && <Card title="Create crop profile">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Farmer"><Select value={farmerId} onChange={e=>setFarmerId(e.target.value)}><option value="">Select farmer</option>{farmers.map(f=><option key={f.id} value={f.id}>{f.name} · {f.village}</option>)}</Select></Field>
        <div className="flex items-end"><Button onClick={addCrop}>+ Add crop profile</Button></div>
        <div className="flex items-end text-xs text-slate-500">{farmers.length} farmers available</div>
      </div>
    </Card>}
    {presetFarmerId && <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{presetViewOnly ? "Existing crop profiles for " : "Creating crop profile for "}<b>{farmerName(presetFarmerId)}</b>{presetViewOnly ? "." : " from the saved bill."}</div>}
    {presetFarmerId && presetViewOnly && !editing && <div className="mb-4"><Button onClick={addCrop}>+ Add another crop for {farmerName(presetFarmerId)}</Button></div>}
    {presetFarmerId && !presetViewOnly && !editing && <div className="mb-4"><Button onClick={addCrop}>+ Add crop profile for {farmerName(presetFarmerId)}</Button></div>}
    {editing && <Card title={editing.id ? "Crop profile details" : "New crop profile"}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Farmer"><Input value={farmerName(editing.farmerId)} disabled /></Field>
        <Field label="Season"><ChoiceField value={editing.season} options={SEASONS} onChange={v=>setEditing({...editing,season:v})} placeholder="season"/></Field>
        <Field label="Crop name"><ChoiceField value={editing.cropName} options={CROPS.filter(x=>x!=="Other")} onChange={v=>setEditing({...editing,cropName:v,variety:""})} placeholder="crop"/></Field>
        <Field label="Variety"><ChoiceField value={editing.variety} options={VARIETIES_BY_CROP[editing.cropName] ?? ["Other"]} onChange={v=>setEditing({...editing,variety:v})} placeholder="variety"/></Field>
        <Field label="Area (acres)"><NumInput value={editing.acreage} onChange={v=>setEditing({...editing,acreage:v})}/></Field>
        <Field label="Sowing date"><Input type="date" value={editing.sowingDate} onChange={e=>setEditing({...editing,sowingDate:e.target.value})}/></Field>
        <Field label="Irrigation"><ChoiceField value={editing.irrigation} options={IRRIGATION} onChange={v=>setEditing({...editing,irrigation:v})} placeholder="irrigation"/></Field>
        <Field label="Soil type"><ChoiceField value={editing.soilType} options={SOILS} onChange={v=>setEditing({...editing,soilType:v})} placeholder="soil type"/></Field>
        <Field label="Status"><Select value={editing.status} onChange={e=>setEditing({...editing,status:e.target.value as CropProfile["status"]})}><option value="active">Active</option><option value="completed">Completed</option></Select></Field>
        <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea value={editing.notes} onChange={e=>setEditing({...editing,notes:e.target.value})}/></Field>
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={saveCrop}>Save profile</Button><Button variant="secondary" onClick={()=>setEditing(null)}>Cancel</Button></div>
    </Card>}
    {reports && <Card title="Crop overview & reports">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Crop profiles</div><div className="text-xl font-bold">{data?.crops.length ?? 0}</div></div>
        <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Active crops</div><div className="text-xl font-bold">{reports.active}</div></div>
        <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Total acreage</div><div className="text-xl font-bold">{reports.acreage.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</div></div>
        <div className="rounded-lg bg-slate-50 p-3"><div className="text-xs text-slate-500">Recorded input expense</div><div className="text-xl font-bold">₹{reports.expense.toLocaleString("en-IN")}</div></div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div><h3 className="mb-2 text-sm font-bold">Crop-wise distribution</h3>
          {reports.cropRows.length ? reports.cropRows.map((row) => <div key={row.name} className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm"><span>{row.name} <span className="text-xs text-slate-500">({row.count} profiles)</span></span><span className="text-right">{row.acreage.toLocaleString("en-IN", { maximumFractionDigits: 2 })} acres · ₹{row.expense.toLocaleString("en-IN")}</span></div>) : <p className="text-sm text-slate-500">No crop records yet.</p>}
        </div>
        <div><h3 className="mb-2 text-sm font-bold">Village-wise summary</h3>
          {reports.villageRows.length ? reports.villageRows.map((row) => <div key={row.name} className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm"><span>{row.name} <span className="text-xs text-slate-500">({row.farmers} farmers)</span></span><span className="text-right">{row.acreage.toLocaleString("en-IN", { maximumFractionDigits: 2 })} acres · ₹{row.expense.toLocaleString("en-IN")}</span></div>) : <p className="text-sm text-slate-500">No village data yet.</p>}
        </div>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div><h3 className="mb-2 text-sm font-bold">Season-wise summary</h3>
          {reports.seasonRows.length ? reports.seasonRows.map((row) => <div key={row.name} className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm"><span>{row.name} <span className="text-xs text-slate-500">({row.count} profiles)</span></span><span className="text-right">{row.acreage.toLocaleString("en-IN", { maximumFractionDigits: 2 })} acres · ₹{row.expense.toLocaleString("en-IN")}</span></div>) : <p className="text-sm text-slate-500">No season data yet.</p>}
        </div>
        <div><h3 className="mb-2 text-sm font-bold">Activity-wise expenditure</h3>
          {reports.activityRows.length ? reports.activityRows.map((row) => <div key={row.name} className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm"><span className="capitalize">{row.name.replaceAll("_", " ")} <span className="text-xs text-slate-500">({row.count} entries)</span></span><span className="text-right">₹{row.expense.toLocaleString("en-IN")}</span></div>) : <p className="text-sm text-slate-500">No activity costs recorded yet.</p>}
        </div>
      </div>
    </Card>}
    {msg && <p className="my-3 text-sm text-emerald-700">{msg}</p>}
    <div className="grid gap-3 lg:grid-cols-2">
      {(data?.crops??[]).filter(c=>!presetFarmerId || c.farmerId===presetFarmerId).map(c=><Card key={c.id} title={c.cropName}>
        <div className="mb-2 flex flex-wrap gap-2"><Badge>{c.season}</Badge><Badge>{c.acreage} acres</Badge><Badge>{c.status}</Badge></div>
        <p className="text-sm text-slate-600">{farmerName(c.farmerId)} · {c.variety || "Variety not specified"}</p>
        <p className="mt-1 text-xs text-slate-500">Sown: {c.sowingDate} · {c.irrigation || "Irrigation not specified"} · {c.soilType || "Soil not specified"}</p>
        {c.notes && <p className="mt-2 text-sm">{c.notes}</p>}
        {(() => {
          const lastBill = (data?.sales ?? []).find(s => s.partyId === c.farmerId);
          return <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last bill</p>
            {lastBill ? <>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold">Bill #{lastBill.billNo}</span>
                <span>{lastBill.date}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span>Total: <b>₹{lastBill.total.toLocaleString("en-IN")}</b></span>
                <span>Paid: ₹{(lastBill.paidCash + lastBill.paidUpi).toLocaleString("en-IN")}</span>
                <span>Credit: ₹{lastBill.credit.toLocaleString("en-IN")}</span>
              </div>
            </> : <p className="mt-1 text-sm text-slate-500">No bill found for this farmer.</p>}
          </div>;
        })()}
        <div className="mt-3 flex gap-2"><Button onClick={()=>setActivityCrop(c)}>Activity timeline</Button><Button variant="secondary" onClick={()=>setEditing(c)}>Edit</Button></div>
      </Card>)}
    </div>
    {data && data.crops.filter(c=>!presetFarmerId || c.farmerId===presetFarmerId).length===0 && <Empty>{presetViewOnly ? "No crop profiles exist for this farmer yet." : "No crop profiles yet. Select a farmer above to create the first profile."}</Empty>}
    {activityCrop && <Card title={`Activity timeline · ${activityCrop.cropName}`}>
      <p className="mb-3 text-sm text-slate-600">{farmerName(activityCrop.farmerId)} · {activityCrop.acreage} acres · {activityCrop.season}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Activity type"><Select value={kind} onChange={e=>{const next=e.target.value as ActivityKind;setKind(next);setProduct("");setCustomProduct("");if(next==="harvest")setUnit("quintal");else if(next==="irrigation")setUnit("litre");else setUnit("kg");}}>{KINDS.map(k=><option key={k} value={k}>{k.replaceAll("_"," ")}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={activityDate} onChange={e=>setActivityDate(e.target.value)}/></Field>
        <Field label="Link existing bill item (optional)"><Select value={sourceSaleRef} onChange={e=>setSourceSaleRef(e.target.value)}><option value="">No bill item linked</option>{(data?.sales??[]).filter(s=>s.partyId===activityCrop.farmerId).flatMap(s=>s.items.map((item,index)=>({value:s.id+":"+index,label:s.billNo+" · "+item.name+" · "+item.qty+" "+item.unit}))).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</Select></Field>
        {(kind==="fertilizer"||kind==="pesticide") && <Field label="Inventory product"><Select value={product} onChange={e=>{setProduct(e.target.value);setCustomProduct("");}}><option value="">Select product</option>{(data?.products??[]).map(p=><option key={p.id} value={p.name}>{p.name}</option>)}<option value="__custom">Other / enter manually</option></Select>{product==="__custom" && <Input value={customProduct} onChange={e=>setCustomProduct(e.target.value)} placeholder="Enter product name"/>}</Field>}
        {kind==="pest_observation" && <Field label="Pest / disease observed"><Input value={target} onChange={e=>setTarget(e.target.value)} placeholder="Name of pest or disease"/></Field>}
        {kind==="pest_observation" && <Field label="Severity"><Select value={severity} onChange={e=>setSeverity(e.target.value as CropActivity["severity"])}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="severe">Severe</option></Select></Field>}
        {kind==="irrigation" && <Field label="Water source"><ChoiceField value={irrigationSource} options={WATER_SOURCES} onChange={setIrrigationSource} placeholder="water source"/></Field>}
        {kind==="irrigation" && <Field label="Duration (minutes)"><NumInput value={durationMinutes} onChange={setDurationMinutes}/></Field>}
        <Field label={kind==="harvest" ? "Total yield" : kind==="irrigation" ? "Water quantity (optional)" : "Quantity (optional)"}><NumInput value={qty} onChange={setQty}/></Field>
        <Field label={kind==="harvest" ? "Yield unit" : "Unit"}><Select value={unit} onChange={e=>setUnit(e.target.value)}>{UNITS.map(u=><option key={u} value={u}>{u}</option>)}</Select></Field>
        <Field label="Area covered (acres)"><NumInput value={area} onChange={setArea}/></Field>
        {kind==="harvest" && <Field label="Quality / grade"><ChoiceField value={qualityGrade} options={GRADES} onChange={setQualityGrade} placeholder="grade"/></Field>}
        {kind==="harvest" && <Field label="Selling price per unit (₹)"><NumInput value={sellingPrice} onChange={setSellingPrice}/></Field>}
        <Field label="Actual expenditure (₹)"><NumInput value={cost} onChange={setCost}/></Field>
        <Field label="Follow-up date (optional)"><Input type="date" value={followUpDate} onChange={e=>setFollowUpDate(e.target.value)}/></Field>
        <Field label={kind==="pest_observation" ? "Symptoms / observation notes" : "Notes"}><Input value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={saveActivity} disabled={activitySaving}>{activitySaving ? "Saving…" : editingActivity ? "Update activity" : "Save activity"}</Button>{editingActivity && <Button variant="secondary" onClick={cancelActivityEdit}>Cancel edit</Button>}<Button variant="secondary" onClick={()=>{setActivityCrop(null);cancelActivityEdit();}}>Close timeline</Button></div>
      <div className="mt-4 divide-y divide-slate-100">{cropActivities.map(a=><div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><b className="capitalize">{a.kind.replaceAll("_"," ")}</b><div className="text-slate-500">{a.date} · {a.productName || a.target || a.notes || "—"} · {a.quantity} {a.unit} · Cost ₹{a.actualCost.toLocaleString("en-IN")}</div>{a.kind==="pest_observation" && <div className="text-xs text-slate-600">Severity: {a.severity || "not recorded"}</div>}{a.kind==="irrigation" && <div className="text-xs text-slate-600">Source: {a.irrigationSource || "not recorded"} · Duration: {a.durationMinutes || 0} minutes</div>}{a.kind==="harvest" && <div className="text-xs text-slate-600">Yield/acre: {a.area > 0 ? (a.quantity / a.area).toLocaleString("en-IN", { maximumFractionDigits: 2 }) + " " + a.unit : "area not recorded"} · Grade: {a.qualityGrade || "not recorded"} · Selling price: ₹{(a.sellingPrice || 0).toLocaleString("en-IN")} / {a.unit} · Gross sale value: ₹{((a.quantity || 0) * (a.sellingPrice || 0)).toLocaleString("en-IN")}</div>}{a.followUpDate && <div className="text-xs font-semibold text-amber-700">Follow up: {a.followUpDate}</div>}{linkedBillLine(a) && <div className="text-xs text-slate-600">Bill reference: {linkedBillLine(a)}</div>}{a.notes && <div className="text-xs text-slate-500">{a.notes}</div>}</div><div className="flex gap-2"><Button variant="secondary" onClick={()=>editActivity(a)}>Edit</Button><Button variant="ghost" onClick={()=>removeActivity(a)}>Delete</Button></div></div>)}</div>
      <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
        <div className="font-semibold">Recorded expenditure: ₹{cropActivities.reduce((n,a)=>n+a.actualCost,0).toLocaleString("en-IN")}</div>
        <div className="mt-1 text-slate-600">Per acre: ₹{activityCrop.acreage > 0 ? (cropActivities.reduce((n,a)=>n+a.actualCost,0) / activityCrop.acreage).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "—"}</div>
      </div>
    </Card>}
  </>;
}
