"use client";

import { useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { allRows, db, stamp } from "@/lib/db";
import { stockByProduct } from "@/lib/ops";
import { matchScore } from "@/lib/search";
import type { Party, PartyType, Product } from "@/lib/types";
import { useApp } from "./AppProvider";
import { Button, Field, Input, Modal, cx } from "./ui";


export function ProductSearch({ onPick, autoFocus, inputId = "item-search" }: { onPick: (p: Product) => void; autoFocus?: boolean; inputId?: string }) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const products = useLiveQuery(() => allRows(db.products), []);
  const stock = useLiveQuery(() => stockByProduct(), []);
  const list = useMemo(
    () =>
      (products ?? [])
        .filter((p) => p.active && !p.deleted)
        .map((p) => ({ p, score: p.code && p.code === q.trim() ? 3 : matchScore(q, [p.name, p.nameLocal, p.code, p.technical, p.company]) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 30)
        .map((x) => x.p),
    [products, q],
  );
  const pick = (p: Product) => {
    onPick(p);
    setQ("");
    setHi(0);
    ref.current?.focus();
  };
  return (
    <div className="relative">
      <Input
        ref={ref}
        id={inputId}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={t("searchItem")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setHi(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setQ("");
          else if (e.key === "ArrowDown") setHi((h) => Math.min(h + 1, list.length - 1));
          else if (e.key === "ArrowUp") setHi((h) => Math.max(h - 1, 0));
          else if (e.key === "Enter" && list[hi]) {
            e.preventDefault();
            pick(list[hi]);
          }
        }}
      />
      {q && (
        <ul className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {list.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{t("noData")}</li>}
          {list.map((p, i) => {
            const s = stock?.get(p.id) ?? 0;
            return (
              <li key={p.id}>
                <button
                  className={cx("flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm", i === hi ? "bg-emerald-50" : "hover:bg-slate-50")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(p)}
                >
                  <span>
                    <span className="font-medium">{p.name}</span>
                    {p.nameLocal && <span className="text-slate-500"> · {p.nameLocal}</span>}
                    <span className="block text-xs text-slate-500">
                      {[p.company, p.technical, p.packSize].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className={cx("whitespace-nowrap text-xs", s <= 0 ? "text-red-600" : "text-slate-600")}>
                    {s} {p.unit} · ₹{p.saleRate}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function PartySearch({
  type,
  value,
  onPick,
  allowNone,
}: {
  type: PartyType;
  value: Party | null;
  onPick: (p: Party | null) => void;
  allowNone?: boolean;
}) {
  const { t } = useApp();
  const [q, setQ] = useState("");
  const [focus, setFocus] = useState(false);
  const [adding, setAdding] = useState(false);
  const parties = useLiveQuery(() => db.parties.where("type").equals(type).toArray(), [type]);
  const list = useMemo(
    () =>
      (parties ?? [])
        .filter((p) => !p.deleted)
        .map((p) => ({ p, score: matchScore(q, [p.name, p.nameLocal, p.village], p.phone) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 30)
        .map((x) => x.p),
    [parties, q],
  );
  if (value) {
    return (
      <div className="flex min-h-[44px] items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2">
        <div className="text-sm">
          <div className="font-semibold">{value.name}</div>
          <div className="text-xs text-slate-600">{[value.village, value.phone].filter(Boolean).join(" · ")}</div>
        </div>
        <button className="text-sm text-emerald-800 underline" onClick={() => onPick(null)}>
          {t("edit")}
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Input
        id="party-search"
        autoComplete="off"
        placeholder={`${t(type === "farmer" ? "selectFarmer" : "selectSupplier")}${allowNone ? ` (${t("walkIn")})` : ""}`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
      />
      {focus && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          <li>
            <button className="w-full px-3 py-2 text-left text-sm font-semibold text-emerald-800 hover:bg-emerald-50" onMouseDown={(e) => e.preventDefault()} onClick={() => setAdding(true)}>
              + {t("add")} {q && `“${q}”`}
            </button>
          </li>
          {list.map((p) => (
            <li key={p.id}>
              <button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(p); setQ(""); }}>
                <span className="font-medium">{p.name}</span>
                <span className="text-slate-500"> · {[p.village, p.phone].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <QuickParty
        open={adding}
        type={type}
        initialName={q}
        onClose={() => setAdding(false)}
        onSaved={(p) => {
          setAdding(false);
          setQ("");
          onPick(p);
        }}
      />
    </div>
  );
}

function QuickParty({ open, type, initialName, onClose, onSaved }: { open: boolean; type: PartyType; initialName: string; onClose: () => void; onSaved: (p: Party) => void }) {
  const { t, ctx, shop } = useApp();
  const [f, setF] = useState({ name: "", phone: "", village: "" });
  const save = async () => {
    const name = (f.name || initialName).trim();
    if (!name) return;
    const p = stamp(ctx.shopId, ctx.user, {
      type,
      name,
      nameLocal: "",
      village: f.village.trim(),
      phone: f.phone.trim(),
      gstin: "",
      state: shop.state,
      creditLimit: 0,
      creditDays: type === "supplier" ? 30 : 0,
      openingBalance: 0,
      companies: "",
      notes: "",
    });
    await db.parties.add(p);
    setF({ name: "", phone: "", village: "" });
    onSaved(p);
  };
  return (
    <Modal open={open} onClose={onClose} title={`${t("add")} ${t(type === "farmer" ? "farmers" : "suppliers")}`}>
      <div className="grid gap-3">
        <Field label={t("name")}><Input autoFocus defaultValue={initialName} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t("phone")}><Input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t("village")}><Input value={f.village} onChange={(e) => setF({ ...f, village: e.target.value })} /></Field>
        <Button onClick={save}>{t("save")}</Button>
      </div>
    </Modal>
  );
}
