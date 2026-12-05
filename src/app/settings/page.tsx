"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import * as XLSX from "xlsx";
import { useApp } from "@/components/AppProvider";
import { Badge, Button, Card, Field, Input, NumInput, PageTitle, Select, Table, Textarea } from "@/components/ui";
import { INDIAN_STATES, fmtDate } from "@/lib/calc";
import { audit, db, getSetting, nowIso, setSetting, stamp } from "@/lib/db";
import { addOpeningStock } from "@/lib/ops";
import type { Category, Lang, Licence, PaperSize, Role, Shop, User } from "@/lib/types";

export default function SettingsPage() {
  const { t, can } = useApp();
  if (!can("settings")) {
    return (
      <>
        <PageTitle>{t("settings")}</PageTitle>
        <DeviceCard />
        <p className="mt-4 text-sm text-slate-500">{t("ownerOnly")}</p>
      </>
    );
  }
  return (
    <>
      <PageTitle>{t("settings")}</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <ShopCard />
        <div className="flex flex-col gap-4">
          <DeviceCard />
          <LicenceCard />
        </div>
        <UsersCard />
        <ImportCard />
        <BackupCard />
        <AuditCard />
      </div>
    </>
  );
}

function ShopCard() {
  const { t, shop, ctx } = useApp();
  const [f, setF] = useState<Shop>(shop);
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof Shop>(k: K, v: Shop[K]) => {
    setF({ ...f, [k]: v });
    setSaved(false);
  };
  return (
    <Card title={t("shopProfile")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("name")}><Input value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label={t("phone")}><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label={t("address")} className="sm:col-span-2"><Input value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
        <Field label={t("gstin")}><Input value={f.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} /></Field>
        <Field label={t("state")}>
          <Select value={f.state} onChange={(e) => set("state", e.target.value)}>
            {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label={t("paperSize")}>
          <Select value={f.paperSize} onChange={(e) => set("paperSize", e.target.value as PaperSize)}>
            <option value="58mm">58 mm thermal</option>
            <option value="80mm">80 mm thermal</option>
            <option value="a4">A4</option>
          </Select>
        </Field>
        <Field label={`${t("language")} (bill)`}>
          <Select value={f.billLang} onChange={(e) => set("billLang", e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="hi">हिंदी</option>
            <option value="mr">मराठी</option>
          </Select>
        </Field>
        <Field label={t("billFooter")} className="sm:col-span-2"><Textarea value={f.billFooter} onChange={(e) => set("billFooter", e.target.value)} /></Field>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button
          onClick={async () => {
            await db.shops.put({ ...f, updatedAt: nowIso() });
            await audit(ctx.shopId, ctx.user, "shops", f.id, "update", "profile");
            setSaved(true);
          }}
        >
          {t("save")}
        </Button>
        {saved && <Badge tone="green">✓</Badge>}
      </div>
    </Card>
  );
}

function DeviceCard() {
  const { t, can } = useApp();
  const [prefix, setPrefix] = useState("A");
  const [openingCash, setOpeningCash] = useState(0);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    getSetting("devicePrefix", "A").then(setPrefix);
    getSetting("openingCash", "0").then((v) => setOpeningCash(Number(v)));
  }, []);
  return (
    <Card title={t("device")}>
      <p className="mb-3 text-xs text-slate-500">Each device that makes bills needs its own prefix (A on the PC, B on the phone) so bill numbers never clash.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("billPrefix")}>
          <Input maxLength={2} value={prefix} disabled={!can("settings")} onChange={(e) => { setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); setSaved(false); }} />
        </Field>
        <Field label={t("openingCash")}>
          <NumInput value={openingCash} disabled={!can("settings")} onChange={(n) => { setOpeningCash(n); setSaved(false); }} />
        </Field>
      </div>
      {can("settings") && (
        <div className="mt-3 flex items-center gap-3">
          <Button
            onClick={async () => {
              await setSetting("devicePrefix", prefix || "A");
              await setSetting("openingCash", String(openingCash));
              setSaved(true);
            }}
          >
            {t("save")}
          </Button>
          {saved && <Badge tone="green">✓</Badge>}
        </div>
      )}
    </Card>
  );
}

function LicenceCard() {
  const { t, ctx } = useApp();
  const list = useLiveQuery(() => db.licences.toArray(), []);
  const [f, setF] = useState({ kind: "insecticide" as Licence["kind"], number: "", validTill: "" });
  return (
    <Card title={t("licences")}>
      <Table>
        <tbody>
          {(list ?? []).filter((l) => !l.deleted).map((l) => (
            <tr key={l.id}>
              <td className="capitalize">{l.kind}</td>
              <td>{l.number}</td>
              <td>{fmtDate(l.validTill)}</td>
              <td className="text-right">
                <button className="text-red-600 underline" onClick={async () => { await db.licences.update(l.id, { deleted: 1, updatedAt: nowIso() }); }}>{t("delete")}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Licence["kind"] })}>
          {(["seed", "fertilizer", "insecticide", "gst", "other"] as const).map((k) => <option key={k} value={k}>{k}</option>)}
        </Select>
        <Input placeholder={t("licenceNo")} value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} />
        <Input type="date" value={f.validTill} onChange={(e) => setF({ ...f, validTill: e.target.value })} />
        <Button
          onClick={async () => {
            if (!f.number) return;
            const l = stamp(ctx.shopId, ctx.user, f);
            await db.licences.add(l);
            await audit(ctx.shopId, ctx.user, "licences", l.id, "create", f.number);
            setF({ ...f, number: "", validTill: "" });
          }}
        >
          {t("add")}
        </Button>
      </div>
    </Card>
  );
}

