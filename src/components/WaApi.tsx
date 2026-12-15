"use client";

import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { Button, Card, Field, Input, NumInput, Select } from "@/components/ui";
import { supa } from "@/lib/cloud";
import { fmtDate } from "@/lib/calc";

/** One farmer to remind: what the template says. */
export interface WaItem {
  partyId: string;
  amount: number;
  days: number;
}

interface Status { mode: "platform" | "own"; cap: number; sentToday: number; platformReady: boolean; ownReady: boolean; ready: boolean; via: string }
interface Settings { mode: "platform" | "own"; daily_cap: number; own_phone_id: string; own_template: string; own_lang: string; own_token_set: boolean }
interface LogRow { sent_at: string; phone: string; status: string; error: string; via: string; amount: number }

/** The text to have approved in Meta as a "Utility" template, with 4 values. */
export const WA_TEMPLATE: Record<string, string> = {
  hi: "नमस्ते {{1}}, {{2}} के खाते में आपका {{3}} उधार बाकी है। कृपया जल्दी भुगतान करें। UPI/फ़ोन: {{4}}",
  mr: "नमस्कार {{1}}, {{2}} यांच्या खात्यात तुमची {{3}} उधारी बाकी आहे. कृपया लवकर भरणा करा. UPI/फोन: {{4}}",
  en: "Hello {{1}}, {{3}} is due on your account at {{2}}. Please pay soon. UPI/phone: {{4}}",
};

async function call(body: Record<string, unknown>) {
  const { data, error } = await supa().functions.invoke("wa-remind", { body });
  if (error) {
    // The function answers with a JSON error code; show that, not a generic message.
    let code = "waNetwork";
    try {
      const j = await (error as { context?: Response }).context?.json();
      if (j?.error) code = String(j.error);
    } catch {
      /* not JSON */
    }
    throw new Error(code);
  }
  return data as Record<string, unknown>;
}

