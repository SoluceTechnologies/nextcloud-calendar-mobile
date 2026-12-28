import { storage } from '@/storage';

const UNCONFIRMED_CALENDARS_KEY = 'unconfirmed_calendars';

const pendingCounts = new Map<string, number>();
const skippedKeys = new Set<string>();

function calendarOf(key: string): string {
  return key.split('|', 2).join('|');
}

function readUnconfirmed(): string[] {
  const raw = storage.getString(UNCONFIRMED_CALENDARS_KEY);
  return raw ? (JSON.parse(raw) as string[]) : [];
}

function writeUnconfirmed(calendars: Set<string>): void {
  if (calendars.size === 0) storage.remove(UNCONFIRMED_CALENDARS_KEY);
  else storage.set(UNCONFIRMED_CALENDARS_KEY, JSON.stringify([...calendars]));
}

let lastRequest = 0;
const rereadRequests = new Map(readUnconfirmed().map((calendar) => [calendar, lastRequest]));

function persistUnconfirmed(): void {
  writeUnconfirmed(new Set([...rereadRequests.keys(), ...[...pendingCounts.keys()].map(calendarOf)]));
}

export function markPending(keys: readonly string[]): void {
  for (const key of keys) pendingCounts.set(key, (pendingCounts.get(key) ?? 0) + 1);
  persistUnconfirmed();
}

export function releasePending(keys: readonly string[]): void {
  for (const key of keys) {
    const count = pendingCounts.get(key);
    if (count === undefined) continue;
    if (skippedKeys.has(key)) rereadRequests.set(calendarOf(key), ++lastRequest);
    if (count <= 1) {
      pendingCounts.delete(key);
      skippedKeys.delete(key);
    } else pendingCounts.set(key, count - 1);
  }
  persistUnconfirmed();
}

export function pendingKeys(): Set<string> {
  return new Set(pendingCounts.keys());
}

export function skipIfPending(key: string): boolean {
  if (!pendingCounts.has(key)) return false;
  skippedKeys.add(key);
  return true;
}

export function requestFullReread(accountId: string, calendarId: string): void {
  rereadRequests.set(`${accountId}|${calendarId}`, ++lastRequest);
  persistUnconfirmed();
}

export function fullRereadRequest(accountId: string, calendarId: string): number | undefined {
  return rereadRequests.get(`${accountId}|${calendarId}`);
}

export function confirmFullReread(accountId: string, calendarId: string, request: number | undefined): void {
  if (request === undefined || fullRereadRequest(accountId, calendarId) !== request) return;
  rereadRequests.delete(`${accountId}|${calendarId}`);
  persistUnconfirmed();
}
