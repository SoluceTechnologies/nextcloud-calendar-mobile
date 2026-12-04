/**
 * Per-resource serialization of async mutation flows.
 *
 * Event editing is read-modify-write (fetch the resource, transform, PUT).
 * Two flows targeting the same href can interleave — the second read happens
 * before the first write lands, and one edit silently overwrites the other.
 * Chaining flows per resource key makes the interleaving impossible inside
 * the app; the If-Match precondition (see caldav.ts) covers external clients.
 */
const chains = new Map<string, Promise<void>>();

export function enqueueForResource<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  // The stored link never rejects, so one failed flow cannot poison the queue.
  const stored = run.then(
    () => undefined,
    () => undefined,
  ).then(() => {
    if (chains.get(key) === stored) chains.delete(key);
  });
  chains.set(key, stored);
  return run;
}

/** Test hook: how many resource keys currently hold a chain. */
export function resourceChainCount(): number {
  return chains.size;
}
