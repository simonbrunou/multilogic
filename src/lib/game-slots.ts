// The gallery can show progress without loading the game module.
export const SCHEMA_VERSION = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// A writer must distinguish an unreadable key from a missing or invalid value.
export function readJson<T>(backend: StorageLike, key: string): T | null | undefined {
  let raw: string | null;
  try { raw = backend.getItem(key); } catch { return undefined; }
  try { return raw === null ? null : JSON.parse(raw); } catch { return null; }
}

export function loadSlot<T>(backend: StorageLike, slot: string): T | null | undefined {
  const env = readJson<{ version: number; data: T }>(backend, 'ml:game:' + slot);
  if (env === undefined) return undefined;
  return env?.version === SCHEMA_VERSION ? env.data ?? null : null;
}

export function todayISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dailySlot(type: string, date: string): string {
  return 'daily:' + type + ':' + date;
}
