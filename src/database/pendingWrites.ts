import type { RecurrenceEditScope } from '@/types';

const pendingCounts = new Map<string, number>();

export function markPending(keys: readonly string[]): void {
    for (const key of keys) pendingCounts.set(key, (pendingCounts.get(key) ?? 0) + 1);
}

export function releasePending(keys: readonly string[]): void {
    for (const key of keys) {
        const count = pendingCounts.get(key);
        if (count === undefined) continue;
        if (count <= 1) pendingCounts.delete(key);
        else pendingCounts.set(key, count - 1);
    }
}

export function pendingKeys(): Set<string> {
    return new Set(pendingCounts.keys());
}

export interface PendingDeletionIntent {
    accountId: string;
    calendarId: string;
    href: string;
    baseUid: string;
    scope: RecurrenceEditScope;
    occurrenceStart?: number;
    eventKeys: readonly string[];
}

export interface PendingDeletionEventLike {
    key: string;
    accountId: string;
    calendarId: string;
    uid: string;
    href: string;
    occurrenceStart: number;
}

const pendingDeletionIntents = new Map<string, PendingDeletionIntent>();
const supersededPendingDeletionIds = new Set<string>();

export function markPendingDeletion(id: string, intent: PendingDeletionIntent): void {
    pendingDeletionIntents.set(id, { ...intent, eventKeys: [...intent.eventKeys] });
}

export function releasePendingDeletion(id: string): void {
    pendingDeletionIntents.delete(id);
}

export function hasPendingDeletion(id: string): boolean {
    return pendingDeletionIntents.has(id);
}

export function markPendingDeletionSuperseded(id: string): void {
    supersededPendingDeletionIds.add(id);
}

export function consumePendingDeletionSuperseded(id: string): boolean {
    const superseded = supersededPendingDeletionIds.has(id);
    supersededPendingDeletionIds.delete(id);
    return superseded;
}

function sameSeries(uid: string, baseUid: string): boolean {
    return uid === baseUid || uid.startsWith(`${baseUid}_occ_`);
}

export function matchesPendingDeletion(event: PendingDeletionEventLike): boolean {
    for (const intent of pendingDeletionIntents.values()) {
        if (event.accountId !== intent.accountId) continue;
        if (event.calendarId !== intent.calendarId) continue;
        if (event.href !== intent.href) continue;
        if (!sameSeries(event.uid, intent.baseUid)) continue;

        if (intent.scope === 'all') return true;
        if (intent.scope === 'this') {
            if (intent.eventKeys.includes(event.key)) return true;
            continue;
        }
        if (intent.occurrenceStart !== undefined && event.occurrenceStart >= intent.occurrenceStart) {
            return true;
        }
    }
    return false;
}
