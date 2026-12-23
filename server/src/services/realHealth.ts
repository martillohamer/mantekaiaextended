export type ErrorCategory = 'rate_limit' | 'timeout' | 'server_error' | 'other';

export interface TelemetryEvent {
  platform: string;
  modelId: string;
  latencyMs: number;
  success: boolean;
  errorCategory?: ErrorCategory;
  errorMessage?: string;
  step?: string;
  timestamp?: number;
}

export interface ModelHealthEntry {
  platform: string;
  modelId: string;
  samples: number;
  successes: number;
  failures: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  avgLatencyMs: number;
  lastLatencyMs: number;
  lastErrorCategory?: ErrorCategory;
  lastErrorMessage?: string;
  lastStep?: string;
  lastUpdatedAt: number;
  cooldownUntil: number;
  penaltyScore: number;
}

const MAX_SAMPLES = 25;
const HIGH_LATENCY_MS = 15_000;
const COOLDOWN_BASE_MS = 60_000;
const COOLDOWN_MAX_MS = 10 * 60_000;

export function classifyError(err: unknown): ErrorCategory {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  const status =
    err && typeof err === "object" && "status" in err
      ? Number((err as { status?: unknown }).status)
      : undefined;

  if (status === 429 || /429|rate.?limit|quota|too many requests/i.test(msg)) {
    return "rate_limit";
  }
  if (/timeout|timed out|abort|etimedout|econnaborted/i.test(msg)) {
    return "timeout";
  }
  if ((status !== undefined && status >= 500) || /\b50[0234]\b|bad gateway|service unavailable|gateway timeout|server error/i.test(msg)) {
    return "server_error";
  }
  return "other";
}

interface InternalState {
  platform: string;
  modelId: string;
  latencies: number[];
  successes: number;
  failures: number;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastLatencyMs: number;
  lastErrorCategory?: ErrorCategory;
  lastErrorMessage?: string;
  lastStep?: string;
  lastUpdatedAt: number;
  cooldownUntil: number;
  basePenalty: number;
  canaryInFlight?: boolean;
}

export class RealHealthMonitor {
  private states = new Map<string, InternalState>();

  private keyFor(platform: string, modelId: string): string {
    return `${platform}::${modelId}`;
  }

  private getOrCreate(platform: string, modelId: string, now: number): InternalState {
    const k = this.keyFor(platform, modelId);
    let current = this.states.get(k);
    if (!current) {
      current = {
        platform,
        modelId,
        latencies: [],
        successes: 0,
        failures: 0,
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        lastLatencyMs: 0,
        lastUpdatedAt: now,
        cooldownUntil: 0,
        basePenalty: 0,
      };
      this.states.set(k, current);
    }
    return current;
  }

  private computeCurrentPenalty(state: InternalState, now: number): number {
    if (state.basePenalty <= 0 && now >= state.cooldownUntil) {
      return 0;
    }

    if (now < state.cooldownUntil) {
      return Math.round(state.basePenalty * 10) / 10;
    }

    const elapsedSec = Math.max(0, (now - state.cooldownUntil) / 1000);
    const timeDecay = elapsedSec * 0.5;
    const successDecay = state.consecutiveSuccesses * 15;
    const recovered = Math.max(0, state.basePenalty - timeDecay - successDecay);

    if (recovered <= 0.5) {
      state.basePenalty = 0;
      return 0;
    }

    return Math.round(recovered * 10) / 10;
  }