/** WhatsApp Business API reminders (Pro Max, owner). Sends the list the page already picked. */
export function WaApiCard({ items, onSent }: { items: WaItem[]; onSent: (partyIds: string[]) => Promise<void> }) {
  const { t, ctx, member } = useApp();
  const [status, setStatus] = useState<Status | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [log, setLog] = useState<LogRow[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ mode: "platform" as "platform" | "own", cap: 25, phoneId: "", template: "", lang: "hi", token: "" });
  const [testPhone, setTestPhone] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [st, s, l] = await Promise.all([
        call({ mode: "status", shopId: ctx.shopId }),
        supa().from("wa_settings").select("mode,daily_cap,own_phone_id,own_template,own_lang,own_token_set").eq("shop_id", ctx.shopId).maybeSingle(),
        supa().from("wa_log").select("sent_at,phone,status,error,via,amount").eq("shop_id", ctx.shopId).order("sent_at", { ascending: false }).limit(10),
      ]);
      setStatus(st as unknown as Status);
      const se = (s.data ?? { mode: "platform", daily_cap: 25, own_phone_id: "", own_template: "", own_lang: "hi", own_token_set: false }) as Settings;
      setSettings(se);
      setForm({ mode: se.mode, cap: se.daily_cap, phoneId: se.own_phone_id, template: se.own_template, lang: se.own_lang, token: "" });
      setLog((l.data ?? []) as LogRow[]);
      setErr("");
    } catch (e) {
      setErr(t("wa_" + (e as Error).message));
    }
  }, [ctx.shopId, t]);

  useEffect(() => {
    if (member.role !== "owner" || !navigator.onLine) return;
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load, member.role]);

  if (member.role !== "owner") return null;

  const room = status ? Math.max(0, status.cap - status.sentToday) : 0;
  const toSend = items.slice(0, room);

  const send = async () => {
    if (!toSend.length || !confirm(t("waSendQ").replace("{n}", String(toSend.length)))) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const r = await call({ mode: "send", shopId: ctx.shopId, items: toSend });
      const results = (r.results ?? []) as { partyId: string; ok: boolean; error: string }[];
      const ok = results.filter((x) => x.ok).map((x) => x.partyId);
      await onSent(ok);
      const failed = results.filter((x) => !x.ok);
      setMsg(t("waSent").replace("{ok}", String(ok.length)).replace("{bad}", String(failed.length)) + (failed[0] ? ` — ${failed[0].error}` : ""));
      await load();
    } catch (e) {
      setErr(t("wa_" + (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      const { error } = await supa().rpc("wa_save", { p_shop: ctx.shopId, p_mode: form.mode, p_cap: form.cap, p_phone_id: form.phoneId, p_template: form.template, p_lang: form.lang, p_token: form.token });
      if (error) throw error;
      setMsg(t("waSaved"));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await call({ mode: "test", shopId: ctx.shopId, phone: testPhone });
      if (r.ok) setMsg(t("waTestOk"));
      else setErr(`${t("waTestFail")} ${String(r.error ?? "")}`);
      await load();
    } catch (e) {
      setErr(t("wa_" + (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const readyText = !status
    ? "…"
    : status.ready
      ? t(status.via === "own" ? "waReadyOwn" : "waReadyPlatform")
      : t(status.mode === "own" ? "waNotReadyOwn" : "waNotReadyPlatform");

  return (
    <Card title={t("waTitle")} className="mb-4" action={<button type="button" className="text-sm font-semibold text-emerald-800 underline" onClick={() => setOpen(!open)}>{open ? t("waHide") : t("waSettings")}</button>}>
      <p id="wa-status" className={`text-sm ${status?.ready ? "text-emerald-800" : "text-amber-800"}`}>{readyText}</p>
      {status && (
        <p className="mt-1 text-xs text-slate-500">{t("waToday").replace("{sent}", String(status.sentToday)).replace("{cap}", String(status.cap))}</p>
      )}
      {status?.ready && (
        <Button id="wa-send" className="mt-3" disabled={busy || toSend.length === 0} onClick={send}>
          {toSend.length ? t("waSendBtn").replace("{n}", String(toSend.length)) : t("waNothing")}
        </Button>
      )}
      {msg && <p className="mt-2 text-sm text-emerald-800">{msg}</p>}
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}

      {open && settings && (
        <div className="mt-4 grid gap-3 border-t border-slate-200 pt-4">
          <Field label={t("waMode")}>
            <Select id="wa-mode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as "platform" | "own" })}>
              <option value="platform">{t("waModePlatform")}</option>
              <option value="own">{t("waModeOwn")}</option>
            </Select>
          </Field>
          <p className="text-xs text-slate-500">{form.mode === "platform" ? t("waModePlatformHint") : t("waModeOwnHint")}</p>
          <Field label={t("waCap")}><NumInput value={form.cap} onChange={(n) => setForm({ ...form, cap: Math.max(1, Math.min(300, Math.round(n) || 25)) })} /></Field>
          {form.mode === "own" && (
            <>
              <Field label={t("waPhoneId")}><Input value={form.phoneId} onChange={(e) => setForm({ ...form, phoneId: e.target.value })} /></Field>
              <Field label={t("waToken")}>
                <Input type="password" autoComplete="off" value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder={settings.own_token_set ? t("waTokenSaved") : ""} />
              </Field>
              <Field label={t("waTemplate")}><Input value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })} placeholder="udhaar_reminder" /></Field>
              <Field label={t("waLang")}>
                <Select value={form.lang} onChange={(e) => setForm({ ...form, lang: e.target.value })}>
                  <option value="hi">हिंदी (hi)</option>
                  <option value="mr">मराठी (mr)</option>
                  <option value="en">English (en)</option>
                </Select>
              </Field>
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                <div className="mb-1 font-semibold">{t("waTemplateText")}</div>
                <div className="whitespace-pre-wrap">{WA_TEMPLATE[form.lang] ?? WA_TEMPLATE.hi}</div>
                <div className="mt-1 text-slate-500">{t("waTemplateVars")}</div>
              </div>
            </>
          )}
          <div><Button disabled={busy} onClick={save}>{t("save")}</Button></div>
          {status?.ready && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("waTestPhone")}><Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} inputMode="tel" placeholder="98xxxxxxxx" /></Field>
              <Button variant="secondary" disabled={busy || !testPhone} onClick={test}>{t("waTestBtn")}</Button>
            </div>
          )}
          {log.length > 0 && (
            <div>
              <div className="mb-1 text-sm font-semibold">{t("waLog")}</div>
              <div className="divide-y divide-slate-100 text-xs">
                {log.map((l, i) => (
                  <div key={i} className="flex flex-wrap justify-between gap-2 py-1.5">
                    <span>{fmtDate(l.sent_at.slice(0, 10))} {l.sent_at.slice(11, 16)} · ••{l.phone.slice(-4)}</span>
                    <span className={l.status === "failed" ? "text-red-700" : "text-emerald-700"}>{l.status}{l.error ? `: ${l.error}` : ""}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
