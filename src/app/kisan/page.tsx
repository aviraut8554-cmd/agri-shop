"use client";

// Kisan app centre (PC): what farmers see in their app, what they sent, and their links.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { useApp } from "@/components/AppProvider";
import { KisanRequests, useKisanRequests } from "@/components/KisanRequests";
import { Badge, Button, Card, Empty, Field, Input, Modal, NumInput, PageTitle, Select, Table, Textarea } from "@/components/ui";
import { fmtDate, money } from "@/lib/calc";
import { audit, db, nowIso, stamp, today } from "@/lib/db";
import { farmerLink, iconKey, makeAppIcons, notifyFarmers, okLink, pushFarmerCount, recentRequests, resetFarmerLink, seenByParty, seenStats, setFarmerPin, shrinkImage, youtubeThumb, type FarmerRequest, type SeenStats, isToken } from "@/lib/kisan";
import { whatsappLink } from "@/lib/ops2";
import { planIncludes } from "@/lib/plans";
import type { KisanAppSettings, Lang, Party, Post, PostKind } from "@/lib/types";


export default function KisanCentre() {
  const { t, has, member, shop, ctx, online } = useApp();
  const [edit, setEdit] = useState<Post | "new" | "booking" | null>(null);
  const req = useKisanRequests();
  const [stats, setStats] = useState<SeenStats | null>(null);
  const linked = useLiveQuery(async () => {
    const farmers = (await db.parties.where("type").equals("farmer").toArray()).filter((p) => !p.deleted);
    return { links: farmers.filter((p) => p.portalToken).length, agreed: farmers.filter((p) => p.marketingOk === 1).length };
  }, []);
  useEffect(() => {
    if (!online || !has("kisanApp")) return;
    let live = true;
    seenStats(ctx.shopId).then((s) => live && setStats(s)).catch(() => {});
    return () => {
      live = false;
    };
  }, [online, ctx.shopId, has]);

  if (member.role === "staff") return <Card><p className="py-4 text-center text-slate-600">{t("ownerOnly")}</p></Card>;
  if (!has("kisanApp")) {
    return (
      <>
        <PageTitle>{t("kcTitle")}</PageTitle>
        <Card>
          <p className="py-4 text-center text-slate-600">
            {planIncludes(member.plan, "kisanApp") ? <>{t("featHint_kisanApp")} <Link className="font-semibold text-emerald-700 underline" href="/settings/?tab=features">{t("settings")}</Link></> : t("kcPlanOnly")}
          </p>
        </Card>
      </>
    );
  }
  return (
    <>
      <PageTitle action={member.role === "owner" ? <Button id="kc-add-top" onClick={() => setEdit("new")}>{t("kcAddPost")}</Button> : undefined}>{t("kcTitle")}</PageTitle>
      <p className="-mt-3 mb-4 text-sm text-slate-500">{t("kcLead")}</p>
      {!shop.upiId && <p className="mb-3 rounded-[12px] bg-amber-50 p-3 text-sm text-amber-800 ring-1 ring-amber-200">{t("kcUpiMissing")} <Link className="font-semibold underline" href="/settings/">{t("settings")}</Link></p>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat n={linked?.links} label={t("kcWithLink")} />
        <Stat n={stats?.opened} label={t("kcOpened")} />
        <Stat n={stats?.installed} label={t("kcInstalled")} />
        <Stat n={linked?.agreed} label={t("kcAgreedOffers")} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_370px]">
        <div className="flex min-w-0 flex-col gap-4">
          <RequestsTab req={req} />
          <PostsTab edit={edit} setEdit={setEdit} />
          <FarmersTab />
        </div>
        <div className="flex flex-col gap-4">
          <SettingsTab />
        </div>
      </div>
    </>
  );
}

function Stat({ n, label }: { n: number | undefined; label: string }) {
  return (
    <Card className="py-3">
      <div className="text-[26px] font-bold leading-tight">{n ?? "—"}</div>
      <div className="text-sm text-slate-500">{label}</div>
    </Card>
  );
}

/* ---------------- Requests ---------------- */

