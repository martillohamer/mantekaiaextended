import type { RaceCandidate } from './speculativeRace.js';

export interface AdaptiveHedgingOptions {
  /** Retraso en ms antes de lanzar el candidato secundario (p. ej. p95 o umbral fijo). */
  hedgeDelayMs: number;
  /** Timeout global opcional para toda la carrera escalonada. */
  timeoutMs?: number;
}

export interface AdaptiveHedgingResult<T> {
  value: T;
  winnerId: string;
  elapsedMs: number;
  hedged: boolean;
  launched: number;
  errors: Array<{ id: string; message: string }>;
}

/**
 * Hedging escalonado (Staggered Racing):
 * - Arranca el candidato primario en t=0.
 * - Solo lanza el secundario si el primario supera `hedgeDelayMs` o falla antes.
 * - El primero en responder bien gana y aborta al otro via AbortController.
 */
export async function runAdaptiveHedging<T>(
  primary: RaceCandidate<T>,
  secondary: RaceCandidate<T> | undefined,
  options: AdaptiveHedgingOptions,
): Promise<AdaptiveHedgingResult<T>> {
  const startedAt = Date.now();
  const delayMs = Math.max(0, options.hedgeDelayMs);

  const primaryController = new AbortController();
  const secondaryController = new AbortController();
  const errors: Array<{ id: string; message: string }> = [];

  let hedgeTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let hedged = false;
  let launched = 0;

  const abortOther = (winner: 'primary' | 'secondary', winnerId: string) => {
    const reason = new Error(`Lost adaptive hedge to ${winnerId}`);
    if (winner === 'primary' && !secondaryController.signal.aborted) {
      secondaryController.abort(reason);
    } else if (winner === 'secondary' && !primaryController.signal.aborted) {
      primaryController.abort(reason);
    }
  };

  try {
    const winner = await new Promise<{ value: T; winnerId: string }>((resolve, reject) => {
      let settled = false;
      let remaining = secondary ? 2 : 1;

      const finishWin = (role: 'primary' | 'secondary', id: string, value: T) => {
        if (settled) return;
        settled = true;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        abortOther(role, id);
        resolve({ value, winnerId: id });
      };

      const finishErr = (id: string, err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ id, message });
        remaining -= 1;
        if (!settled && remaining === 0) {
          settled = true;
          reject(err instanceof Error ? err : new Error(message));
        }
      };

      const startSecondary = () => {
        if (!secondary || hedged || settled) return;
        hedged = true;
        launched += 1;
        Promise.resolve()
          .then(() => secondary.run(secondaryController.signal))
          .then((value) => finishWin('secondary', secondary.id, value))
          .catch((err: unknown) => finishErr(secondary.id, err));
      };

      if (options.timeoutMs && options.timeoutMs > 0) {
        timeoutTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          const timeoutErr = new Error(`Adaptive hedging timed out after ${options.timeoutMs}ms`);
          if (!primaryController.signal.aborted) primaryController.abort(timeoutErr);
          if (!secondaryController.signal.aborted) secondaryController.abort(timeoutErr);
          reject(timeoutErr);
        }, options.timeoutMs);
      }

      // 1) Arranca primario en t=0
      launched += 1;
      Promise.resolve()
        .then(() => primary.run(primaryController.signal))
        .then((value) => finishWin('primary', primary.id, value))
        .catch((err: unknown) => {
          finishErr(primary.id, err);
          // Si falla antes del timer, disparamos el secundario de inmediato
          if (!settled && secondary && !hedged) {
            if (hedgeTimer) clearTimeout(hedgeTimer);
            startSecondary();
          }
        });

      // 2) Programar hedging escalonado si hay secundario
      if (secondary) {
        hedgeTimer = setTimeout(startSecondary, delayMs);
      }
    });

    return {
      value: winner.value,
      winnerId: winner.winnerId,
      elapsedMs: Date.now() - startedAt,
      hedged,
      launched,
      errors,
    };
  } finally {
    if (hedgeTimer) clearTimeout(hedgeTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
  }
}
