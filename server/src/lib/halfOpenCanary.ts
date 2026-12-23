export type CanarySkipReason = 'half_open_busy' | 'half_open_sampled_out';

export interface HalfOpenCanaryConfig {
  enabled: boolean;
  maxConcurrentProbes: number;
  sampleRate: number; // 0..1
}

export interface HalfOpenCanaryDecision {
  allowed: boolean;
  mode: 'canary' | 'skip';
  reason?: CanarySkipReason;
}

const DEFAULT_CONFIG: HalfOpenCanaryConfig = {
  enabled: true,
  maxConcurrentProbes: 1,
  sampleRate: 1,
};

class HalfOpenCanaryGate {
  private readonly activeProbes = new Map<string, number>();
  private tickCounter = 0;

  private keyFor(platform: string, modelId: string): string {
    return `${platform}/${modelId}`;
  }

  evaluate(
    platform: string,
    modelId: string,
    config: Partial<HalfOpenCanaryConfig> = {},
  ): HalfOpenCanaryDecision {
    const cfg: HalfOpenCanaryConfig = { ...DEFAULT_CONFIG, ...config };
    if (!cfg.enabled) {
      return { allowed: false, mode: 'skip', reason: 'half_open_sampled_out' };
    }

    const key = this.keyFor(platform, modelId);
    const active = this.activeProbes.get(key) ?? 0;
    if (active >= Math.max(1, cfg.maxConcurrentProbes)) {
      return { allowed: false, mode: 'skip', reason: 'half_open_busy' };
    }

    const clampedRate = Math.min(1, Math.max(0, cfg.sampleRate));
    this.tickCounter += 1;
    if (clampedRate < 1) {
      const bucket = ((this.tickCounter * 2654435761) >>> 0) / 4294967296;
      if (bucket >= clampedRate) {
        return { allowed: false, mode: 'skip', reason: 'half_open_sampled_out' };
      }
    }

    return { allowed: true, mode: 'canary' };
  }

  acquire(platform: string, modelId: string): () => void {
    const key = this.keyFor(platform, modelId);
    this.activeProbes.set(key, (this.activeProbes.get(key) ?? 0) + 1);
    let released = false;

    return () => {
      if (released) return;
      released = true;
      const next = (this.activeProbes.get(key) ?? 1) - 1;
      if (next <= 0) {
        this.activeProbes.delete(key);
      } else {
        this.activeProbes.set(key, next);
      }
    };
  }


  snapshot(): { totalActive: number; byRoute: Record<string, number> } {
    const byRoute: Record<string, number> = {};
    let totalActive = 0;
    for (const [key, count] of this.activeProbes.entries()) {
      if (count > 0) {
        byRoute[key] = count;
        totalActive += count;
      }
    }
    return { totalActive, byRoute };
  }

  reset(): void {
    this.activeProbes.clear();
    this.tickCounter = 0;
  }
}

export const halfOpenCanary = new HalfOpenCanaryGate();
