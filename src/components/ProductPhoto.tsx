"use client";

// A product's photo for the Kisan app: tap to take one (phone camera or gallery) or choose a file (PC).
import { useRef, useState } from "react";
import { useApp } from "./AppProvider";
import { Icon } from "./icons";
import { audit } from "@/lib/db";
import { photoUrl, removePhoto, savePhoto } from "@/lib/kisan";
import type { Product } from "@/lib/types";

export function ProductPhoto({ product, size = 56, withLinks = false }: { product: Product; size?: number; withLinks?: boolean }) {
  const { t, ctx, online, can } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = t("osTakePhoto").replace("{name}", product.name);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      await savePhoto(product, f);
      await audit(ctx.shopId, ctx.user, "products", product.id, "update", `${product.name}: photo`);
    } catch (e) {
      const m = (e as Error).message;
      alert(t(m === "errPicture" || m === "errPictureBig" ? m : "osPhotoFail"));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  const open = () => (online ? file.current?.click() : alert(t("osPhotoNet")));
  const remove = async () => {
    if (!confirm(t("osRemovePhotoQ").replace("{name}", product.name))) return;
    await removePhoto(product);
    await audit(ctx.shopId, ctx.user, "products", product.id, "update", `${product.name}: photo removed`);
  };
  const editable = can("prices");
  return (
    <span className="flex items-center gap-3">
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      <button
        type="button"
        aria-label={label}
        title={t(product.photo ? "osChangePhoto" : "osAddPhoto")}
        disabled={busy || !editable}
        onClick={open}
        style={{ width: size, height: size }}
        className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-[10px] text-center text-[11px] font-semibold leading-tight ${product.photo ? "border border-slate-200 bg-white" : "border-[1.5px] border-dashed border-slate-400 bg-white text-slate-600 hover:border-emerald-700"}`}
      >
        {product.photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl(product.photo, "s")} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain" />
        ) : (
          !busy && (size < 50 ? <Icon name="camera" size={20} /> : t("osAddPhoto"))
        )}
        {busy && <span className="absolute inset-0 flex items-center justify-center bg-white/85 text-slate-700">…</span>}
      </button>
      {withLinks && editable && (
        <span className="flex flex-col items-start">
          <button type="button" disabled={busy} onClick={open} className="min-h-[32px] text-sm font-semibold text-emerald-800">{busy ? t("osSaving") : t(product.photo ? "osChangePhoto" : "osAddPhoto")}</button>
          {product.photo && <button type="button" disabled={busy} onClick={remove} className="min-h-[32px] text-sm text-slate-600">{t("osRemovePhoto")}</button>}
        </span>
      )}
    </span>
  );
}
