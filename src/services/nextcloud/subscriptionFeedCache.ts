type SubscriptionFeedCacheEntry = {
  body: string;
  etag?: string;
  lastModified?: string;
};

const memory = new Map<string, SubscriptionFeedCacheEntry>();

export function subscriptionFeedCacheKey(
  accountId: string,
  sourceUrl: string,
  authenticated: boolean,
): string {
  return authenticated ? `${accountId}\n${sourceUrl}` : sourceUrl;
}

export function readSubscriptionFeedCache(key: string): SubscriptionFeedCacheEntry | undefined {
  return memory.get(key);
}

export function writeSubscriptionFeedCache(
  key: string,
  body: string,
  validators: { etag?: string; lastModified?: string },
): void {
  memory.set(key, { body, ...validators });
}

export function deleteSubscriptionFeedCache(key: string): void {
  memory.delete(key);
}

export function resetSubscriptionFeedCacheMemory(): void {
  memory.clear();
}
