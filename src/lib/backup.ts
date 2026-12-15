"use client";

import { SYNC_TABLES, db, dropRowCache, getSetting, nowIso, setSetting, today } from "./db";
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
  // Also on the shop record, so the owner's other devices know a cloud copy exists.
  await db.shops.update(shopId, { lastCloudBackup: td, updatedAt: nowIso() }).catch(() => {});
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
  dropRowCache();
  return true;
}

// ---------- Backup in three layers ----------
// 1. The data on this device, with storage marked persistent so the browser does not clear it to free space.
// 2. A backup file written every day to a folder the owner picks (PC), or shared from the phone.
// 3. The daily cloud copy (dailyCloudBackup), whenever the device is online.

/** Ask the browser to keep this site's data even when the disk is nearly full. */
export async function keepStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function storageKept(): Promise<boolean> {
  try {
    return !!(await navigator.storage?.persisted?.());
  } catch {
    return false;
  }
}

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: "readwrite" }) => Promise<PermissionState>;
};

/** Writing to a folder works in Chrome and Edge on a computer, not on phones. */
export function folderBackupSupported(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

const FOLDER_KEY = "backupFolder";
const KEEP_FILES = 14;

export async function backupFolder(): Promise<DirHandle | null> {
  const r = await db.handles.get(FOLDER_KEY);
  return (r?.value as DirHandle) ?? null;
}

/** Owner picks the folder once (needs a click). */
export async function chooseBackupFolder(): Promise<string> {
  const picker = (window as unknown as { showDirectoryPicker: (o: { mode: "readwrite" }) => Promise<DirHandle> }).showDirectoryPicker;
  const dir = await picker({ mode: "readwrite" });
  await db.handles.put({ key: FOLDER_KEY, value: dir });
  return dir.name;
}

export async function forgetBackupFolder() {
  await db.handles.delete(FOLDER_KEY);
  await setSetting("lastFolderBackup", "");
}

/** "granted", "prompt" (the browser wants a click to allow again) or "none" (no folder chosen). */
export async function folderPermission(): Promise<"granted" | "prompt" | "none"> {
  const dir = await backupFolder();
  if (!dir) return "none";
  const p = (await dir.queryPermission?.({ mode: "readwrite" })) ?? "granted";
  return p === "granted" ? "granted" : "prompt";
}

/** After a browser restart Chrome may ask once more; this must run from a click. */
export async function allowBackupFolderAgain(): Promise<boolean> {
  const dir = await backupFolder();
  if (!dir?.requestPermission) return false;
  return (await dir.requestPermission({ mode: "readwrite" })) === "granted";
}

function fileStem(shopName: string) {
  return (shopName.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "shop") + " backup ";
}

/** Write today's backup file into the chosen folder (once a day unless forced); keep the last 14. */
export async function folderBackup(shopName: string, force = false): Promise<"done" | "skipped" | "needsPermission" | "noFolder"> {
  const dir = await backupFolder();
  if (!dir) return "noFolder";
  if ((await folderPermission()) !== "granted") return "needsPermission";
  const td = today();
  if (!force && (await getSetting("lastFolderBackup")).slice(0, 10) === td) return "skipped";
  const stem = fileStem(shopName);
  const file = await dir.getFileHandle(`${stem}${td}.json`, { create: true });
  const w = await file.createWritable();
  await w.write(await snapshot());
  await w.close();
  await setSetting("lastFolderBackup", nowIso());
  // Remove this shop's older files beyond the last 14 (other files in the folder are left alone).
  const names: string[] = [];
  for await (const [name] of (dir as unknown as { entries: () => AsyncIterable<[string, unknown]> }).entries()) {
    if (name.startsWith(stem) && name.endsWith(".json")) names.push(name);
  }
  names.sort().reverse();
  for (const n of names.slice(KEEP_FILES)) await dir.removeEntry(n).catch(() => {});
  return "done";
}

/** Phone: hand the backup file to WhatsApp, Drive etc. Falls back to a download. */
export async function shareBackup(shopName: string): Promise<"shared" | "downloaded"> {
  const name = `${fileStem(shopName)}${today()}.json`;
  const text = await snapshot();
  const file = new File([text], name, { type: "application/json" });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    await nav.share({ files: [file], title: name });
    await setSetting("lastBackup", nowIso());
    return "shared";
  }
  download(text, name);
  await setSetting("lastBackup", nowIso());
  return "downloaded";
}

export const BACKUP_WARN_DAYS = 7;

/** The newest backup of any kind (file, folder or cloud), as an ISO date, or "". */
export async function newestBackup(shopId: string): Promise<{ at: string; kind: "" | "file" | "folder" | "cloud" }> {
  const c: { at: string; kind: "file" | "folder" | "cloud" }[] = [
    { at: (await getSetting("lastBackup")).slice(0, 10), kind: "file" },
    { at: (await getSetting("lastFolderBackup")).slice(0, 10), kind: "folder" },
    { at: [(await getSetting(`cloudBackup:${shopId}`)).slice(0, 10), (await db.shops.get(shopId))?.lastCloudBackup ?? ""].sort().reverse()[0], kind: "cloud" },
  ];
  const best = c.filter((x) => x.at).sort((a, b) => b.at.localeCompare(a.at))[0];
  return best ?? { at: "", kind: "" };
}
