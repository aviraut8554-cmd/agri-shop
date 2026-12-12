"use client";

import { useState } from "react";
import * as XLSX from "xlsx";
import { useApp } from "./AppProvider";
import { Button } from "./ui";
import { elementToPdf, shareOrDownload } from "@/lib/pdf";

/** Excel + PDF buttons for any report. `targetId` is the element printed to PDF. */
export function ExportBar({
  targetId,
  fileName,
  sheets,
}: {
  targetId: string;
  fileName: string;
  sheets?: () => Record<string, Record<string, unknown>[]> | Promise<Record<string, Record<string, unknown>[]>>;
}) {
  const { t, shop } = useApp();
  const [busy, setBusy] = useState(false);
  const excel = async () => {
    if (!sheets) return;
    const wb = XLSX.utils.book_new();
    const data = await sheets();
    for (const [name, rows] of Object.entries(data)) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ "": "" }]), name.slice(0, 31));
    }
    XLSX.writeFile(wb, `${fileName}.xlsx`);
  };
  const pdf = async () => {
    const el = document.getElementById(targetId);
    if (!el) return;
    setBusy(true);
    try {
      document.body.classList.add("pdf-capture");
      const blob = await elementToPdf(el, { widthMm: 210 });
      await shareOrDownload(blob, `${fileName}.pdf`, shop.name);
    } finally {
      document.body.classList.remove("pdf-capture");
      setBusy(false);
    }
  };
  return (
    <div className="flex gap-2 print:hidden" data-noprint>
      {sheets && <Button variant="secondary" className="ph-hide" onClick={excel}>{t("exportExcel")}</Button>}
      <Button variant="secondary" onClick={pdf} disabled={busy}>{busy ? "…" : "PDF"}</Button>
    </div>
  );
}