  recordTelemetry(event: TelemetryEvent, now = event.timestamp ?? Date.now()): ModelHealthEntry {
    const state = this.getOrCreate(event.platform, event.modelId, now);
    const safeLatency = Math.max(0, Number.isFinite(event.latencyMs) ? event.latencyMs : 0);

    state.latencies.push(safeLatency);
    if (state.latencies.length > MAX_SAMPLES) {
      state.latencies.shift();
    }

    state.lastLatencyMs = safeLatency;
    state.lastUpdatedAt = now;
    if (event.step) {
      state.lastStep = event.step;
    }

    if (event.success) {
      state.successes += 1;
      state.consecutiveSuccesses += 1;
      state.consecutiveFailures = 0;

      if (now >= state.cooldownUntil) {
        state.basePenalty = Math.max(0, state.basePenalty * 0.5 - 10);
      } else {
        state.basePenalty = Math.max(0, state.basePenalty - 15);
        if (state.basePenalty === 0) {
          state.cooldownUntil = 0;
        }
      }
    } else {
      const category = event.errorCategory ?? classifyError(event.errorMessage);
      state.failures += 1;
      state.consecutiveFailures += 1;
      state.consecutiveSuccesses = 0;
      state.lastErrorCategory = category;
      state.lastErrorMessage = event.errorMessage;

      const isNotFoundOrGone = /\b(404|410)\b|not found|no se encontr|does not exist/i.test(event.errorMessage ?? "");
      const categoryWeight =
        category === "rate_limit" ? 35 : isNotFoundOrGone ? 50 : category === "timeout" ? 30 : category === "server_error" ? 25 : 20;

      if (isNotFoundOrGone) {
        state.cooldownUntil = Math.max(state.cooldownUntil, now + 30 * 60_000);
        state.basePenalty = Math.min(250, Math.max(state.basePenalty + categoryWeight, 140));
      } else if (state.consecutiveFailures >= 2 || category === "rate_limit") {
        const exp = Math.min(4, Math.max(0, state.consecutiveFailures - 1));
        const cooldownMs =
          category === "rate_limit"
            ? Math.max(5 * 60_000, Math.min(COOLDOWN_MAX_MS, COOLDOWN_BASE_MS * 2 ** exp))
            : Math.min(COOLDOWN_MAX_MS, COOLDOWN_BASE_MS * 2 ** exp);
        state.cooldownUntil = Math.max(state.cooldownUntil, now + cooldownMs);
        state.basePenalty = Math.min(250, Math.max(state.basePenalty + categoryWeight, 40 + exp * 25));
      } else {
        state.basePenalty = Math.min(250, state.basePenalty + categoryWeight * 0.6);
      }
    }

    if (safeLatency >= HIGH_LATENCY_MS) {
      const excessSec = (safeLatency - HIGH_LATENCY_MS) / 1000;
      const latencyPen = Math.min(60, 10 + excessSec * 2);
      state.basePenalty = Math.min(250, Math.max(state.basePenalty, latencyPen));
    }

    return this.toEntry(state, now);
  }

  isInCooldown(platform: string, modelId: string, now = Date.now()): boolean {
    const state = this.states.get(this.keyFor(platform, modelId));
    return state ? now < state.cooldownUntil : false;
  }

  getRemainingCooldownMs(platform: string, modelId: string, now = Date.now()): number {
    const state = this.states.get(this.keyFor(platform, modelId));
    return state && now < state.cooldownUntil ? state.cooldownUntil - now : 0;
  }

  isHalfOpen(platform: string, modelId: string, now = Date.now()): boolean {
    const state = this.states.get(this.keyFor(platform, modelId));
    return Boolean(state && state.cooldownUntil > 0 && now >= state.cooldownUntil && state.basePenalty > 0);
  }

  tryAcquireCanary(platform: string, modelId: string, now = Date.now()): boolean {
    const state = this.states.get(this.keyFor(platform, modelId));
    if (!state || !(state.cooldownUntil > 0 && now >= state.cooldownUntil && state.basePenalty > 0)) {
      return true;
    }
    if (state.canaryInFlight) return false;
    state.canaryInFlight = true;
    return true;
  }

  releaseCanary(platform: string, modelId: string): void {
    const state = this.states.get(this.keyFor(platform, modelId));
    if (state) state.canaryInFlight = false;
  }

  getPenalty(platform: string, modelId: string, now = Date.now()): number {
    const state = this.states.get(this.keyFor(platform, modelId));
    if (!state) return 0;
    return this.computeCurrentPenalty(state, now);
  }

  getSnapshot(now = Date.now()): ModelHealthEntry[] {
    const entries: ModelHealthEntry[] = [];
    for (const state of this.states.values()) {
      entries.push(this.toEntry(state, now));
    }
    return entries.sort((a, b) => b.penaltyScore - a.penaltyScore || b.lastUpdatedAt - a.lastUpdatedAt);
  }

  reset(): void {
    this.states.clear();
  }

  private toEntry(state: InternalState, now: number): ModelHealthEntry {
    const avgLatencyMs =
      state.latencies.length > 0
        ? Math.round(state.latencies.reduce((acc, v) => acc + v, 0) / state.latencies.length)
        : 0;

    return {
      platform: state.platform,
      modelId: state.modelId,
      samples: state.successes + state.failures,
      successes: state.successes,
      failures: state.failures,
      consecutiveFailures: state.consecutiveFailures,
      consecutiveSuccesses: state.consecutiveSuccesses,
      avgLatencyMs,
      lastLatencyMs: state.lastLatencyMs,
      lastErrorCategory: state.lastErrorCategory,
      lastErrorMessage: state.lastErrorMessage,
      lastStep: state.lastStep,
      lastUpdatedAt: state.lastUpdatedAt,
      cooldownUntil: state.cooldownUntil,
      penaltyScore: this.computeCurrentPenalty(state, now),
    };
  }
}

export const realHealthMonitor = new RealHealthMonitor();

export function recordExecutionTelemetry(event: TelemetryEvent, now?: number): ModelHealthEntry {
  return realHealthMonitor.recordTelemetry(event, now);
}