function RequestsTab({ req }: { req: ReturnType<typeof useKisanRequests> }) {
  const { t, ctx, online } = useApp();
  const [recent, setRecent] = useState<FarmerRequest[] | null>(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    recentRequests(ctx.shopId).then((r) => live && setRecent(r.filter((x) => !["new", "accepted", "ready"].includes(x.status) && !(x.kind === "order" && x.status === "received")))).catch(() => {});
    return () => {
      live = false;
    };
  }, [online, ctx.shopId, req.list]);
  if (!online) return <Card title={t("kcWaiting").replace("{n}", "…")}><p className="py-2 text-sm text-slate-600">{t("kcNeedNet")}</p></Card>;
  return (
    <Card title={t("kcWaiting").replace("{n}", String(req.list?.length ?? 0))}>
      {req.list ? <KisanRequests list={req.list} reload={req.reload} /> : <p className="text-sm text-slate-500">…</p>}
      {recent && recent.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-semibold text-slate-600">{t("kcRecent")} ({recent.length})</summary>
          <Table>
            <tbody>
              {recent.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{fmtDate(r.created_at.slice(0, 10))}</td>
                  <td>{r.party_name}</td>
                  <td>{r.kind === "payment" ? `${money(r.amount)} · ${r.ref}` : r.kind === "order" ? `${r.item}${r.amount > 0 ? ` · ${money(r.amount)}${isToken(r) ? ` (${t("opTokenTag")})` : ""}` : ""}` : `${r.item} × ${r.qty}`}</td>
                  <td><Badge tone={r.status === "received" || r.status === "done" ? "green" : ["rejected", "not_received", "cancelled", "expired"].includes(r.status) ? "red" : "blue"}>{statusLabel(t, r.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </Table>
        </details>
      )}
    </Card>
  );
}

function statusLabel(t: (k: string) => string, s: string): string {
  const m: Record<string, string> = { received: "kcReceived", not_received: "kcNotReceived", accepted: "kcAccept", ready: "kcReady", done: "kcPickedUp", rejected: "kcSayNo", cancelled: "ordCancelled", expired: "ordExpired", new: "kcWaiting" };
  return t(m[s] ?? s).replace(" ({n})", "");
}

/* ---------------- Posts ---------------- */

function postState(p: Post): "live" | "draft" | "stopped" | "scheduled" | "ended" {
  if (p.status !== "live") return p.status;
  const td = today();
  if (p.from && p.from > td) return "scheduled";
  if (p.till && p.till < td) return "ended";
  return "live";
}

function PostsTab({ edit, setEdit }: { edit: Post | "new" | "booking" | null; setEdit: (e: Post | "new" | "booking" | null) => void }) {
  const { t, member, ctx } = useApp();
  const posts = useLiveQuery(async () => (await db.posts.toArray()).filter((p) => !p.deleted).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), []);
  const owner = member.role === "owner";
  const setStatus = async (p: Post, status: Post["status"]) => {
    await db.posts.update(p.id, { status, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "posts", p.id, "update", `status ${status}`);
  };
  const remove = async (p: Post) => {
    if (!confirm(t("kcDeleteQ"))) return;
    await db.posts.update(p.id, { deleted: 1, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "posts", p.id, "delete", p.title);
  };
  return (
    <Card
      title={t("kcPosts")}
      action={owner ? (
        <div className="flex gap-2">
          <Button id="kc-add-booking" variant="secondary" onClick={() => setEdit("booking")}>{t("kcAddBooking")}</Button>
          <Button id="kc-add-post" variant="secondary" onClick={() => setEdit("new")}>{t("kcAddPostShort")}</Button>
        </div>
      ) : undefined}
    >
      {!owner && <p className="mb-2 text-sm text-slate-600">{t("kcOnlyOwner")}</p>}
      {!posts || posts.length === 0 ? (
        <Empty>{t("kcNoPosts")}</Empty>
      ) : (
        <Table>
          <thead>
            <tr><th>{t("kcItemCol")}</th><th>{t("kcShowsCol")}</th><th>{t("kcStatusCol")}</th><th></th></tr>
          </thead>
          <tbody>
            {posts.map((p) => {
              const st = postState(p);
              return (
                <tr key={p.id}>
                  <td><div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{t("pk_" + p.kind)}</div><div className="font-semibold">{p.title}</div></td>
                  <td className="whitespace-nowrap text-sm">{p.from ? fmtDate(p.from) : fmtDate(p.createdAt.slice(0, 10))} – {p.till ? fmtDate(p.till) : "…"}</td>
                  <td><Badge tone={st === "live" ? "green" : st === "scheduled" ? "blue" : "slate"}>{t("ps_" + st)}</Badge></td>
                  <td className="whitespace-nowrap text-right">
                    {owner && (
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" onClick={() => setEdit(p)}>{t("kcEdit")}</Button>
                        {p.status === "live" ? <Button variant="ghost" onClick={() => setStatus(p, "stopped")}>{t("kcStop")}</Button> : <Button variant="ghost" onClick={() => setStatus(p, "live")}>{t("kcShowAgain")}</Button>}
                        <Button variant="ghost" onClick={() => remove(p)}>×</Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {edit && <PostEditor start={edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

const KINDS: PostKind[] = ["banner", "offer", "video", "notice"];

function PostEditor({ start, onClose }: { start: Post | "new" | "booking"; onClose: () => void }) {
  const { t, ctx, shop } = useApp();
  const existing = typeof start === "object" ? start : null;
  const [kind, setKind] = useState<PostKind>(existing?.kind ?? (start === "booking" ? "booking" : "banner"));
  const [title, setTitle] = useState(existing?.title ?? "");
  const [body, setBody] = useState(existing?.body ?? "");
  const [image, setImage] = useState(existing?.image ?? "");
  const [link, setLink] = useState(existing?.link ?? "");
  const [from, setFrom] = useState(existing?.from ?? today());
  const [till, setTill] = useState(existing?.till ?? "");
  const [productId, setProductId] = useState(existing?.productId ?? "");
  const [itemName, setItemName] = useState(existing?.itemName ?? "");
  const [unitLabel, setUnitLabel] = useState(existing?.unitLabel ?? "");
  const [rate, setRate] = useState(existing?.rate ?? 0);
  const [maxQty, setMaxQty] = useState(existing?.maxQty ?? 0);
  const [advancePct, setAdvancePct] = useState(existing?.advancePct ?? shop.kisanApp?.advancePct ?? 10);
  const [pickupFrom, setPickupFrom] = useState(existing?.pickupFrom ?? "");
  const [notify, setNotify] = useState(existing ? !!existing.notify : true);
  const [err, setErr] = useState("");
  const agreed = useLiveQuery(async () => (await db.parties.where("type").equals("farmer").toArray()).filter((p) => !p.deleted && p.marketingOk === 1).length, []);
  const offersOn = shop.kisanApp?.notifyOffers !== false;
  const file = useRef<HTMLInputElement>(null);
  const products = useLiveQuery(async () => (await db.products.toArray()).filter((p) => !p.deleted && p.active !== 0).sort((a, b) => a.name.localeCompare(b.name)), []);
  const booking = kind === "booking";

  const pickProduct = (id: string) => {
    setProductId(id);
    const p = products?.find((x) => x.id === id);
    if (!p) return;
    setItemName(p.name);
    setUnitLabel(p.unit);
    setRate(p.saleRate || p.mrp);
    if (!title) setTitle(p.name);
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      setImage(await shrinkImage(f, 1200, 600, 180_000));
      setErr("");
    } catch (e) {
      setErr(t((e as Error).message === "errPictureBig" ? "errPictureBig" : "errPicture"));
    }
  };
  const save = async (status: Post["status"]) => {
    if (!title.trim()) return setErr(t("kcNeedTitle"));
    if (link.trim() && !okLink(link)) return setErr(t("kcLinkBad"));
    if (booking && !itemName.trim()) return setErr(t("kcItemName"));
    if (from && till && till < from) return setErr(t("errDates"));
    const rec: Omit<Post, keyof import("@/lib/types").SyncFields> = {
      kind, title: title.trim(), body: body.trim(), image, link: link.trim(), from, till, status, notify: notify && offersOn,
      ...(booking ? { productId, itemName: itemName.trim(), unitLabel: unitLabel.trim(), rate, maxQty, advancePct, pickupFrom } : {}),
    };
    let id = existing?.id ?? "";
    if (existing) {
      await db.posts.update(existing.id, { ...rec, updatedAt: nowIso() });
      await audit(ctx.shopId, ctx.user, "posts", existing.id, "update", rec.title);
    } else {
      const p = stamp(ctx.shopId, ctx.user, rec) as Post;
      id = p.id;
      await db.posts.add(p);
      await audit(ctx.shopId, ctx.user, "posts", p.id, "create", rec.title);
    }
    // The server sends it once per post, even if the post is saved again; it waits for "Show from".
    if (status === "live" && rec.notify && (!from || from <= today())) void notifyFarmers({ kind: "post", postId: id, shopId: ctx.shopId }).catch(() => undefined);
    onClose();
  };
  const preview: Post = { ...(existing ?? stamp(ctx.shopId, ctx.user, {})), kind, title, body, image, link, from, till, status: "live", itemName, rate, advancePct, maxQty } as Post;
  return (
    <Modal open onClose={onClose} title={booking ? t("kcAddBooking").replace("+ ", "") : t("kcAddPost").replace("+ ", "")} wide>
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="grid gap-3">
          {!booking && (
            <div className="flex flex-wrap gap-2">
              {KINDS.map((k) => (
                <button key={k} onClick={() => setKind(k)} className={`rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ${kind === k ? "bg-emerald-700 text-white ring-emerald-700" : "ring-slate-300"}`}>{t("pk_" + k)}</button>
              ))}
            </div>
          )}
          {booking && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("kcItem")}>
                <Select value={productId} onChange={(e) => pickProduct(e.target.value)}>
                  <option value="">—</option>
                  {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
              <Field label={t("kcItemName")}><Input value={itemName} onChange={(e) => setItemName(e.target.value)} /></Field>
              <Field label={t("kcUnit")}><Input value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)} /></Field>
              <Field label={t("kcRateToday")}><NumInput value={rate} onChange={setRate} /></Field>
              <Field label={t("kcMaxQty")}><NumInput value={maxQty} onChange={setMaxQty} /></Field>
              <Field label={t("kcAdvPct")}><NumInput value={advancePct} onChange={(n) => setAdvancePct(Math.max(0, Math.min(100, n)))} /></Field>
              <Field label={t("kcPickup")}><Input type="date" value={pickupFrom} onChange={(e) => setPickupFrom(e.target.value)} /></Field>
            </div>
          )}
          <Field label={t("kcTitleF")}><Input id="kc-post-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label={t("kcBody")}><Textarea rows={3} value={body} maxLength={500} onChange={(e) => setBody(e.target.value)} /></Field>
          {!booking && (
            <div>
              <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
              {image ? (
                <div className="relative overflow-hidden rounded-[14px] border border-slate-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt="" className="aspect-[2/1] w-full object-cover" />
                  <div className="absolute right-2 top-2 flex gap-1">
                    <Button variant="secondary" onClick={() => file.current?.click()}>{t("kcUploadPic")}</Button>
                    <Button variant="secondary" onClick={() => setImage("")}>{t("kcRemovePic")}</Button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  id="kc-drop"
                  onClick={() => file.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    upload(e.dataTransfer.files?.[0]);
                  }}
                  className="flex h-44 w-full flex-col items-center justify-center rounded-[14px] border-2 border-dashed border-emerald-300 bg-emerald-50 text-center"
                >
                  <span className="text-[15px] font-bold text-emerald-800">{t("kcDropPic")}</span>
                  <span className="text-xs text-slate-500">{t("kcPictureHint")}</span>
                </button>
              )}
            </div>
          )}
          <Field label={t("kcWhenTapped")}><Input value={link} placeholder="https://youtube.com/…" onChange={(e) => setLink(e.target.value)} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("kcShowFrom")}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label={booking ? t("kcLastDate") : t("kcShowTill")}><Input type="date" value={till} onChange={(e) => setTill(e.target.value)} /></Field>
          </div>
          <label className={`flex items-start gap-2 rounded-[12px] bg-slate-50 p-3 text-[15px] ${offersOn ? "" : "opacity-60"}`}>
            <input id="kc-notify" type="checkbox" className="mt-0.5 h-5 w-5 accent-emerald-700" checked={notify && offersOn} disabled={!offersOn} onChange={(e) => setNotify(e.target.checked)} />
            <span>
              {t("kcSendNotif").replace("{n}", String(agreed ?? 0))}
              <span className="block text-xs text-slate-500">{offersOn ? t("kcSendNotifOnce") : t("kcSendNotifOff")}</span>
            </span>
          </label>
          {err && <p className="text-sm text-red-600">{err}</p>}
          <div className="flex gap-2">
            <Button id="kc-publish" onClick={() => save("live")}>{t("kcPublish")}</Button>
            <Button variant="secondary" onClick={() => save("draft")}>{t("kcSaveDraft")}</Button>
          </div>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold uppercase text-slate-500">{t("kcPreview")}</div>
          <PhonePreview post={preview} />
        </div>
      </div>
    </Modal>
  );
}

function PhonePreview({ post }: { post: Post }) {
  const { t, shop } = useApp();
  const app = shop.kisanApp ?? {};
  const pic = post.image || (post.kind === "video" ? youtubeThumb(post.link) : "");
  return (
    <div className="overflow-hidden rounded-[28px] border-8 border-slate-800 bg-white">
      <div className="flex items-center gap-2 px-3 py-2 text-white" style={{ background: app.color || "#b45309" }}>
        {app.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={app.logo} alt="" className="h-7 w-7 rounded-lg bg-white object-cover" />
        ) : (
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20 text-sm font-bold">{(app.name || shop.name).slice(0, 1)}</div>
        )}
        <div className="truncate text-sm font-bold">{app.name || shop.name}</div>
      </div>
      <div className="p-3">
        <div className="overflow-hidden rounded-xl ring-1 ring-slate-200">
          {pic && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pic} alt="" className="aspect-[2/1] w-full object-cover" />
          )}
          <div className="p-3">
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-800">{t("pk_" + post.kind)}</span>
            <div className="mt-1 font-bold">{post.title || "…"}</div>
            {post.body && <p className="whitespace-pre-line text-xs text-slate-700">{post.body}</p>}
            {post.kind === "booking" && post.rate ? (
              <p className="mt-1 text-xs text-slate-600">{post.itemName} · {money(post.rate)} · {t("kcAdvPct")} {post.advancePct}%</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Farmers and links ---------------- */

function FarmersTab() {
  const { t, ctx, shop, online } = useApp();
  const [q, setQ] = useState("");
  const [seen, setSeen] = useState<Map<string, string>>(new Map());
  const [copied, setCopied] = useState("");
  const [shownPin, setShownPin] = useState<{ id: string; pin: string } | null>(null);
  const askPin = !!shop.kisanApp?.askPin;
  const farmers = useLiveQuery(async () => (await db.parties.where("type").equals("farmer").toArray()).filter((p) => !p.deleted).sort((a, b) => a.name.localeCompare(b.name)), []);
  useEffect(() => {
    if (!online) return;
    let live = true;
    seenByParty(ctx.shopId).then((m) => live && setSeen(m)).catch(() => {});
    return () => {
      live = false;
    };
  }, [online, ctx.shopId]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (farmers ?? []).filter((f) => !s || f.name.toLowerCase().includes(s) || f.village.toLowerCase().includes(s) || f.phone.includes(s));
  }, [farmers, q]);
  const message = (f: Party, link: string) => t("kcLinkMsg").replace("{name}", f.name).replace("{shop}", shop.kisanApp?.name || shop.name).replace("{link}", link);
  const send = async (f: Party) => {
    const w = window.open("", "_blank");
    const link = await farmerLink(f);
    const url = whatsappLink(f.phone, message(f, link));
    if (w) w.location.href = url;
    else window.location.assign(url);
  };
  const copy = async (f: Party) => {
    const link = await farmerLink(f);
    await navigator.clipboard?.writeText(link).catch(() => {});
    setCopied(f.id);
  };
  const makePin = async (f: Party) => {
    if (f.portalPin && !confirm(t("kcNewPinQ").replace("{name}", f.name))) return;
    const pin = await setFarmerPin(f);
    await audit(ctx.shopId, ctx.user, "parties", f.id, "update", "new Kisan app PIN");
    setShownPin({ id: f.id, pin });
  };
  const renew = async (f: Party) => {
    if (!confirm(t("kcNewLinkQ").replace("{name}", f.name))) return;
    await resetFarmerLink(f);
    await audit(ctx.shopId, ctx.user, "parties", f.id, "update", "new Kisan app link");
  };
  return (
    <Card title={t("kcFarmers")}>
      <p className="mb-3 text-sm text-slate-600">{t("kcFarmersLead")}</p>
      <Input className="mb-3 max-w-sm" placeholder={t("kcSearchFarmer")} value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length === 0 ? (
        <Empty>{t("noData")}</Empty>
      ) : (
        <Table>
          <tbody>
            {list.slice(0, 300).map((f) => {
              const last = seen.get(f.id);
              return (
                <tr key={f.id}>
                  <td><div className="font-semibold">{f.name}</div><div className="text-xs text-slate-500">{[f.village, f.phone].filter(Boolean).join(" · ")}</div></td>
                  <td className="text-sm text-slate-600">
                    {!f.portalToken ? t("kcNoLink") : last ? t("kcLastOpened").replace("{date}", fmtDate(last.slice(0, 10))) : t("kcNeverOpened")}
                    {askPin && <div className="text-xs">{shownPin?.id === f.id ? <b className="text-emerald-800">{t("kcPinShow").replace("{pin}", shownPin.pin).replace("{name}", f.name)}</b> : f.portalPin ? t("kcPinSet") : <span className="text-orange-700">{t("kcNoPin")}</span>}</div>}
                  </td>
                  <td className="whitespace-nowrap text-right">
                    <div className="flex justify-end gap-1">
                      {f.phone ? <Button variant="secondary" onClick={() => send(f)}>{t("kcSendLink")}</Button> : <span className="px-2 text-xs text-slate-400">{t("kcNoPhone")}</span>}
                      <Button variant="ghost" onClick={() => copy(f)}>{copied === f.id ? t("kcCopied") : t("kcCopyLink")}</Button>
                      {askPin && <Button variant="ghost" onClick={() => makePin(f)}>{f.portalPin ? t("kcNewPin") : t("kcSetPin")}</Button>}
                      {f.portalToken && <Button variant="ghost" onClick={() => renew(f)}>{t("kcNewLink")}</Button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

/* ---------------- App settings ---------------- */

/** Home screens cut long names: the first words that fit in 12 letters (same as the server). */
function shortFrom(name: string): string {
  if (name.length <= 12) return name;
  let out = "";
  for (const w of name.split(/\s+/)) {
    if ((out ? out.length + 1 : 0) + w.length > 12) break;
    out = out ? `${out} ${w}` : w;
  }
  return out || name.slice(0, 12);
}

const COLOURS = ["#b45309", "#047857", "#1d4ed8", "#7c3aed", "#be123c", "#0f766e"];

/** "7 AM", "7 PM" etc. for the send-hour picker. */
function hourLabel(h: number): string {
  const ampm = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${ampm}`;
}

function SettingsTab() {
  const { t, shop, member, ctx, online } = useApp();
  const owner = member.role === "owner";
  const [s, setS] = useState<KisanAppSettings>(() => ({ advancePct: 10, lang: "mr", ...(shop.kisanApp ?? {}) }));
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null);
  // Products are chosen on their own page (Online shop products).
  const inShop = useLiveQuery(async () => {
    const ids = shop.kisanApp?.stockIds ?? [];
    return (await db.products.bulkGet(ids)).filter((p) => !!p && !p.deleted && p.active !== 0).map((p) => p!);
  }, [shop.kisanApp?.stockIds]);
  const set = (patch: Partial<KisanAppSettings>) => {
    setS((x) => ({ ...x, ...patch }));
    setSaved(false);
  };
  const logo = async (f: File | undefined) => {
    if (!f) return;
    try {
      set({ logo: await shrinkImage(f, 256, 256, 40_000) });
      setErr("");
    } catch (e) {
      setErr(t((e as Error).message === "errPictureBig" ? "errPictureBig" : "errPicture"));
    }
  };
  const linked = useLiveQuery(async () => (await db.parties.where("type").equals("farmer").toArray()).filter((p) => !p.deleted && p.portalToken), []);
  const [pushN, setPushN] = useState<number | null>(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    pushFarmerCount(ctx.shopId).then((n) => live && setPushN(n)).catch(() => {});
    return () => {
      live = false;
    };
  }, [online, ctx.shopId]);
  const save = async () => {
    // Home-screen icons are made here from the logo (or the initials on the colour), so every phone gets the same.
    const icons = await makeAppIcons(s.name || shop.name, s.color || "", s.logo || undefined)
      .then((i) => ({ ...i, key: iconKey(s.name || shop.name, s.color || "", s.logo || "") }))
      .catch(() => undefined);
    const next: KisanAppSettings = { ...s, stockIds: (await db.shops.get(shop.id))?.kisanApp?.stockIds ?? [], shortName: (s.shortName ?? "").trim().slice(0, 12) || undefined, icons };
    setS(next);
    await db.shops.update(shop.id, { kisanApp: next, updatedAt: nowIso() });
    await audit(ctx.shopId, ctx.user, "shops", shop.id, "update", "Kisan app settings");
    setSaved(true);
  };
  const name = s.name || shop.name;
  return (
    <>
      <Card title={t("kcSettings")}>
        {!owner && <p className="mb-2 text-sm text-slate-600">{t("kcOnlyOwner")}</p>}
        <fieldset disabled={!owner} className="grid gap-3">
          <div className="flex items-center gap-3">
            {s.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.logo} alt="" className="h-14 w-14 rounded-[14px] object-cover ring-1 ring-slate-200" />
            ) : (
              <div className="flex h-14 w-14 items-center justify-center rounded-[14px] text-lg font-bold text-white" style={{ background: s.color || COLOURS[0] }}>
                {name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("")}
              </div>
            )}
            <p className="text-sm text-slate-500">{t("kcHomeNote")}</p>
          </div>
          <Field label={t("kcAppName")}><Input id="kc-app-name" value={s.name ?? ""} placeholder={shop.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label={t("kcShortName")}><Input id="kc-short-name" value={s.shortName ?? ""} placeholder={shortFrom(name)} maxLength={12} onChange={(e) => set({ shortName: e.target.value })} /></Field>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-600">{t("kcLogo")}</span>
            <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => logo(e.target.files?.[0])} />
            <div className="flex gap-1">
              {s.logo && <Button variant="ghost" onClick={() => set({ logo: "" })}>{t("kcRemovePic")}</Button>}
              <Button variant="secondary" onClick={() => file.current?.click()}>{t("kcUploadLogo")}</Button>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-slate-600">{t("kcColor")}</span>
            <div className="flex flex-wrap items-center gap-2">
              {COLOURS.map((c) => (
                <button key={c} type="button" aria-label={c} onClick={() => set({ color: c })} className={`h-8 w-8 rounded-full ring-2 ring-offset-2 ${(s.color || COLOURS[0]) === c ? "ring-slate-900" : "ring-transparent"}`} style={{ background: c }} />
              ))}
            </div>
          </div>
          <Field label={t("kcFirstLang")}>
            <Select value={s.lang ?? "mr"} onChange={(e) => set({ lang: e.target.value as Lang })}>
              <option value="mr">मराठी</option>
              <option value="hi">हिंदी</option>
              <option value="en">English</option>
            </Select>
          </Field>
        </fieldset>
      </Card>
      <Card title={t("kcLoginTitle")}>
        <fieldset disabled={!owner} className="grid gap-3">
          <div className="text-[15px]">
            <div className="font-semibold">✓ {t("kcLoginLink")}</div>
            <div className="text-xs text-slate-500">{t("kcLoginLinkHint")}</div>
          </div>
          <label className="flex items-start justify-between gap-3 text-[15px]">
            <span>
              <span className="font-semibold">{t("kcAskPin")}</span>
              <span className="block text-xs text-slate-500">{t("kcAskPinHint")}</span>
            </span>
            <input id="kc-ask-pin" type="checkbox" className="mt-0.5 h-5 w-5 accent-emerald-700" checked={!!s.askPin} onChange={(e) => set({ askPin: e.target.checked })} />
          </label>
          {s.askPin && (linked ?? []).some((p) => !p.portalPin) && (
            <p className="rounded-[10px] bg-amber-50 p-2 text-sm text-amber-900">{t("kcPinMissing").replace("{n}", String((linked ?? []).filter((p) => !p.portalPin).length))}</p>
          )}
        </fieldset>
      </Card>
      <Card title={t("kcNotifyTitle")}>
        <fieldset disabled={!owner} className="grid gap-3">
          {pushN !== null && <p className="text-sm text-slate-600">{t("kcNotifyCount").replace("{n}", String(pushN)).replace("{m}", String((linked ?? []).length))}</p>}
          {(
            [
              ["notifyBill", "kcNotifyBill", "kcNotifyBillHint"],
              ["notifyReceipt", "kcNotifyReceipt", "kcNotifyReceiptHint"],
              ["notifyDue", "kcNotifyDue", "kcNotifyDueHint"],
              ["notifyPlan", "kcNotifyPlan", "kcNotifyPlanHint"],
              ["notifyPromise", "kcNotifyPromise", "kcNotifyPromiseHint"],
              ["notifyRequests", "kcNotifyReq", "kcNotifyReqHint"],
              ["notifyOffers", "kcNotifyOffers", "kcNotifyOffersHint"],
            ] as const
          ).map(([key, label, hint]) => (
            <label key={key} className="flex items-start justify-between gap-3 text-[15px]">
              <span>
                <span className="font-semibold">{t(label)}</span>
                <span className="block text-xs text-slate-500">{t(hint)}</span>
              </span>
              <input id={`kc-${key}`} type="checkbox" className="mt-0.5 h-5 w-5 accent-emerald-700" checked={s[key] !== false} onChange={(e) => set({ [key]: e.target.checked })} />
            </label>
          ))}
          {/* Off by default. */}
          <label className="flex items-start justify-between gap-3 text-[15px]">
            <span>
              <span className="font-semibold">{t("kcNotifyHarvest")}</span>
              <span className="block text-xs text-slate-500">{t("kcNotifyHarvestHint")}</span>
            </span>
            <input id="kc-notifyHarvest" type="checkbox" className="mt-0.5 h-5 w-5 accent-emerald-700" checked={s.notifyHarvest === true} onChange={(e) => set({ notifyHarvest: e.target.checked })} />
          </label>
          <Field label={t("kcNotifyHour")}>
            <Select id="kc-notify-hour" value={String(Number.isInteger(s.notifyHour) ? s.notifyHour : 19)} onChange={(e) => set({ notifyHour: Number(e.target.value) })}>
              {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                <option key={h} value={h}>{hourLabel(h)}</option>
              ))}
            </Select>
          </Field>
          <p className="text-xs text-slate-500">{t("kcNotifyTimeHint")}</p>
          <p className="text-xs text-slate-500">{t("kcNotifyWa")}</p>
        </fieldset>
      </Card>
      <Card title={t("kcWhatSee")}>
        <fieldset disabled={!owner} className="grid gap-3">
          <label className="flex items-start justify-between gap-3 text-[15px]">
            <span>
              <span className="font-semibold">{t("kcTakeOrders")}</span>
              <span className="block text-xs text-slate-500">{t("kcTakeOrdersHint")}</span>
            </span>
            <input id="kc-take-orders" type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" checked={!!s.takeOrders} onChange={(e) => set({ takeOrders: e.target.checked })} />
          </label>
          {s.takeOrders && !shop.upiId?.trim() && <p className="rounded-[10px] bg-amber-50 p-2 text-sm text-amber-900">{t("kcOrderUpi")}</p>}
          {s.takeOrders && !!shop.upiId?.trim() && (
            <div className="rounded-[12px] border border-slate-200 p-3">
              <label className="flex items-start justify-between gap-3 text-[15px]">
                <span>
                  <span className="font-semibold">{t("kcToken")}</span>
                  <span className="block text-xs text-slate-500">{t("kcTokenHint")}</span>
                </span>
                <input id="kc-token" type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-700" checked={!!s.tokenPct} onChange={(e) => set({ tokenPct: e.target.checked ? 20 : 0 })} />
              </label>
              {!!s.tokenPct && (
                <div className="mt-2 max-w-[12rem]">
                  <Field label={t("kcTokenPct")}><NumInput value={s.tokenPct} onChange={(n) => set({ tokenPct: Math.max(1, Math.min(90, Math.round(n))) })} /></Field>
                </div>
              )}
            </div>
          )}
          {!s.takeOrders && (
            <>
              <label className="flex items-center justify-between gap-2 text-[15px]">{t("kcSeeStock")}<input id="kc-show-stock" type="checkbox" className="h-5 w-5 accent-emerald-700" checked={!!s.showStock} onChange={(e) => set({ showStock: e.target.checked })} /></label>
              <label className="flex items-center justify-between gap-2 text-[15px]">{t("kcSeeRates")}<input type="checkbox" className="h-5 w-5 accent-emerald-700" checked={!!s.showRates} disabled={!s.showStock} onChange={(e) => set({ showRates: e.target.checked })} /></label>
            </>
          )}
          {(s.showStock || s.takeOrders) && (
            <div className="rounded-[12px] border border-slate-200 p-3 text-[15px]">
              <div className="font-semibold">{t("osCount").replace("{n}", String(inShop?.length ?? 0))}</div>
              {inShop && inShop.length === 0 && s.takeOrders && <p className="mt-1 text-sm text-amber-900">{t("kcOrdersNoItems")}</p>}
              {!!inShop?.length && inShop.some((p) => !(p.saleRate || p.mrp)) && <p className="mt-0.5 text-sm text-amber-900">{t("osMissing").replace("{n}", String(inShop.filter((p) => !(p.saleRate || p.mrp)).length))}</p>}
              <Link id="kc-open-products" href="/kisan/products/" className="mt-1.5 inline-block font-semibold text-emerald-800 underline">{t("osOpen")}</Link>
            </div>
          )}
          <Field label={t("kcTimings")}><Textarea rows={2} value={s.timings ?? ""} maxLength={200} placeholder="8 am – 8 pm · Sunday closed" onChange={(e) => set({ timings: e.target.value })} /></Field>
          <Field label={t("kcDefaultAdv")}><NumInput value={s.advancePct ?? 10} onChange={(n) => set({ advancePct: Math.max(0, Math.min(100, n)) })} /></Field>
          <p className="text-xs text-slate-500">{t("kcAboutAlways")}</p>
          {err && <p className="text-sm text-red-600">{err}</p>}
          <div className="flex items-center gap-3">
            <Button id="kc-save-settings" onClick={save}>{t("save")}</Button>
            {saved && <span className="text-sm text-emerald-700">✓ {t("kcSaved")}</span>}
          </div>
        </fieldset>
      </Card>
    </>
  );
}
