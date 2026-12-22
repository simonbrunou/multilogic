// The gallery can show progress without loading the game module.
export const SCHEMA_VERSION = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// A writer must distinguish an unreadable key from a missing or invalid value.
export function readJson<T>(backend: StorageLike, key: string, missing?: () => void): T | null | undefined {
  let raw: string | null;
  try { raw = backend.getItem(key); } catch { return undefined; }
  if (raw === null) {
    missing?.();
    return null;
  }
  try { return JSON.parse(raw); } catch { return null; }
}

interface Envelope<T> {
  version: number;
  data: T;
  session?: string;
}

export function readEnvelope<T>(backend: StorageLike, slot: string, missing?: () => void) {
  const env = readJson<Envelope<T>>(backend, 'ml:game:' + slot, missing);
  if (env === undefined) return undefined;
  return env?.version === SCHEMA_VERSION && env.data != null ? env : null;
}

export function loadSlot<T>(backend: StorageLike, slot: string, missing?: () => void): T | null | undefined {
  const env = readEnvelope<T>(backend, slot, missing);
  return env === undefined ? undefined : env?.data ?? null;
}

export function todayISO(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dailySlot(type: string, date: string): string {
  return 'daily:' + type + ':' + date;
}
