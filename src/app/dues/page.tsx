"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { useSearchParams } from "next/navigation";
import { Suspended } from "@/components/Suspended";
import { Badge, Card, Empty, PageTitle, Select, Stat, Table } from "@/components/ui";
import { addDays, daysBetween, fmtDate, money, r2 } from "@/lib/calc";
import { ExportBar } from "@/components/Export";
import { ReminderButton } from "@/components/Reminder";
import { db, today } from "@/lib/db";
import { balances, openDocsAll } from "@/lib/ops";
import type { Party } from "@/lib/types";

interface Row {
  party: Party;
  balance: number;
  overdue: number;
  oldestDays: number;
  buckets: [number, number, number, number]; // 0-30, 31-90, 91-180, 180+
  nextDue: string;
  dueWeek: number;
  oldestDue: string;
}

async function load(type: "farmer" | "supplier"): Promise<Row[]> {
  const td = today();
  const bal = await balances(type);
  const parties = await db.parties.where("type").equals(type).toArray();
  const all = await openDocsAll(type);
  const rows: Row[] = [];
  for (const p of parties) {
    const b = bal.get(p.id) ?? 0;
    if (p.deleted || b <= 0.5) continue;
    const docs = (all.get(p.id) ?? []).filter((d) => d.due > 0);
    const buckets: Row["buckets"] = [0, 0, 0, 0];
    let overdue = 0;
    let oldest = 0;
    let nextDue = "";
    let dueWeek = 0;
    let oldestDue = "";
    const week = addDays(td, 7);
    for (const d of docs) {
      const age = daysBetween(d.date, td);
      oldest = Math.max(oldest, age);
      buckets[age <= 30 ? 0 : age <= 90 ? 1 : age <= 180 ? 2 : 3] += d.due;
      if (d.dueDate < td) {
        overdue += d.due;
        if (!oldestDue || d.dueDate < oldestDue) oldestDue = d.dueDate;
      }
      else {
        if (!nextDue || d.dueDate < nextDue) nextDue = d.dueDate;
        if (d.dueDate <= week) dueWeek += d.due;
      }
    }
    rows.push({ party: p, balance: b, overdue, oldestDays: oldest, buckets, nextDue, dueWeek, oldestDue });
  }
  return rows;
}

export default function Page() {
  return (
    <Suspended>
      <DuesPage />
    </Suspended>
  );
}

function DuesPage() {
  const { t, member } = useApp();
  const fromLink = useSearchParams().get("tab") === "supplier" ? "supplier" : "farmer";
  const [tabSel, setTab] = useState<"farmer" | "supplier">(fromLink);
  // Billing staff work with farmers only.
  const tab = member.role === "staff" ? "farmer" : tabSel;
  const [sort, setSort] = useState<"amount" | "age" | "village" | "due">("amount");
  const rows = useLiveQuery(() => load(tab), [tab]);
  const sorted = useMemo(() => {
    const r = [...(rows ?? [])];
    if (sort === "amount") r.sort((a, b) => b.balance - a.balance);
    if (sort === "age") r.sort((a, b) => b.oldestDays - a.oldestDays);
    if (sort === "village") r.sort((a, b) => a.party.village.localeCompare(b.party.village));
    if (sort === "due") r.sort((a, b) => (a.nextDue || "9").localeCompare(b.nextDue || "9"));
    return r;
  }, [rows, sort]);
  const sum = (f: (r: Row) => number) => (rows ?? []).reduce((s, r) => s + f(r), 0);
  if (!rows) return <><PageTitle>{t("dues")}</PageTitle><div className="py-10 text-center text-slate-500" role="status">{t("loadingData")}</div></>;
  return (
    <>
      <PageTitle
        action={
          <div className="ph-hide"><ExportBar
            targetId="dues-area"
            fileName={`${tab}-dues-${today()}`}
            sheets={() => ({ Dues: sorted.map((r) => ({ Name: r.party.name, Village: r.party.village, Phone: r.party.phone, "0-30": r2(r.buckets[0]), "31-90": r2(r.buckets[1]), "91-180": r2(r.buckets[2]), "180+": r2(r.buckets[3]), Overdue: r2(r.overdue), NextDue: r.nextDue, Balance: r2(r.balance) })) })}
          /></div>
        }
      >
        {t("dues")}
      </PageTitle>
      <div className={`mb-4 flex gap-2 ${member.role === "staff" ? "hidden" : ""}`}>
        {(["farmer", "supplier"] as const).map((x) => (
          <button key={x} onClick={() => setTab(x)} className={`rounded-lg px-4 py-2 text-sm font-semibold ${tab === x ? "bg-emerald-700 text-white" : "bg-white border border-slate-300"}`}>
            {t(x === "farmer" ? "farmerDues" : "supplierDues")}
          </button>
        ))}
      </div>
      <div id="dues-area" className="bg-slate-50">
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t("total")} value={money(sum((r) => r.balance))} />
        <Stat label={t("overdue")} value={money(sum((r) => r.overdue))} tone="red" />
        {tab === "supplier" ? (
          <Stat label={t("dueThisWeek")} value={money(sum((r) => r.dueWeek))} tone="amber" />
        ) : (
          <div className="ph-hide"><Stat label={t("days180")} value={money(sum((r) => r.buckets[3]))} tone="amber" /></div>
        )}
        <div className="ph-hide"><Stat label="#" value={(rows ?? []).length} /></div>
      </div>
      <Card
        title={t("outstanding")}
        action={
          <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-44">
            <option value="amount">{t("amount")}</option>
            <option value="age">{t("ageing")}</option>
            <option value="due">{t("dueDate")}</option>
            {tab === "farmer" && <option value="village">{t("village")}</option>}
          </Select>
        }
      >
        {sorted.length === 0 ? (
          <Empty>{t("noData")}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>{t("name")}</th>
                {tab === "farmer" && <th className="ph-hide">{t("village")}</th>}
                <th className="ph-hide text-right">0–30</th>
                <th className="ph-hide text-right">31–90</th>
                <th className="ph-hide text-right">91–180</th>
                <th className="ph-hide text-right">180+</th>
                <th className="ph-hide">{t("dueDate")}</th>
                <th className="text-right">{t("balance")}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.party.id}>
                  <td>
                    <Link href={`/party/?id=${r.party.id}`} className="font-medium text-emerald-800 underline">{r.party.name}</Link>
                    {tab === "farmer" && r.party.village && <span className="ph-only text-xs text-slate-500"> · {r.party.village}</span>}
                    {r.overdue > 0 && <> <Badge tone="red">{t("overdue")} {money(r.overdue)}</Badge></>}
                    {tab === "farmer" && <span className="ml-1 print:hidden" data-noprint><ReminderButton small party={r.party} due={r.balance} overdueSince={r.oldestDue} /></span>}
                  </td>
                  {tab === "farmer" && <td className="ph-hide">{r.party.village}</td>}
                  {r.buckets.map((b, i) => <td key={i} className="ph-hide text-right">{b ? money(b) : ""}</td>)}
                  <td className="ph-hide">{fmtDate(r.nextDue)}</td>
                  <td className="text-right font-semibold">{money(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      </div>
    </>
  );
}
