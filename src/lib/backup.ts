"use client";

import { SYNC_TABLES, db, getSetting, nowIso, setSetting, today } from "./db";
import { supa } from "./cloud";

export const BACKUP_TABLES = [...SYNC_TABLES, "users", "settings"] as const;
const KEEP = 30;

/** Whole shop as one JSON text (same format as the manual backup file). */
export async function snapshot(): Promise<string> {
  const data: Record<string, unknown[]> = {};
  for (const n of BACKUP_TABLES) data[n] = await db.table(n).toArray();
  return JSON.stringify({ app: "krishi-shop", version: 2, at: nowIso(), data });
}

function download(text: string, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export async function exportAllData(shopName: string) {
  const safe = shopName.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "shop";
  download(await snapshot(), `${safe} backup ${today()}.json`);
  await setSetting("lastBackup", nowIso());
}

/** Once a day (owner, online): upload a copy to private cloud storage; keep the last 30. */
export async function dailyCloudBackup(shopId: string, force = false): Promise<boolean> {
  const td = today();
  if (!force && (await getSetting(`cloudBackup:${shopId}`)) === td) return false;
  const body = new Blob([await snapshot()], { type: "application/json" });
  const { error } = await supa().storage.from("backups").upload(`${shopId}/${td}.json`, body, { upsert: true, contentType: "application/json" });
  if (error) throw error;
  await setSetting(`cloudBackup:${shopId}`, td);
  const list = await listCloudBackups(shopId);
  const old = list.slice(KEEP).map((f) => `${shopId}/${f.name}`);
  if (old.length) await supa().storage.from("backups").remove(old);
  return true;
}

export async function listCloudBackups(shopId: string): Promise<{ name: string; size: number }[]> {
  const { data, error } = await supa().storage.from("backups").list(shopId, { limit: 100, sortBy: { column: "name", order: "desc" } });
  if (error) throw error;
  return (data ?? []).filter((f) => f.name.endsWith(".json")).map((f) => ({ name: f.name, size: Number((f.metadata as { size?: number } | null)?.size ?? 0) }));
}

export async function downloadCloudBackup(shopId: string, name: string) {
  const { data, error } = await supa().storage.from("backups").download(`${shopId}/${name}`);
  if (error) throw error;
  download(await data.text(), name);
}

/** Replace all local data with a backup file's content (it then syncs up). */
export async function restoreBackup(text: string): Promise<boolean> {
  const json = JSON.parse(text);
  if (json.app !== "krishi-shop") return false;
  const tables = BACKUP_TABLES.filter((n) => n !== "settings" || json.data.settings);
  await db.transaction("rw", tables.map((n) => db.table(n)), async () => {
    for (const n of tables) {
      if (!json.data[n]) continue;
      await db.table(n).clear();
      if (json.data[n].length) await db.table(n).bulkAdd(json.data[n]);
    }
  });
  return true;
}
