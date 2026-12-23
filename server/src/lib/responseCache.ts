import crypto from "crypto";

export interface CacheEntry<T> {
  key: string;
  namespace: "search" | "llm" | "tts" | "stt" | "images";
  value: T;
  createdAt: number;
  expiresAt: number;
  hits: number;
}

export interface CacheStats {
  entries: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
  hitRate: number;
  byNamespace: {
    search: number;
    llm: number;
  };
}

class TtlResponseCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private maxEntries: number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  buildKey(namespace: "search" | "llm" | "tts" | "stt" | "images", payload: unknown): string {
    const raw = JSON.stringify(payload);
    const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32);
    return `${namespace}:${hash}`;
  }

  get<T>(key: string, now = Date.now()): T | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      this.misses++;
      return null;
    }
    this.store.delete(key);
    entry.hits++;
    this.store.set(key, entry);
    this.hits++;
    return entry.value as T;
  }

  set<T>(namespace: "search" | "llm" | "tts" | "stt" | "images", key: string, value: T, ttlMs: number, now = Date.now()): void {
    if (ttlMs <= 0) return;
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions++;
      }
    }
    this.store.set(key, {
      key,
      namespace,
      value,
      createdAt: now,
      expiresAt: now + ttlMs,
      hits: 0,
    });
  }

  clear(namespace?: "search" | "llm" | "tts" | "stt" | "images"): number {
    if (!namespace) {
      const count = this.store.size;
      this.store.clear();
      return count;
    }
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.namespace === namespace) {
        this.store.delete(k);
        removed++;
      }
    }
    return removed;
  }

  getStats(now = Date.now()): CacheStats {
    let search = 0;
    let llm = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.expiresAt <= now) {
        this.store.delete(k);
        continue;
      }
      if (entry.namespace === "search") search++;
      else if (entry.namespace === "llm") llm++;
    }
    const totalLookups = this.hits + this.misses;
    return {
      entries: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: totalLookups > 0 ? Number(((this.hits / totalLookups) * 100).toFixed(1)) : 0,
      byNamespace: { search, llm },
    };
  }
}

export const responseCache = new TtlResponseCache(500);
export const DEFAULT_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_LLM_CACHE_TTL_MS = 5 * 60 * 1000;
