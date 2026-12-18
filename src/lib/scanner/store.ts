import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Manifest } from "../checkin";

/** A check-in recorded on this device. It stays here until the server has it, even if the browser is closed. */
export type LocalCheckin = {
  regId: string;
  eventId: string;
  bib: string;
  name: string;
  category: string;
  jerseySize: string | null;
  checkedInAt: string;
  method: "QR" | "MANUAL";
  synced: boolean;
  /** Set after sync when another desk checked this runner in earlier. */
  earlierAt: string | null;
  /** Set after sync when the server does not know this runner for the event. */
  rejected: boolean;
};

export type StoredManifest = Manifest & { downloadedAt: string };

interface ScannerDb extends DBSchema {
  manifests: { key: string; value: StoredManifest };
  checkins: { key: string; value: LocalCheckin; indexes: { byEvent: string } };
}

let opening: Promise<IDBPDatabase<ScannerDb>> | undefined;
const db = () => (opening ??= openDB<ScannerDb>("racegate-scanner", 1, {
  upgrade(database) {
    database.createObjectStore("manifests", { keyPath: "event.id" });
    database.createObjectStore("checkins", { keyPath: "regId" }).createIndex("byEvent", "eventId");
  },
}));

export const saveManifest = async (manifest: Manifest) => {
  const stored: StoredManifest = { ...manifest, downloadedAt: new Date().toISOString() };
  await (await db()).put("manifests", stored);
  return stored;
};
export const loadManifest = async (eventId: string) => (await db()).get("manifests", eventId);
export const listCheckins = async (eventId: string) => (await db()).getAllFromIndex("checkins", "byEvent", eventId);
export const getCheckin = async (regId: string) => (await db()).get("checkins", regId);

/** Writes many records in one transaction, so a sync result is applied completely or not at all. */
export async function putCheckins(records: LocalCheckin[]) {
  const tx = (await db()).transaction("checkins", "readwrite");
  await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
}
