"use client";

// Phone screens with their own header ("← New bill"), as in the redesign:
// a page calls useScreen({...}); the shell then shows that header on phones
// instead of the shop header and the section tabs.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface ScreenHead {
  title: string;
  sub?: string;
  back?: string; // where "←" goes ("" = browser back)
  right?: ReactNode;
}

// Two contexts: pages only use the setter, so a header change does not re-render the page (no loops).
const HeadCtx = createContext<ScreenHead | null>(null);
const SetCtx = createContext<(h: ScreenHead | null) => void>(() => {});

export function ScreenProvider({ children }: { children: ReactNode }) {
  const [head, set] = useState<ScreenHead | null>(null);
  return (
    <SetCtx.Provider value={set}>
      <HeadCtx.Provider value={head}>{children}</HeadCtx.Provider>
    </SetCtx.Provider>
  );
}

export function useScreenHead() {
  return useContext(HeadCtx);
}

/** Give this page a phone header. Pass the same values each render; they update when they change. */
export function useScreen(h: ScreenHead | null) {
  const set = useContext(SetCtx);
  const title = h?.title;
  const sub = h?.sub;
  const back = h?.back;
  const right = h?.right;
  useEffect(() => {
    set(title === undefined ? null : { title, sub, back, right });
  }, [set, title, sub, back, right]);
  useEffect(() => () => set(null), [set]);
}
