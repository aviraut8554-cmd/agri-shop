"use client";

import { Suspense, type ReactNode } from "react";

/** Pages that read search params must sit inside Suspense in a static export. */
export function Suspended({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="p-6 text-slate-500">…</div>}>{children}</Suspense>;
}
