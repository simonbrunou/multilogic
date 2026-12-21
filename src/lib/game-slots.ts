// The gallery can show progress without loading the game module.
export const SCHEMA_VERSION = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readJson<T>(backend: StorageLike, key: string): T | null {
  try {
    const raw = backend.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch { return null; }
}

export function loadSlot<T>(backend: StorageLike, slot: string): T | null {
  const env = readJson<{ version: number; data: T }>(backend, 'ml:game:' + slot);
  return env?.version === SCHEMA_VERSION ? env.data : null;
}

export function todayISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dailySlot(type: string, date: string): string {
  return 'daily:' + type + ':' + date;
}
