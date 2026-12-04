import * as FileSystem from 'expo-file-system/legacy';

// Conditional-GET cache for subscribed ICS feeds.
//
// Subscribed feeds are re-downloaded in full on every range sync, although
// most feed servers answer conditional requests with a cheap 304. The cache
// keeps the raw feed body plus its validators, keyed by source URL:
//   - in memory for the session (scrolling triggers many range syncs),
//   - in the OS-managed cache directory across restarts. The OS evicts that
//     directory under storage pressure, so no manual pruning is needed — a
//     lost cache entry simply means one unconditional re-fetch.
//
// The body is re-parsed per requested window either way, so only network
// weight is saved — exactly the cost that dominates metered connections.

type FeedValidators = {
  etag?: string;
  lastModified?: string;
};

type CacheEntry = FeedValidators & {
  body: string;
  storedAt: number;
};

const memory = new Map<string, CacheEntry>();

function hashKey(sourceUrl: string): string {
  let lo = 0x811c9dc5;
  let hi = 0x01000193;
  for (let i = 0; i < sourceUrl.length; i++) {
    const c = sourceUrl.charCodeAt(i);
    lo = Math.imul(lo ^ c, 0x01000193);
    hi = Math.imul(hi ^ c, 0x85ebca6b);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${hex(lo)}${hex(hi)}`;
}

function dir(): string {
  return `${FileSystem.cacheDirectory}sub-feeds/`;
}

function pathFor(sourceUrl: string): string {
  return `${dir()}${hashKey(sourceUrl)}.json`;
}

function sanitize(parsed: unknown): CacheEntry | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as Record<string, unknown>;
  if (typeof p.body !== 'string') return null;
  return {
    body: p.body,
    storedAt: typeof p.storedAt === 'number' ? p.storedAt : 0,
    etag: typeof p.etag === 'string' ? p.etag : undefined,
    lastModified: typeof p.lastModified === 'string' ? p.lastModified : undefined,
  };
}

export async function readSubFeedCache(sourceUrl: string): Promise<CacheEntry | null> {
  const hit = memory.get(sourceUrl);
  if (hit) return hit;
  try {
    const raw = await FileSystem.readAsStringAsync(pathFor(sourceUrl));
    const entry = sanitize(JSON.parse(raw));
    if (!entry) return null;
    memory.set(sourceUrl, entry);
    return entry;
  } catch {
    return null;
  }
}

export async function deleteSubFeedCache(sourceUrl: string): Promise<void> {
  memory.delete(sourceUrl);
  try {
    await FileSystem.deleteAsync(pathFor(sourceUrl), { idempotent: true });
  } catch {
    // Opportunistic cache — a leftover file only means one stale reuse.
  }
}

export async function writeSubFeedCache(
  sourceUrl: string,
  body: string,
  validators: FeedValidators,
): Promise<void> {
  const entry: CacheEntry = { body, storedAt: Date.now(), ...validators };
  memory.set(sourceUrl, entry);
  try {
    await FileSystem.makeDirectoryAsync(dir(), { intermediates: true });
    await FileSystem.writeAsStringAsync(pathFor(sourceUrl), JSON.stringify(entry));
  } catch {
    // The cache is opportunistic — a write failure only means the next sync
    // re-downloads the feed.
  }
}

/** Test helper: drop the session-level layer (disk layer is mocked per-test). */
export function resetSubFeedCacheMemory(): void {
  memory.clear();
}
