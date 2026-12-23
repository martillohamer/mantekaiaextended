export interface QuotaSnapshot {
  platform: string;
  modelId: string;
  remainingRequests?: number;
  remainingTokens?: number;
  resetAt?: number;
  updatedAt: number;
}

const quotaStore = new Map<string, QuotaSnapshot>();

function keyFor(platform: string, modelId: string): string {
  return `${platform}:${modelId}`;
}

function parseNumber(val: string | null | undefined): number | undefined {
  if (!val) return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function parseResetMs(val: string | null | undefined, now: number): number | undefined {
  if (!val) return undefined;
  const num = Number(val);
  if (Number.isFinite(num)) {
    if (num > 1_000_000_000_000) return num;
    if (num > 1_000_000_000) return num * 1000;
    return now + num * 1000;
  }
  const ms = val.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (ms) return now + Number(ms[1]);
  const s = val.match(/^(\d+(?:\.\d+)?)s$/i);
  if (s) return now + Number(s[1]) * 1000;
  return undefined;
}

export function recordQuotaHeaders(
  platform: string,
  modelId: string,
  headers: Headers | Record<string, string | string[] | undefined>,
  now = Date.now(),
): QuotaSnapshot | null {
  const get = (name: string): string | undefined => {
    if (headers instanceof Headers) return headers.get(name) ?? undefined;
    const v = headers[name.toLowerCase()] ?? headers[name];
    return Array.isArray(v) ? v[0] : v;
  };

  const remainingRequests =
    parseNumber(get("x-ratelimit-remaining-requests")) ??
    parseNumber(get("x-ratelimit-remaining"));
  const remainingTokens = parseNumber(get("x-ratelimit-remaining-tokens"));
  const resetAt =
    parseResetMs(get("retry-after"), now) ??
    parseResetMs(get("x-ratelimit-reset-requests"), now) ??
    parseResetMs(get("x-ratelimit-reset"), now);

  if (remainingRequests === undefined && remainingTokens === undefined && resetAt === undefined) {
    return null;
  }

  const snap: QuotaSnapshot = {
    platform,
    modelId,
    remainingRequests,
    remainingTokens,
    resetAt,
    updatedAt: now,
  };
  quotaStore.set(keyFor(platform, modelId), snap);
  return snap;
}

export function getQuotaPenalty(platform: string, modelId: string, now = Date.now()): number {
  const snap = quotaStore.get(keyFor(platform, modelId));
  if (!snap) return 0;
  if (snap.resetAt && now >= snap.resetAt) {
    quotaStore.delete(keyFor(platform, modelId));
    return 0;
  }
  if (snap.remainingRequests !== undefined && snap.remainingRequests <= 0) return 1000;
  if (snap.remainingTokens !== undefined && snap.remainingTokens <= 0) return 1000;
  if (snap.remainingRequests !== undefined && snap.remainingRequests <= 2) return 250;
  if (snap.remainingTokens !== undefined && snap.remainingTokens < 1000) return 200;
  return 0;
}

export function getQuotaSnapshot(): QuotaSnapshot[] {
  const now = Date.now();
  const out: QuotaSnapshot[] = [];
  for (const [k, snap] of quotaStore.entries()) {
    if (snap.resetAt && now >= snap.resetAt) {
      quotaStore.delete(k);
      continue;
    }
    out.push(snap);
  }
  return out;
}

export function clearQuotaTracker(): void {
  quotaStore.clear();
}