function UsersCard() {
  const { t, ctx, user: me } = useApp();
  const users = useLiveQuery(() => db.users.toArray(), []);
  const [f, setF] = useState({ name: "", role: "staff" as Role, pin: "", discountLimitPct: 5 });
  const [err, setErr] = useState("");
  const update = async (u: User, patch: Partial<User>) => {
    await db.users.update(u.id, { ...patch, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "users", u.id, "update", JSON.stringify({ ...patch, pin: patch.pin ? "****" : undefined }));
  };
  return (
    <Card title={t("users")}>
      <Table>
        <thead><tr><th>{t("name")}</th><th>{t("role")}</th><th className="text-right">{t("discount")}</th><th></th></tr></thead>
        <tbody>
          {(users ?? []).map((u) => (
            <tr key={u.id} className={u.active ? "" : "opacity-50"}>
              <td>{u.name}</td>
              <td>{t(u.role)}</td>
              <td className="text-right">{u.discountLimitPct}%</td>
              <td className="whitespace-nowrap text-right">
                <button className="px-1 text-emerald-800 underline" onClick={() => { const p = prompt("New 4-digit PIN"); if (p && /^\d{4}$/.test(p)) update(u, { pin: p }); }}>{t("pin")}</button>
                {u.id !== me.id && (
                  <button className="px-1 text-emerald-800 underline" onClick={() => update(u, { active: u.active ? 0 : 1 })}>{u.active ? "Disable" : "Enable"}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Input placeholder={t("name")} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          <option value="staff">{t("staff")}</option>
          <option value="accountant">{t("accountant")}</option>
          <option value="owner">{t("owner")}</option>
        </Select>
        <Input placeholder={`${t("pin")} (4)`} inputMode="numeric" maxLength={4} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} />
        <NumInput placeholder={t("discount")} value={f.discountLimitPct} onChange={(n) => setF({ ...f, discountLimitPct: n })} />
        <Button
          onClick={async () => {
            if (!f.name.trim() || !/^\d{4}$/.test(f.pin)) return setErr("Name and 4-digit PIN");
            const u = stamp(ctx.shopId, ctx.user, { ...f, name: f.name.trim(), active: 1 as const });
            await db.users.add(u);
            await audit(ctx.shopId, ctx.user, "users", u.id, "create", u.name);
            setF({ name: "", role: "staff", pin: "", discountLimitPct: 5 });
            setErr("");
          }}
        >
          {t("add")}
        </Button>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
    </Card>
  );
}

const TEMPLATES: Record<string, string[]> = {
  Products: ["Name", "LocalName", "Category(seed/fertilizer/pesticide/bio/other)", "Company", "TechnicalName", "Code", "PackSize", "Unit", "HSN", "GST", "MRP", "SaleRate", "ReorderLevel", "Batch", "Expiry(YYYY-MM-DD)", "OpeningQty", "PurchaseRate"],
  Farmers: ["Name", "LocalName", "Village", "Phone", "CreditLimit", "OpeningBalance"],
  Suppliers: ["Name", "Phone", "GSTIN", "State", "CreditDays", "OpeningBalance"],
};

function ImportCard() {
  const { t, ctx, shop } = useApp();
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<{ sheet: string; rows: Record<string, unknown>[] }[]>([]);

  const template = () => {
    const wb = XLSX.utils.book_new();
    for (const [name, cols] of Object.entries(TEMPLATES)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([cols]), name);
    XLSX.writeFile(wb, "krishi-shop-import-template.xlsx");
  };

  const read = async (file: File) => {
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    const out = Object.keys(TEMPLATES)
      .filter((s) => wb.Sheets[s])
      .map((s) => ({ sheet: s, rows: XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[s], { defval: "" }).filter((r) => String(r.Name ?? "").trim()) }));
    setPreview(out);
    setMsg(out.map((o) => `${o.sheet}: ${o.rows.length}`).join(" · ") || "No matching sheets (Products, Farmers, Suppliers)");
  };

  const str = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").trim());
  const num = (v: unknown) => Number(String(v ?? "").replace(/[^\d.-]/g, "")) || 0;
  const col = (r: Record<string, unknown>, prefix: string) => r[Object.keys(r).find((k) => k.startsWith(prefix)) ?? prefix];

  const run = async () => {
    let n = 0;
    const errors: string[] = [];
    for (const p of preview) {
      for (const [i, r] of p.rows.entries()) {
        try {
          if (p.sheet === "Products") {
            const cat = (str(col(r, "Category")).toLowerCase() || "other") as Category;
            if (!["seed", "fertilizer", "pesticide", "bio", "other"].includes(cat)) throw new Error("Category");
            const prod = stamp(ctx.shopId, ctx.user, {
              name: str(r.Name), nameLocal: str(r.LocalName), category: cat, company: str(r.Company), technical: str(r.TechnicalName),
              code: str(r.Code), hsn: str(r.HSN), gstRate: num(r.GST), mrp: num(r.MRP), saleRate: num(r.SaleRate) || num(r.MRP),
              unit: str(r.Unit) || "nos", packSize: str(r.PackSize), reorderLevel: num(r.ReorderLevel), batchTracked: 1 as const, active: 1 as const,
            });
            await db.products.add(prod);
            if (num(r.OpeningQty) > 0) await addOpeningStock(ctx, prod.id, str(r.Batch), str(col(r, "Expiry")), num(r.OpeningQty), num(r.PurchaseRate), prod.mrp);
          } else {
            const type = p.sheet === "Farmers" ? "farmer" : "supplier";
            await db.parties.add(
              stamp(ctx.shopId, ctx.user, {
                type: type as "farmer" | "supplier", name: str(r.Name), nameLocal: str(r.LocalName), village: str(r.Village), phone: str(r.Phone),
                gstin: str(r.GSTIN).toUpperCase(), state: str(r.State) || shop.state, creditLimit: num(r.CreditLimit),
                creditDays: num(r.CreditDays) || (type === "supplier" ? 30 : 0), openingBalance: num(r.OpeningBalance), companies: "", notes: "",
              }),
            );
          }
          n++;
        } catch (e) {
          errors.push(`${p.sheet} row ${i + 2}: ${(e as Error).message}`);
        }
      }
    }
    setPreview([]);
    setMsg(`Imported ${n}. ${errors.length ? "Errors: " + errors.slice(0, 5).join("; ") : ""}`);
  };

  return (
    <Card title={t("importData")}>
      <p className="mb-3 text-sm text-slate-600">Download the template, fill it in Excel, then upload. Rows are added, not replaced.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={template}>Template</Button>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold">
          Upload .xlsx
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
        </label>
        {preview.length > 0 && <Button onClick={run}>Import</Button>}
      </div>
      {preview.map((p) => (
        <div key={p.sheet} className="mt-3 text-xs">
          <b>{p.sheet}</b>: {p.rows.slice(0, 3).map((r) => String(r.Name)).join(", ")}{p.rows.length > 3 ? "…" : ""}
        </div>
      ))}
      {msg && <p className="mt-3 text-sm">{msg}</p>}
    </Card>
  );
}

const TABLES = ["shops", "users", "products", "batches", "stockMoves", "parties", "sales", "purchases", "returns", "payments", "expenses", "dayClosings", "licences", "audit", "settings"] as const;

function BackupCard() {
  const { t } = useApp();
  const [msg, setMsg] = useState("");
  const exportJson = async () => {
    const data: Record<string, unknown[]> = {};
    for (const n of TABLES) data[n] = await db.table(n).toArray();
    const blob = new Blob([JSON.stringify({ app: "krishi-shop", version: 1, at: nowIso(), data })], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `krishi-shop-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    await setSetting("lastBackup", nowIso());
    setMsg("✓");
  };
  const exportXlsx = async () => {
    const wb = XLSX.utils.book_new();
    for (const n of ["products", "parties", "sales", "purchases", "payments", "expenses"] as const) {
      const rows = (await db.table(n).toArray()).map((r: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : v])),
      );
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{}]), n);
    }
    XLSX.writeFile(wb, `krishi-shop-data-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  const restore = async (file: File) => {
    if (!confirm("Replace ALL data on this device with this backup?")) return;
    const json = JSON.parse(await file.text());
    if (json.app !== "krishi-shop") return setMsg("Not a Krishi Shop backup");
    await db.transaction("rw", TABLES.map((n) => db.table(n)), async () => {
      for (const n of TABLES) {
        await db.table(n).clear();
        if (json.data[n]?.length) await db.table(n).bulkAdd(json.data[n]);
      }
    });
    location.reload();
  };
  return (
    <Card title={t("backup")}>
      <p className="mb-3 text-sm text-slate-600">Until cloud sync is switched on, data lives on this device. Take a backup every day and keep it on another device or drive.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={exportJson}>{t("backup")} (.json)</Button>
        <Button variant="secondary" onClick={exportXlsx}>{t("exportAll")} (.xlsx)</Button>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold">
          {t("restore")}
          <input type="file" accept=".json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
        </label>
      </div>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </Card>
  );
}

function AuditCard() {
  const list = useLiveQuery(() => db.audit.orderBy("at").reverse().limit(200).toArray(), []);
  return (
    <Card title="Change log (last 200)" className="lg:col-span-2">
      <div className="max-h-96 overflow-y-auto">
        <Table>
          <thead><tr><th>Time</th><th>User</th><th>Action</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>
            {(list ?? []).map((a) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{new Date(a.at).toLocaleString("en-IN")}</td>
                <td>{a.user}</td>
                <td>{a.action}</td>
                <td>{a.table}</td>
                <td>{a.detail}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}
