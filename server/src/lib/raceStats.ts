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
  private readonly samples: number[] = [];
  private lastTtfbMs: number | null = null;
  private updatedAt: string | null = null;

  constructor(maxSamples = DEFAULT_WINDOW) {
    this.maxSamples = Math.max(16, maxSamples);
  }

  recordRace(params: {
    winner: 'primary' | 'secondary' | string;
    ttfbMs?: number | null;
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
    const skipsObj: Record<string, number> = {};
    for (const [k, v] of this.skipsByReason.entries()) {
      skipsObj[k] = v;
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
      updatedAt: this.updatedAt,
    };
  }

  reset(): void {
    this.totalRaces = 0;
    this.primaryWins = 0;
    this.secondaryWins = 0;
    this.abortedLosers = 0;
    this.skipsByReason.clear();
    this.samples.length = 0;
    this.lastTtfbMs = null;
    this.updatedAt = null;
  }
}

export const raceStats = new RaceStatsAccumulator();
