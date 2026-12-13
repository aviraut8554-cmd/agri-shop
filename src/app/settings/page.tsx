"use client";

import { useCallback, useEffect, useState } from "react";
import { accessInfo, setSupportAccess, supa } from "@/lib/cloud";
import { FEATURE_TIER, planIncludes, normalPlan } from "@/lib/plans";
import { CATALOG } from "@/lib/catalog";
import { seedDemo } from "@/lib/demo";
import { useLiveQuery } from "dexie-react-hooks";
import * as XLSX from "xlsx";
import {
  allowBackupFolderAgain, backupFolder, chooseBackupFolder, dailyCloudBackup, downloadCloudBackup, exportAllData, folderBackup,
  folderBackupSupported, folderPermission, forgetBackupFolder, keepStorage, listCloudBackups, restoreBackup, shareBackup, storageKept,
} from "@/lib/backup";
import { useApp } from "@/components/AppProvider";
import { Suspended } from "@/components/Suspended";
import { useRouter, useSearchParams } from "next/navigation";
import { Badge, Button, Card, Field, Input, NumInput, PageTitle, Select, Table, Textarea } from "@/components/ui";
import { INDIAN_STATES, fmtDate } from "@/lib/calc";
import { audit, db, getSetting, nowIso, setSetting, stamp } from "@/lib/db";
import { addOpeningStock } from "@/lib/ops";
import type { Category, Lang, Licence, PaperSize, Role, Shop, Feature } from "@/lib/types";
import { FEATURES } from "@/lib/types";

type SettingsTab = "shop" | "bill" | "money" | "staff" | "features" | "data" | "plan";
const TABS: { id: SettingsTab; key: string; icon: string }[] = [
  { id: "shop", key: "set_shop", icon: "🏪" },
  { id: "bill", key: "set_bill", icon: "🖨" },
  { id: "money", key: "set_money", icon: "₹" },
  { id: "staff", key: "set_staff", icon: "👥" },
  { id: "features", key: "set_features", icon: "🧩" },
  { id: "data", key: "set_data", icon: "💾" },
  { id: "plan", key: "set_plan", icon: "⭐" },
];

export default function Page() {
  return (
    <Suspended>
      <SettingsPage />
    </Suspended>
  );
}

