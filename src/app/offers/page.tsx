"use client";

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Empty, Field, PageTitle, Select, Textarea } from "@/components/ui";
import { addDays } from "@/lib/calc";
import { audit, db, today } from "@/lib/db";
import { whatsappLink } from "@/lib/ops2";
import type { Category } from "@/lib/types";

const CATEGORIES: Category[] = ["seed", "fertilizer", "pesticide", "bio", "other"];

/** Offers and advice to farmers who agreed to receive them, sent one by one from WhatsApp. */
export default function OffersPage() {
  const { t, has, shop, ctx, member } = useApp();
  const [msg, setMsg] = useState("");
  const [village, setVillage] = useState("");
  const [cat, setCat] = useState<"" | Category>("");
  const [sent, setSent] = useState<Set<string>>(new Set());
  const data = useLiveQuery(async () => {
    const farmers = (await db.parties.where("type").equals("farmer").toArray()).filter((p) => !p.deleted);
    // Which categories each farmer bought in the last year.
    const since = addDays(today(), -365);
    const products = new Map((await db.products.toArray()).map((p) => [p.id, p.category]));
    const bought = new Map<string, Set<string>>();
    for (const s of await db.sales.where("date").aboveOrEqual(since).toArray()) {
      if (s.status !== "active" || !s.partyId) continue;
      const set = bought.get(s.partyId) ?? new Set<string>();
      for (const i of s.items) set.add(products.get(i.productId) ?? "");
      bought.set(s.partyId, set);
    }
    return { farmers, bought };
  }, []);

  const villages = useMemo(() => [...new Set((data?.farmers ?? []).map((f) => f.village).filter(Boolean))].sort(), [data]);
  if (member.role === "staff") return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  if (!has("marketing")) {
    return (
      <>
        <PageTitle>{t("offers")}</PageTitle>
        <Card><p className="py-4 text-center text-slate-600">{t("inPlan").replace("{plan}", t("plan_promax"))}</p></Card>
      </>
    );
  }
  if (!data) return null;
  const agreed = data.farmers.filter((f) => f.marketingOk === 1);
  const list = agreed.filter((f) => f.phone && (!village || f.village === village) && (!cat || data.bought.get(f.id)?.has(cat)));
  const textFor = (name: string) => `${msg.replace(/\{name\}/g, name).trim()}\n\n— ${shop.name}${shop.phone ? ` · ${shop.phone}` : ""}`;

  return (
    <>
      <PageTitle>{t("offers")}</PageTitle>
      <Card className="mb-4">
        <p className="mb-3 text-sm text-slate-600">{t("offersLead").replace("{n}", String(agreed.length)).replace("{all}", String(data.farmers.length))}</p>
        <Field label={t("offerMessage")}>
          <Textarea rows={4} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={t("offerPh")} />
        </Field>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t("village")}>
            <Select value={village} onChange={(e) => setVillage(e.target.value)}>
              <option value="">{t("all")}</option>
              {villages.map((v) => <option key={v}>{v}</option>)}
            </Select>
          </Field>
          <Field label={t("boughtLastYear")}>
            <Select value={cat} onChange={(e) => setCat(e.target.value as "" | Category)}>
              <option value="">{t("all")}</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{t(c)}</option>)}
            </Select>
          </Field>
        </div>
        <p className="mt-2 text-xs text-slate-500">{t("offerRule")}</p>
      </Card>

      <Card title={`${t("offerSendTo")} (${list.length})`}>
        {!msg.trim() ? (
          <Empty>{t("offerWriteFirst")}</Empty>
        ) : list.length === 0 ? (
          <Empty>{t("offerNobody")}</Empty>
        ) : (
          <div className="flex flex-col divide-y divide-slate-100">
            {list.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-semibold">{f.name}</div>
                  <div className="text-xs text-slate-500">{[f.village, f.phone].filter(Boolean).join(" · ")}</div>
                </div>
                {sent.has(f.id) ? (
                  <span className="text-sm font-semibold text-emerald-700">✓ {t("opened")}</span>
                ) : (
                  <a
                    href={whatsappLink(f.phone, textFor(f.name))}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => {
                      setSent((s) => new Set(s).add(f.id));
                      audit(ctx.shopId, ctx.user, "parties", f.id, "update", "offer opened in WhatsApp").catch(() => {});
                    }}
                  >
                    <Button>{t("sendOnWhatsapp")}</Button>
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
