"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { Badge, Button, Card, Empty, Field, Input, NumInput, PageTitle, Select, Textarea } from "@/components/ui";
import { audit, db, nowIso, uid, today } from "@/lib/db";
import type { CropActivity, CropProfile } from "@/lib/types";

type ActivityKind = CropActivity["kind"];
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
  const [farmerId, setFarmerId] = useState("");
  const [editing, setEditing] = useState<CropProfile | null>(null);
  const [activityCrop, setActivityCrop] = useState<CropProfile | null>(null);
  const [kind, setKind] = useState<ActivityKind>("fertilizer");
  const [activityDate, setActivityDate] = useState(today());
  const [product, setProduct] = useState("");
  const [qty, setQty] = useState(0);
  const [unit, setUnit] = useState("kg");
  const [area, setArea] = useState(0);
  const [cost, setCost] = useState(0);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState("");
  const data = useLiveQuery(async () => {
    const [crops, parties, products, activities] = await Promise.all([
      db.cropProfiles.where("shopId").equals(shop.id).toArray(),
      db.parties.where("shopId").equals(shop.id).toArray(),
      db.products.where("shopId").equals(shop.id).toArray(),
      db.cropActivities.where("shopId").equals(shop.id).toArray(),
    ]);
    return {
      crops: crops.filter(x => x.shopId===shop.id && !x.deleted).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),
      farmers: parties.filter(x=>x.shopId===shop.id && x.type==="farmer"&&!x.deleted).sort((a,b)=>a.name.localeCompare(b.name)),
      products: products.filter(x=>x.shopId===shop.id && x.active&&!x.deleted).sort((a,b)=>a.name.localeCompare(b.name)),
      activities: activities.filter(x=>x.shopId===shop.id && !x.deleted).sort((a,b)=>b.date.localeCompare(a.date)),
    };
  }, [shop.id]);
  const farmers = data?.farmers ?? [];
  const selectedFarmer = farmers.find(x=>x.id===farmerId);
  const farmerName = (id:string) => farmers.find(x=>x.id===id)?.name ?? "Unknown farmer";
  const cropActivities = useMemo(()=>activityCrop ? (data?.activities??[]).filter(x=>x.cropId===activityCrop.id) : [],[data?.activities,activityCrop]);
  const saveCrop = async () => {
    if (!editing || !editing.cropName.trim() || editing.acreage <= 0) return setMsg("Crop name and acreage are required.");
    const row = { ...editing, updatedAt: nowIso() };
    await db.cropProfiles.put(row);
    await audit(ctx.shopId, ctx.user, "cropProfiles", row.id, "save", row.cropName);
    setEditing(null); setMsg("Crop profile saved.");
  };
  const addCrop = () => {
    if (!farmerId) return setMsg("Select a farmer first.");
    setEditing(blank(shop.id, farmerId, ctx.user));
  };
  const saveActivity = async () => {
    if (!activityCrop) return;
    if ((kind==="fertilizer"||kind==="pesticide") && !product.trim()) return setMsg("Enter product or input name.");
    const row: CropActivity = {
      id: uid(), shopId: shop.id, createdAt: nowIso(), updatedAt: nowIso(), createdBy: ctx.user,
      cropId: activityCrop.id, farmerId: activityCrop.farmerId, kind, date: activityDate,
      productName: product, quantity: qty, unit, area, actualCost: cost, notes,
    };
    await db.cropActivities.put(row);
    await audit(ctx.shopId, ctx.user, "cropActivities", row.id, "create", kind);
    setProduct(""); setQty(0); setArea(0); setCost(0); setNotes(""); setMsg("Activity saved.");
  };
  const removeActivity = async (row: CropActivity) => {
    await db.cropActivities.update(row.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "cropActivities", row.id, "delete", row.kind);
  };
  if (!can("settings")) return <><PageTitle>Crop Activity Tracking</PageTitle><p className="text-sm text-slate-500">Owner permission required.</p></>;
  return <>
    <PageTitle>Farmer Crop Profiles</PageTitle>
    <p className="mb-4 text-sm text-slate-600">Track each farmer’s fields, crop seasons, farm activities and actual input expenditure. This module does not provide pesticide or fertilizer dosage advice.</p>
    <Card title="Create crop profile">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Farmer"><Select value={farmerId} onChange={e=>setFarmerId(e.target.value)}><option value="">Select farmer</option>{farmers.map(f=><option key={f.id} value={f.id}>{f.name} · {f.village}</option>)}</Select></Field>
        <div className="flex items-end"><Button onClick={addCrop}>+ Add crop profile</Button></div>
        <div className="flex items-end text-xs text-slate-500">{farmers.length} farmers available</div>
      </div>
    </Card>
    {editing && <Card title={editing.id ? "Crop profile details" : "New crop profile"}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Farmer"><Input value={farmerName(editing.farmerId)} disabled /></Field>
        <Field label="Season"><Input value={editing.season} onChange={e=>setEditing({...editing,season:e.target.value})}/></Field>
        <Field label="Crop name"><Input value={editing.cropName} onChange={e=>setEditing({...editing,cropName:e.target.value})}/></Field>
        <Field label="Variety"><Input value={editing.variety} onChange={e=>setEditing({...editing,variety:e.target.value})}/></Field>
        <Field label="Area (acres)"><NumInput value={editing.acreage} onChange={v=>setEditing({...editing,acreage:v})}/></Field>
        <Field label="Sowing date"><Input type="date" value={editing.sowingDate} onChange={e=>setEditing({...editing,sowingDate:e.target.value})}/></Field>
        <Field label="Irrigation"><Input value={editing.irrigation} onChange={e=>setEditing({...editing,irrigation:e.target.value})} placeholder="Rainfed / well / drip"/></Field>
        <Field label="Soil type"><Input value={editing.soilType} onChange={e=>setEditing({...editing,soilType:e.target.value})}/></Field>
        <Field label="Status"><Select value={editing.status} onChange={e=>setEditing({...editing,status:e.target.value as CropProfile["status"]})}><option value="active">Active</option><option value="completed">Completed</option></Select></Field>
        <Field label="Notes" className="sm:col-span-2 lg:col-span-3"><Textarea value={editing.notes} onChange={e=>setEditing({...editing,notes:e.target.value})}/></Field>
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={saveCrop}>Save profile</Button><Button variant="secondary" onClick={()=>setEditing(null)}>Cancel</Button></div>
    </Card>}
    {msg && <p className="my-3 text-sm text-emerald-700">{msg}</p>}
    <div className="grid gap-3 lg:grid-cols-2">
      {(data?.crops??[]).map(c=><Card key={c.id} title={c.cropName}>
        <div className="mb-2 flex flex-wrap gap-2"><Badge>{c.season}</Badge><Badge>{c.acreage} acres</Badge><Badge>{c.status}</Badge></div>
        <p className="text-sm text-slate-600">{farmerName(c.farmerId)} · {c.variety || "Variety not specified"}</p>
        <p className="mt-1 text-xs text-slate-500">Sown: {c.sowingDate} · {c.irrigation || "Irrigation not specified"} · {c.soilType || "Soil not specified"}</p>
        {c.notes && <p className="mt-2 text-sm">{c.notes}</p>}
        <div className="mt-3 flex gap-2"><Button onClick={()=>setActivityCrop(c)}>Activity timeline</Button><Button variant="secondary" onClick={()=>setEditing(c)}>Edit</Button></div>
      </Card>)}
    </div>
    {data && data.crops.length===0 && <Empty>No crop profiles yet. Select a farmer above to create the first profile.</Empty>}
    {activityCrop && <Card title={`Activity timeline · ${activityCrop.cropName}`}>
      <p className="mb-3 text-sm text-slate-600">{farmerName(activityCrop.farmerId)} · {activityCrop.acreage} acres · {activityCrop.season}</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Activity type"><Select value={kind} onChange={e=>setKind(e.target.value as ActivityKind)}>{KINDS.map(k=><option key={k} value={k}>{k.replaceAll("_"," ")}</option>)}</Select></Field>
        <Field label="Date"><Input type="date" value={activityDate} onChange={e=>setActivityDate(e.target.value)}/></Field>
        <Field label="Product / activity"><Input list="crop-products" value={product} onChange={e=>setProduct(e.target.value)} placeholder="Product or observation"/><datalist id="crop-products">{(data?.products??[]).map(p=><option key={p.id} value={p.name}/>)}</datalist></Field>
        <Field label="Quantity"><NumInput value={qty} onChange={setQty}/></Field>
        <Field label="Unit"><Input value={unit} onChange={e=>setUnit(e.target.value)}/></Field>
        <Field label="Area covered (acres)"><NumInput value={area} onChange={setArea}/></Field>
        <Field label="Actual expenditure (₹)"><NumInput value={cost} onChange={setCost}/></Field>
        <Field label="Notes"><Input value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
      </div>
      <div className="mt-3 flex gap-2"><Button onClick={saveActivity}>Save activity</Button><Button variant="secondary" onClick={()=>setActivityCrop(null)}>Close timeline</Button></div>
      <div className="mt-4 divide-y divide-slate-100">{cropActivities.map(a=><div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><div><b className="capitalize">{a.kind.replaceAll("_"," ")}</b><div className="text-slate-500">{a.date} · {a.productName || a.notes || "—"} · {a.quantity} {a.unit} · ₹{a.actualCost.toLocaleString("en-IN")}</div>{a.notes && <div className="text-xs text-slate-500">{a.notes}</div>}</div><Button variant="ghost" onClick={()=>removeActivity(a)}>Delete</Button></div>)}</div>
      <p className="mt-3 text-sm font-semibold">Recorded expenditure: ₹{cropActivities.reduce((n,a)=>n+a.actualCost,0).toLocaleString("en-IN")}</p>
    </Card>}
  </>;
}