function SettingsPage() {
  const { t, can } = useApp();
  const router = useRouter();
  const q = useSearchParams().get("tab") as SettingsTab | null;
  const tab: SettingsTab = TABS.some((x) => x.id === q) ? (q as SettingsTab) : "shop";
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
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {TABS.map((x) => (
          <button
            key={x.id}
            onClick={() => router.replace(`/settings/?tab=${x.id}`)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold ${tab === x.id ? "bg-emerald-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}
          >
            <span>{x.icon}</span>
            {t(x.key)}
          </button>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {tab === "shop" && (
          <>
            <ShopCard group="shop" />
            <LicenceCard />
          </>
        )}
        {tab === "bill" && (
          <>
            <ShopCard group="bill" />
            <DeviceCard />
          </>
        )}
        {tab === "money" && <ShopCard group="money" />}
        {tab === "staff" && (
          <>
            <MembersCard />
            <ShopCard group="staff" />
          </>
        )}
        {tab === "features" && <FeaturesCard />}
        {tab === "data" && (
          <>
            <CatalogCard />
            <BackupLayersCard />
            <BackupCard />
            <div className="ph-hide"><ImportCard /></div>
            <DemoCard />
            <div className="ph-hide"><AuditCard /></div>
          </>
        )}
        {tab === "plan" && <PlanCard />}
      </div>
    </>
  );
}

type Group = "shop" | "bill" | "money" | "staff";
const GROUP_FIELDS: Record<Group, (keyof Shop)[]> = {
  shop: ["name", "phone", "address", "pin", "gstin", "state"],
  bill: ["paperSize", "billLang", "billFooter"],
  money: ["upiId", "interestPctMonth", "interestGraceDays"],
  staff: ["staffCanPurchase"],
};
const GROUP_TITLE: Record<Group, string> = { shop: "shopProfile", bill: "billSettings", money: "moneySettings", staff: "staffSettings" };

/** One part of the shop profile. Saving writes only this part's fields. */
function ShopCard({ group }: { group: Group }) {
  const { has, t, shop, ctx } = useApp();
  const [f, setF] = useState<Shop>(shop);
  const [saved, setSaved] = useState(false);
  const set = <K extends keyof Shop>(k: K, v: Shop[K]) => {
    setF({ ...f, [k]: v });
    setSaved(false);
  };
  const save = async () => {
    const patch = Object.fromEntries(GROUP_FIELDS[group].map((k) => [k, f[k]])) as Partial<Shop>;
    await db.shops.update(f.id, { ...patch, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "shops", f.id, "update", `settings ${group}`);
    setSaved(true);
  };
  return (
    <Card title={t(GROUP_TITLE[group])}>
      <div className="grid gap-3 sm:grid-cols-2">
        {group === "shop" && (
          <>
            <Field label={t("name")}><Input value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
            <Field label={t("phone")}><Input inputMode="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label={t("address")} className="sm:col-span-2"><Input value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
            <Field label={t("pinCode")}><Input inputMode="numeric" maxLength={6} value={f.pin ?? ""} onChange={(e) => set("pin", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label={t("gstin")}><Input value={f.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} /></Field>
            <Field label={t("state")}>
              <Select value={f.state} onChange={(e) => set("state", e.target.value)}>
                {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
              </Select>
            </Field>
          </>
        )}
        {group === "bill" && (
          <>
            <Field label={t("paperSize")}>
              <Select value={f.paperSize} onChange={(e) => set("paperSize", e.target.value as PaperSize)}>
                <option value="58mm">{t("thermal58")}</option>
                <option value="80mm">{t("thermal80")}</option>
                <option value="a4">A4</option>
              </Select>
            </Field>
            <Field label={t("billLanguage")}>
              <Select value={f.billLang} onChange={(e) => set("billLang", e.target.value as Lang)}>
                <option value="en">English</option>
                <option value="hi">हिंदी</option>
                <option value="mr">मराठी</option>
              </Select>
            </Field>
            <Field label={t("billFooter")} className="sm:col-span-2"><Textarea value={f.billFooter} onChange={(e) => set("billFooter", e.target.value)} /></Field>
          </>
        )}
        {group === "money" && (
          <>
            <Field label={t("upiId")} className="sm:col-span-2"><Input placeholder="name@bank" value={f.upiId ?? ""} onChange={(e) => set("upiId", e.target.value.trim())} /></Field>
            <p className="text-xs text-slate-500 sm:col-span-2">{t("upiHint")}</p>
            {has("interest") ? (
              <>
                <Field label={t("interestPctMonth")}><NumInput value={f.interestPctMonth ?? 0} onChange={(n) => set("interestPctMonth", Math.max(0, Math.min(5, n)))} /></Field>
                <Field label={t("interestGraceDays")}><NumInput value={f.interestGraceDays ?? 0} onChange={(n) => set("interestGraceDays", Math.max(0, Math.round(n)))} /></Field>
              </>
            ) : (
              <p className="text-sm text-slate-500 sm:col-span-2">{t("interestOffHint")}</p>
            )}
          </>
        )}
        {group === "staff" && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="h-5 w-5" checked={f.staffCanPurchase !== 0} onChange={(e) => set("staffCanPurchase", e.target.checked ? 1 : 0)} />
            {t("staffCanPurchase")}
          </label>
        )}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button onClick={save}>{t("save")}</Button>
        {saved && <Badge tone="green">✓ {t("saved")}</Badge>}
      </div>
    </Card>
  );
}

function DeviceCard() {
  const { t, can, sync, runSync } = useApp();
  const [prefix, setPrefix] = useState("");
  const [openingCash, setOpeningCash] = useState(0);
  const [saved, setSaved] = useState(false);
  const devices = useLiveQuery(() => db.devices.toArray(), []);
  const refused = useLiveQuery(() => getSetting("syncRefused"), []);
  useEffect(() => {
    getSetting("devicePrefix", "A").then(setPrefix);
    getSetting("openingCash", "0").then((v) => setOpeningCash(Number(v)));
  }, []);
  return (
    <Card title={t("device")}>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>{t("billPrefix")}: <b>{prefix}</b></div>
        <div>
          {t("lastSync")}: {sync.lastSync ? new Date(sync.lastSync).toLocaleString("en-IN") : "—"}
          {sync.pending > 0 && <> · {sync.pending} {t("pending")}</>}
        </div>
      </div>
      {sync.error && <p className="mt-2 text-sm text-red-600">{t("syncError")}: {t(sync.error)}</p>}
      {refused && <p className="mt-2 text-xs text-amber-700">{t("syncRefused")}: {new Date(refused.slice(0, 24)).toLocaleString("en-IN")}</p>}
      <div className="mt-2 text-xs text-slate-500">
        {(devices ?? []).filter((d) => !d.deleted).map((d) => `${d.prefix} = ${d.name}`).join(" · ")}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Field label={t("openingCash")}>
          <NumInput value={openingCash} disabled={!can("settings")} onChange={(n) => { setOpeningCash(n); setSaved(false); }} />
        </Field>
        <div className="flex items-end gap-2">
          {can("settings") && (
            <Button onClick={async () => { await setSetting("openingCash", String(openingCash)); setSaved(true); }}>{t("save")}</Button>
          )}
          <Button variant="secondary" onClick={runSync}>{t("syncNow")}</Button>
          {saved && <Badge tone="green">✓</Badge>}
        </div>
      </div>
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

function MembersCard() {
  const { t, ctx, user: me, online } = useApp();
  const [list, setList] = useState<{ user_id: string; role: Role; display_name: string; email: string; discount_limit_pct: number }[]>([]);
  const [f, setF] = useState({ email: "", name: "", role: "staff" as Role, discount: 5 });
  const [msg, setMsg] = useState("");
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!online) return;
    supa()
      .from("shop_members")
      .select("user_id, role, display_name, email, discount_limit_pct")
      .eq("shop_id", ctx.shopId)
      .then(({ data, error }) => {
        if (error) setMsg(t(error.message));
        else setList(data ?? []);
      });
  }, [online, ctx.shopId, tick, t]);
  const update = async (userId: string, patch: Record<string, unknown>) => {
    const { error } = await supa().from("shop_members").update(patch).eq("shop_id", ctx.shopId).eq("user_id", userId);
    setMsg(error ? t(error.message) : t("saved"));
    load();
  };
  return (
    <Card title={t("members")}>
      {!online && <p className="mb-2 text-sm text-amber-700">{t("offline")}</p>}
      <Table>
        <thead><tr><th>{t("name")}</th><th>{t("role")}</th><th className="text-right">{t("discount")}</th><th></th></tr></thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.user_id}>
              <td>{m.display_name}<div className="text-xs text-slate-500">{m.email}</div></td>
              <td>
                {m.user_id === me.id ? t(m.role) : (
                  <Select value={m.role} onChange={(e) => update(m.user_id, { role: e.target.value })} className="min-h-0 py-1">
                    <option value="staff">{t("staff")}</option>
                    <option value="accountant">{t("accountant")}</option>
                    <option value="owner">{t("owner")}</option>
                  </Select>
                )}
              </td>
              <td className="text-right">
                {m.user_id === me.id ? `${m.discount_limit_pct}%` : (
                  <button className="underline" onClick={() => { const v = prompt(t("discount"), String(m.discount_limit_pct)); if (v !== null && !isNaN(Number(v))) update(m.user_id, { discount_limit_pct: Number(v) }); }}>
                    {m.discount_limit_pct}%
                  </button>
                )}
              </td>
              <td className="text-right">
                {m.user_id !== me.id && (
                  <button
                    className="text-red-600 underline"
                    onClick={async () => {
                      if (!confirm(`${t("delete")} ${m.display_name}?`)) return;
                      const { error } = await supa().from("shop_members").delete().eq("shop_id", ctx.shopId).eq("user_id", m.user_id);
                      setMsg(error ? t(error.message) : t("memberRemoved"));
                      load();
                    }}
                  >
                    {t("delete")}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Input className="col-span-2" type="email" placeholder={t("email")} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <Input placeholder={t("name")} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
          <option value="staff">{t("staff")}</option>
          <option value="accountant">{t("accountant")}</option>
          <option value="owner">{t("owner")}</option>
        </Select>
        <Button
          disabled={!online}
          onClick={async () => {
            const { error } = await supa().rpc("add_shop_member", { p_shop: ctx.shopId, p_email: f.email, p_role: f.role, p_name: f.name, p_discount: f.discount });
            setMsg(error ? t(error.message) : t("memberAdded"));
            if (!error) setF({ email: "", name: "", role: "staff", discount: 5 });
            load();
          }}
        >
          {t("addMember")}
        </Button>
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("staffHint")}</p>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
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
    setMsg(out.length ? out.map((o) => `${o.sheet}: ${o.rows.length} ${t("rowsFound")}`).join(" · ") : t("noSheets"));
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
            if (!["seed", "fertilizer", "pesticide", "bio", "other"].includes(cat)) throw new Error("errCategory");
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
          errors.push(`${p.sheet} ${t("row")} ${i + 2}: ${t((e as Error).message)}`);
        }
      }
    }
    setPreview([]);
    setMsg(`${t("imported")}: ${n}. ${errors.length ? errors.slice(0, 5).join("; ") : ""}`);
  };

  return (
    <Card title={t("importData")}>
      <p className="mb-3 text-sm text-slate-600">{t("importHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={template}>{t("template")}</Button>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold">
          {t("uploadXlsx")}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
        </label>
        {preview.length > 0 && <Button onClick={run}>{t("doImport")}</Button>}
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

function BackupCard() {
  const { t, shop, member } = useApp();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [cloud, setCloud] = useState<{ name: string; size: number }[] | null>(null);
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
    if (!confirm(t("restoreConfirm"))) return;
    if (!(await restoreBackup(await file.text()))) return setMsg(t("notBackup"));
    location.reload();
  };
  const loadCloud = async () => {
    setMsg("");
    try {
      setCloud(await listCloudBackups(shop.id));
    } catch (e) {
      setMsg(t((e as Error).message));
    }
  };
  const backupNow = async () => {
    setBusy(true);
    try {
      await dailyCloudBackup(shop.id, true);
      setMsg(t("cloudBackupDone"));
      await loadCloud();
    } catch (e) {
      setMsg(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("backup")}>
      <p className="mb-3 text-sm text-slate-600">{t("backupHint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={async () => { await exportAllData(shop.name); setMsg(t("backupDone")); }}>{t("backup")} (.json)</Button>
        <Button variant="secondary" onClick={exportXlsx}>{t("exportAll")} (.xlsx)</Button>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold">
          {t("restore")}
          <input type="file" accept=".json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
        </label>
      </div>
      {member.role === "owner" && (
        <div className="mt-4 border-t border-slate-200 pt-3">
          <p className="mb-2 text-sm text-slate-600">{t("cloudBackupHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} onClick={backupNow}>{t("cloudBackupNow")}</Button>
            <Button variant="ghost" onClick={loadCloud}>{t("cloudBackupList")}</Button>
          </div>
          {cloud && (
            <ul className="mt-2 max-h-48 overflow-y-auto text-sm">
              {cloud.length === 0 && <li className="text-slate-500">{t("noData")}</li>}
              {cloud.map((f) => (
                <li key={f.name} className="flex items-center justify-between border-b border-slate-100 py-1">
                  <span>{f.name.replace(".json", "")} <span className="text-xs text-slate-500">({Math.round(f.size / 1024)} KB)</span></span>
                  <button className="text-emerald-800 underline" onClick={() => downloadCloudBackup(shop.id, f.name)}>{t("download")}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </Card>
  );
}

function AuditCard() {
  const { t } = useApp();
  const list = useLiveQuery(() => db.audit.orderBy("at").reverse().limit(200).toArray(), []);
  return (
    <Card title={t("changeLog")} className="lg:col-span-2">
      <div className="max-h-96 overflow-y-auto">
        <Table>
          <thead><tr><th>{t("time")}</th><th>{t("user")}</th><th>{t("action")}</th><th>{t("what")}</th><th>{t("detail")}</th></tr></thead>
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

function DemoCard() {
  const { t, ctx } = useApp();
  const empty = useLiveQuery(async () => (await db.products.count()) === 0 && (await db.sales.count()) === 0, []);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  if (!empty && !msg) return null;
  return (
    <Card title={t("demoData")}>
      <p className="mb-3 text-sm text-slate-600">{t("demoHint")}</p>
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await seedDemo(ctx);
            setMsg(t("demoLoaded"));
          } catch (e) {
            setMsg(t((e as Error).message));
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("loadDemo")}
      </Button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </Card>
  );
}

function PlanCard() {
  const { t, member, runSync } = useApp();
  const info = accessInfo(member);
  const [on, setOn] = useState(member.supportAccess);
  const [msg, setMsg] = useState("");
  if (member.role !== "owner") return null;
  return (
    <Card title={t("planTitle")}>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>{t("plan")}: <b>{t("plan_" + normalPlan(member.plan))}</b></div>
        <div>{t("validTill")}: <b>{info.endsOn ? fmtDate(info.endsOn) : t("noEnd")}</b>{info.daysLeft !== null && info.daysLeft <= 15 && <Badge tone="amber">{info.daysLeft} {t("days")}</Badge>}</div>
      </div>
      {member.contactNote && <p className="mt-2 text-sm text-slate-600">{member.contactNote}</p>}
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 h-5 w-5"
          checked={on}
          onChange={async (e) => {
            const v = e.target.checked;
            setMsg("");
            try {
              await setSupportAccess(member.shopId, v);
              setOn(v);
              runSync();
            } catch (err) {
              setMsg(t((err as Error).message));
            }
          }}
        />
        <span>{t("supportAccess")}<span className="block text-xs text-slate-500">{t("supportAccessHint")}</span></span>
      </label>
      {msg && <p className="mt-2 text-sm text-red-600">{msg}</p>}
    </Card>
  );
}

function FeaturesCard() {
  const { t, shop, ctx, has, member } = useApp();
  const toggle = async (f: Feature, on: boolean) => {
    await db.shops.update(shop.id, { features: { ...(shop.features ?? {}), [f]: on ? 1 : 0 }, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "shops", shop.id, "update", `feature ${f} ${on ? "on" : "off"}`);
  };
  return (
    <Card title={t("featuresTitle")}>
      <p className="mb-3 text-sm text-slate-600">{t("featuresHint")}</p>
      <div className="flex flex-col gap-3">
        {FEATURES.map((f) => (
          <label key={f} className={`flex items-start gap-3 text-sm ${planIncludes(member.plan, f) ? "" : "opacity-60"}`}>
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={has(f)} disabled={!planIncludes(member.plan, f)} onChange={(e) => toggle(f, e.target.checked)} />
            <span>
              <span className="font-semibold">{t("feat_" + f)}</span>
              {!planIncludes(member.plan, f) && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-600">{t("inPlan").replace("{plan}", t("plan_" + FEATURE_TIER[f]))}</span>}
              <span className="block text-xs text-slate-500">{t("featHint_" + f)}</span>
            </span>
          </label>
        ))}
      </div>
    </Card>
  );
}

/** The three backup layers and when each last ran, in plain words. */
function BackupLayersCard() {
  const { t, shop, member } = useApp();
  const [ver, setVer] = useState(0);
  const st = useLiveQuery(async () => ({ kept: await storageKept(), perm: await folderPermission(), folder: (await backupFolder())?.name ?? "" }), [ver]);
  const kept = st ? st.kept : null;
  const perm = st?.perm ?? "none";
  const folderName = st?.folder ?? "";
  const [msg, setMsg] = useState("");
  const lastFolder = useLiveQuery(() => getSetting("lastFolderBackup"), []) ?? "";
  const lastFile = useLiveQuery(() => getSetting("lastBackup"), []) ?? "";
  const lastCloudHere = useLiveQuery(() => getSetting(`cloudBackup:${shop.id}`), [shop.id]) ?? "";
  const lastCloud = [lastCloudHere, shop.lastCloudBackup ?? ""].sort().reverse()[0];
  const refresh = () => setVer((v) => v + 1);
  const owner = member.role === "owner";
  const when = (iso: string) => (iso ? fmtDate(iso.slice(0, 10)) : t("never"));
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg("");
    try {
      await fn();
      setMsg(t(ok));
    } catch (e) {
      const m = (e as Error).message;
      if (!/abort/i.test(m)) setMsg(t(m));
    }
    refresh();
  };
  return (
    <Card title={t("bk3Title")}>
      <p className="mb-3 text-sm text-slate-600">{t("bk3Hint")}</p>
      <ol className="flex flex-col gap-3 text-sm">
        <li className="rounded-xl border border-slate-200 p-3">
          <div className="font-semibold">1. {t("bk3Device")}</div>
          <div className="mt-1 text-slate-600">
            {kept === null ? "…" : kept ? `✓ ${t("bk3Kept")}` : t("bk3NotKept")}
          </div>
          {kept === false && (
            <Button variant="secondary" className="mt-2" onClick={() => run(keepStorage, "")}>{t("bk3KeepBtn")}</Button>
          )}
        </li>
        <li className="rounded-xl border border-slate-200 p-3">
          <div className="font-semibold">2. {t("bk3File")}</div>
          {folderBackupSupported() ? (
            <>
              <div className="mt-1 text-slate-600">
                {perm === "none" ? t("bk3NoFolder") : `${t("bk3Folder")}: ${folderName} · ${t("bk3Last")}: ${when(lastFolder)}`}
              </div>
              {perm === "prompt" && <p className="mt-1 text-amber-700">{t("bk3AllowAgainHint")}</p>}
              {owner && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {perm === "none" && <Button variant="secondary" onClick={() => run(async () => { await chooseBackupFolder(); await folderBackup(shop.name, true); }, "bk3FolderSet")}>{t("bk3Choose")}</Button>}
                  {perm === "prompt" && <Button onClick={() => run(async () => { if (await allowBackupFolderAgain()) await folderBackup(shop.name, true); }, "bk3Done")}>{t("bk3AllowAgain")}</Button>}
                  {perm === "granted" && <Button variant="secondary" onClick={() => run(() => folderBackup(shop.name, true), "bk3Done")}>{t("bk3Now")}</Button>}
                  {perm !== "none" && <Button variant="ghost" onClick={() => run(forgetBackupFolder, "")}>{t("bk3Change")}</Button>}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="mt-1 text-slate-600">{t("bk3PhoneHint")} {t("bk3Last")}: {when(lastFile)}</div>
              <Button variant="secondary" className="mt-2" onClick={() => run(() => shareBackup(shop.name), "bk3Done")}>{t("bk3Share")}</Button>
            </>
          )}
        </li>
        <li className="rounded-xl border border-slate-200 p-3">
          <div className="font-semibold">3. {t("bk3Cloud")}</div>
          <div className="mt-1 text-slate-600">{t("bk3CloudHint")} {t("bk3Last")}: {when(lastCloud)}</div>
        </li>
      </ol>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </Card>
  );
}

/** Add common unbranded products in one go; names already in the shop are skipped. */
function CatalogCard() {
  const { t, ctx } = useApp();
  const [cats, setCats] = useState<Set<Category>>(new Set(["fertilizer", "pesticide", "seed"]));
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    setMsg("");
    try {
      const have = new Set((await db.products.toArray()).filter((p) => !p.deleted).map((p) => p.name.trim().toLowerCase()));
      let n = 0;
      for (const c of CATALOG) {
        if (!cats.has(c.category) || have.has(c.name.toLowerCase())) continue;
        const prod = stamp(ctx.shopId, ctx.user, {
          name: c.name, nameLocal: "", category: c.category, company: "", technical: c.technical, code: "", hsn: c.hsn, gstRate: c.gstRate,
          mrp: 0, saleRate: 0, unit: c.unit, packSize: c.packSize, reorderLevel: 0, batchTracked: 1 as const, active: 1 as const,
        });
        await db.products.add(prod);
        n++;
      }
      await audit(ctx.shopId, ctx.user, "products", "", "create", `starter list: ${n} products`);
      setMsg(t("catalogAdded").replace("{n}", String(n)));
    } catch (e) {
      setMsg(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("catalogTitle")}>
      <p className="mb-2 text-sm text-slate-600">{t("catalogHint").replace("{n}", String(CATALOG.length))}</p>
      <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">⚠ {t("catalogGstWarn")}</p>
      <div className="mb-3 flex flex-wrap gap-3 text-sm">
        {(["fertilizer", "pesticide", "seed"] as Category[]).map((c) => (
          <label key={c} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={cats.has(c)}
              onChange={(e) => setCats((s) => { const n = new Set(s); if (e.target.checked) n.add(c); else n.delete(c); return n; })}
            />
            {t(c)} ({CATALOG.filter((x) => x.category === c).length})
          </label>
        ))}
      </div>
      <Button disabled={busy || cats.size === 0} onClick={add}>{t("catalogAdd")}</Button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </Card>
  );
}
