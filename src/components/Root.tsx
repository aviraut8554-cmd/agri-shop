"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AppProvider } from "./AppProvider";
import { Shell } from "./Shell";

/** Public pages (the farmer's payment page and the farmer app) open without login. */
export function Root({ children }: { children: ReactNode }) {
  const path = usePathname() || "/";
  if (path.startsWith("/pay") || path === "/k" || path.startsWith("/k/")) return <>{children}</>;
  return (
    <AppProvider>
      <Shell>{children}</Shell>
    </AppProvider>
  );
}
