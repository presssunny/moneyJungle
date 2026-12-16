/**
 * Frees one slot in a full in-memory throttle store. A protecting entry (one that is currently holding a client back)
 * is never evicted, or flooding the store with fresh keys would lift the block it enforces. Map order is insertion
 * order, so the first non-protecting entry is the oldest. Returns false when every entry protects: fail closed.
 */
export function makeRoom<K, V>(store: Map<K, V>, capacity: number, isExpired: (entry: V) => boolean, isProtecting: (entry: V) => boolean): boolean {
  if (store.size < capacity) return true;
  for (const [key, entry] of store) if (isExpired(entry)) store.delete(key);
  if (store.size < capacity) return true;
  for (const [key, entry] of store) {
    if (!isProtecting(entry)) {
      store.delete(key);
      return true;
    }
  }
  return false;
}
