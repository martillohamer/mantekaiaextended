export interface RaceStatsSnapshot {
  totalRaces: number;
  primaryWins: number;
  secondaryWins: number;
  abortedLosers: number;
  skipsByReason: Record<string, number>;
  ttfbMs: {
    count: number;
    windowSize: number;
    lastMs: number | null;
    avgMs: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
  };
  adaptiveDelayMs: {
    count: number;
    windowSize: number;
    lastMs: number | null;
    avgMs: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
  };
  byWinnerRoute: Record<
    string,
    {
      total: number;
      primaryWins: number;
      secondaryWins: number;
      highLatencySecondaryWins: number;
    }
  >;
  updatedAt: string | null;
}

const DEFAULT_WINDOW = 256;

class RaceStatsAccumulator {
  private readonly maxSamples: number;
  private totalRaces = 0;
  private primaryWins = 0;
  private secondaryWins = 0;
  private abortedLosers = 0;
  private readonly skipsByReason = new Map<string, number>();
  private readonly winsByRoute = new Map<
    string,
    { total: number; primaryWins: number; secondaryWins: number; highLatencySecondaryWins: number }
  >();
  private readonly samples: number[] = [];
  private lastTtfbMs: number | null = null;
  private readonly delaySamples: number[] = [];
  private lastAdaptiveDelayMs: number | null = null;
  private updatedAt: string | null = null;

  constructor(maxSamples = DEFAULT_WINDOW) {
    this.maxSamples = Math.max(16, maxSamples);
  }

  recordRace(params: {
    winner: 'primary' | 'secondary' | string;
    winnerRoute?: string | null;
    ttfbMs?: number | null;
    adaptiveDelayMs?: number | null;
    abortedCount?: number;
  }): void {
    this.totalRaces += 1;
    if (params.winner === 'secondary') {
      this.secondaryWins += 1;
    } else {
      this.primaryWins += 1;
    }
    if (params.abortedCount && params.abortedCount > 0) {
      this.abortedLosers += params.abortedCount;
    }
    if (typeof params.ttfbMs === 'number' && Number.isFinite(params.ttfbMs) && params.ttfbMs >= 0) {
      this.lastTtfbMs = params.ttfbMs;
      this.samples.push(params.ttfbMs);
      if (this.samples.length > this.maxSamples) {
        this.samples.shift();
      }
    }
    if (typeof params.adaptiveDelayMs === 'number' && Number.isFinite(params.adaptiveDelayMs) && params.adaptiveDelayMs >= 0) {
      this.lastAdaptiveDelayMs = params.adaptiveDelayMs;
      this.delaySamples.push(params.adaptiveDelayMs);
      if (this.delaySamples.length > this.maxSamples) {
        this.delaySamples.shift();
      }
    }
    if (params.winnerRoute) {
      const routeKey = params.winnerRoute.trim();
      if (routeKey) {
        const entry = this.winsByRoute.get(routeKey) ?? {
          total: 0,
          primaryWins: 0,
          secondaryWins: 0,
          highLatencySecondaryWins: 0,
        };
        entry.total += 1;
        if (params.winner === 'secondary') {
          entry.secondaryWins += 1;
          const highLatencyThreshold = Math.max(
            0,
            Number.parseInt(process.env.RACE_HIGH_LATENCY_MS ?? '400', 10) || 400,
          );
          if (typeof params.ttfbMs === 'number' && Number.isFinite(params.ttfbMs) && params.ttfbMs >= highLatencyThreshold) {
            entry.highLatencySecondaryWins += 1;
          }
        } else {
          entry.primaryWins += 1;
        }
        this.winsByRoute.set(routeKey, entry);
      }
    }
    this.updatedAt = new Date().toISOString();
  }

  recordSkip(reason: string): void {
    if (!reason) return;
    this.skipsByReason.set(reason, (this.skipsByReason.get(reason) ?? 0) + 1);
    this.updatedAt = new Date().toISOString();
  }

  private percentile(sorted: number[], p: number): number | null {
    if (sorted.length === 0) return null;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
    return Math.round(sorted[idx] * 100) / 100;
  }

  snapshot(): RaceStatsSnapshot {
    const sorted = [...this.samples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const sortedDelays = [...this.delaySamples].sort((a, b) => a - b);
    const delaySum = sortedDelays.reduce((acc, v) => acc + v, 0);
    const skipsObj: Record<string, number> = {};
    for (const [k, v] of this.skipsByReason.entries()) {
      skipsObj[k] = v;
    }
    const routesObj: RaceStatsSnapshot['byWinnerRoute'] = {};
    for (const [route, stats] of this.winsByRoute.entries()) {
      routesObj[route] = { ...stats };
    }

    return {
      totalRaces: this.totalRaces,
      primaryWins: this.primaryWins,
      secondaryWins: this.secondaryWins,
      abortedLosers: this.abortedLosers,
      skipsByReason: skipsObj,
      ttfbMs: {
        count: sorted.length,
        windowSize: this.maxSamples,
        lastMs: this.lastTtfbMs,
        avgMs: sorted.length ? Math.round((sum / sorted.length) * 100) / 100 : null,
        p50Ms: this.percentile(sorted, 0.5),
        p95Ms: this.percentile(sorted, 0.95),
      },
      adaptiveDelayMs: {
        count: sortedDelays.length,
        windowSize: this.maxSamples,
        lastMs: this.lastAdaptiveDelayMs,
        avgMs: sortedDelays.length ? Math.round((delaySum / sortedDelays.length) * 100) / 100 : null,
        p50Ms: this.percentile(sortedDelays, 0.5),
        p95Ms: this.percentile(sortedDelays, 0.95),
      },
      byWinnerRoute: routesObj,
      updatedAt: this.updatedAt,
    };
  }

  reset(): void {
    this.totalRaces = 0;
    this.primaryWins = 0;
    this.secondaryWins = 0;
    this.abortedLosers = 0;
    this.skipsByReason.clear();
    this.winsByRoute.clear();
    this.samples.length = 0;
    this.lastTtfbMs = null;
    this.delaySamples.length = 0;
    this.lastAdaptiveDelayMs = null;
    this.updatedAt = null;
  }
}

export const raceStats = new RaceStatsAccumulator();

function readBoundedIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function computeAdaptiveRaceDelay(
  snapshot: Pick<RaceStatsSnapshot['ttfbMs'], 'p50Ms' | 'p95Ms'>,
  fallbackMs: number,
): number {
  const base = Math.max(0, fallbackMs);
  if (snapshot.p95Ms === null || !Number.isFinite(snapshot.p95Ms)) {
    return base;
  }

  const minMs = readBoundedIntEnv('RACE_ADAPTIVE_MIN_MS', 0, 0, 5000);
  const maxMs = readBoundedIntEnv('RACE_ADAPTIVE_MAX_MS', 1500, 100, 10000);
  const fastP50Ms = readBoundedIntEnv('RACE_ADAPTIVE_FAST_P50_MS', 300, 50, 5000);

  if (snapshot.p50Ms !== null && snapshot.p50Ms < fastP50Ms) {
    return Math.min(maxMs, Math.max(base, Math.round(base * 1.5)));
  }

  // Si p95 supera el umbral base, adelantamos el hedging proporcionalmente.
  const scaled = Math.round(base * (fastP50Ms / Math.max(snapshot.p95Ms, fastP50Ms)));
  return Math.min(maxMs, Math.max(minMs, scaled));
}
