"use client";

/** Turn an on-screen element into a PDF and share it (WhatsApp etc.) or
 * download it. The element is rendered as an image, so Hindi and Marathi
 * text looks exactly as on screen. */
export async function elementToPdf(el: HTMLElement, opts: { widthMm: number; singlePage?: boolean }): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  // Render A4 content at a fixed desktop width so wide tables are not cut on phones.
  const fixedWidth = opts.singlePage ? 0 : 760;
  const canvas = await html2canvas(el, {
    scale: 2,
    backgroundColor: "#ffffff",
    useCORS: true,
    ignoreElements: (node) => node instanceof HTMLElement && node.hasAttribute("data-noprint"),
    windowWidth: fixedWidth ? Math.max(window.innerWidth, 900) : undefined,
    onclone: (doc) => {
      const c = el.id ? doc.getElementById(el.id) : null;
      if (!c || !fixedWidth) return;
      c.style.width = `${fixedWidth}px`;
      c.querySelectorAll<HTMLElement>(".overflow-x-auto").forEach((x) => (x.style.overflow = "visible"));
    },
  });
  const w = opts.widthMm;
  const fullH = (canvas.height * w) / canvas.width;
  if (opts.singlePage) {
    const pdf = new jsPDF({ unit: "mm", format: [w, Math.max(fullH, 20)], orientation: fullH > w ? "portrait" : "landscape" });
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, w, fullH);
    return pdf.output("blob");
  }
  // A4 pages: slice the canvas into page-height pieces.
  const margin = 8;
  const pageW = 210;
  const pageH = 297;
  const contentW = pageW - margin * 2;
  const pxPerMm = canvas.width / contentW;
  const pageHpx = Math.floor((pageH - margin * 2) * pxPerMm);
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  for (let y = 0, page = 0; y < canvas.height; y += pageHpx, page++) {
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = Math.min(pageHpx, canvas.height - y);
    slice.getContext("2d")!.drawImage(canvas, 0, y, canvas.width, slice.height, 0, 0, canvas.width, slice.height);
    if (page > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, contentW, slice.height / pxPerMm);
  }
  return pdf.output("blob");
}

export async function shareOrDownload(blob: Blob, fileName: string, text: string): Promise<void> {
  const file = new File([blob], fileName, { type: "application/pdf" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName, text });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
