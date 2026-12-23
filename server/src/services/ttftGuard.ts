import { getQuotaPenalty } from "./quotaTracker.js";
import { realHealthMonitor } from "./realHealth.js";

export interface TtftGuardConfig {
  enabled: boolean;
  thresholdMs: number;
  maxQuotaPenalty: number;
}

export function getTtftGuardConfig(): TtftGuardConfig {
  const enabled = process.env.TTFT_GUARD_ENABLED !== "false";
  const thresholdMs = Number(process.env.TTFT_GUARD_MS ?? 2500);
  const maxQuotaPenalty = Number(process.env.TTFT_GUARD_MAX_QUOTA_PENALTY ?? 200);
  return {
    enabled,
    thresholdMs: Number.isFinite(thresholdMs) && thresholdMs > 0 ? thresholdMs : 2500,
    maxQuotaPenalty: Number.isFinite(maxQuotaPenalty) ? maxQuotaPenalty : 200,
  };
}


export function getAdaptiveThresholdMs(
  platform: string,
  modelId: string,
  fallbackMs = getTtftGuardConfig().thresholdMs,
  minMs = 900,
  maxMs = 4500,
): number {
  const entry = realHealthMonitor
    .getSnapshot()
    .find((h) => h.platform === platform && h.modelId === modelId);
  if (!entry || entry.successes < 1 || entry.avgLatencyMs <= 0) {
    return fallbackMs;
  }
  const target = Math.round(entry.avgLatencyMs * 1.25);
  return Math.max(minMs, Math.min(maxMs, target));
}

export function shouldSpeculateCandidate(
  platform: string,
  modelId: string,
  config = getTtftGuardConfig(),
): boolean {
  if (!config.enabled) return false;
  return getQuotaPenalty(platform, modelId) <= config.maxQuotaPenalty;
}

export async function raceWithTtftGuard<T>(
  primary: (signal: AbortSignal) => Promise<T>,
  secondary: ((signal: AbortSignal) => Promise<T>) | null,
  config = getTtftGuardConfig(),
): Promise<{ result: T; winner: "primary" | "secondary"; speculated: boolean }> {
  const primaryCtrl = new AbortController();
  const secondaryCtrl = new AbortController();

  if (!config.enabled || !secondary) {
    const result = await primary(primaryCtrl.signal);
    return { result, winner: "primary", speculated: false };
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let speculated = false;
    let pending = 1;
    let firstErr: unknown = null;

    const timer = setTimeout(() => {
      if (settled) return;
      speculated = true;
      pending += 1;
      secondary(secondaryCtrl.signal)
        .then((result) => {
          if (settled) return;
          settled = true;
          primaryCtrl.abort();
          resolve({ result, winner: "secondary", speculated: true });
        })
        .catch((err) => {
          if (settled) return;
          if (!firstErr) firstErr = err;
          pending -= 1;
          if (pending === 0) reject(firstErr);
        });
    }, config.thresholdMs);

    primary(primaryCtrl.signal)
      .then((result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (speculated) secondaryCtrl.abort();
        resolve({ result, winner: "primary", speculated });
      })
      .catch((err) => {
        if (settled) return;
        clearTimeout(timer);
        if (!firstErr) firstErr = err;
        pending -= 1;
        if (pending === 0) reject(firstErr);
      });
  });
}

export interface TtftGuardStats { racesTriggered: number; winsPrimary: number; winsSecondary: number; avgSavedMs: number; lastRaceAt: string | null; }
const _stats = { racesTriggered: 0, winsPrimary: 0, winsSecondary: 0, totalSavedMs: 0, lastRaceAt: null as string | null };
export function recordTtftRace(winner: "primary" | "secondary", savedMs = 0): void { _stats.racesTriggered += 1; if (winner === "primary") _stats.winsPrimary += 1; else { _stats.winsSecondary += 1; _stats.totalSavedMs += Math.max(0, savedMs); } _stats.lastRaceAt = new Date().toISOString(); }
export function getTtftGuardStats(): TtftGuardStats { return { racesTriggered: _stats.racesTriggered, winsPrimary: _stats.winsPrimary, winsSecondary: _stats.winsSecondary, avgSavedMs: _stats.winsSecondary > 0 ? Math.round(_stats.totalSavedMs / _stats.winsSecondary) : 0, lastRaceAt: _stats.lastRaceAt }; }
