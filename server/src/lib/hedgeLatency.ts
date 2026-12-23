const DEFAULT_WINDOW_SIZE = 50;
const DEFAULT_MIN_SAMPLES = 5;
const DEFAULT_MIN_DELAY_MS = 150;
const DEFAULT_MAX_DELAY_MS = 2500;
const DEFAULT_FALLBACK_MS = 600;

export interface HedgeLatencyOptions {
  percentile?: number;
  minSamples?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
  fallbackMs?: number;
}

const latencyWindows = new Map<string, number[]>();

export function recordRaceLatency(
  modelKey: string,
  elapsedMs: number,
  windowSize = DEFAULT_WINDOW_SIZE,
): void {
  if (!modelKey || !Number.isFinite(elapsedMs) || elapsedMs < 0) return;
  const list = latencyWindows.get(modelKey) ?? [];
  list.push(Math.round(elapsedMs));
  if (list.length > windowSize) {
    list.splice(0, list.length - windowSize);
  }
  latencyWindows.set(modelKey, list);
}

export function getLatencyPercentile(
  modelKey: string,
  percentile = 0.95,
): number | undefined {
  const list = latencyWindows.get(modelKey);
  if (!list || list.length === 0) return undefined;
  const sorted = [...list].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(percentile * sorted.length) - 1),
  );
  return sorted[idx];
}

export function computeAdaptiveHedgeDelay(
  modelKey: string,
  options: HedgeLatencyOptions = {},
): number {
  const percentile = options.percentile ?? 0.95;
  const minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
  const minDelayMs = options.minDelayMs ?? DEFAULT_MIN_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const fallbackMs = options.fallbackMs ?? DEFAULT_FALLBACK_MS;

  const list = latencyWindows.get(modelKey);
  if (!list || list.length < minSamples) {
    return Math.min(maxDelayMs, Math.max(minDelayMs, fallbackMs));
  }

  const pVal = getLatencyPercentile(modelKey, percentile) ?? fallbackMs;
  return Math.min(maxDelayMs, Math.max(minDelayMs, pVal));
}

export function resetHedgeLatency(): void {
  latencyWindows.clear();
}
