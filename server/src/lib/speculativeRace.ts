export interface RaceCandidate<T> {
  id: string;
  run: (signal: AbortSignal) => Promise<T>;
}

export interface RaceResult<T> {
  value: T;
  winnerId: string;
  elapsedMs: number;
  launched: number;
  errors: Array<{ id: string; message: string }>;
}

export interface RaceOptions {
  maxParallel?: number;
  timeoutMs?: number;
}

export async function runSpeculativeRace<T>(
  candidates: RaceCandidate<T>[],
  options: RaceOptions = {},
): Promise<RaceResult<T>> {
  const maxParallel = Math.max(1, options.maxParallel ?? 2);
  const selected = candidates.slice(0, maxParallel);

  if (selected.length === 0) {
    throw new Error('runSpeculativeRace requires at least one candidate');
  }

  const startedAt = Date.now();
  const controllers = selected.map(() => new AbortController());
  const errors: Array<{ id: string; message: string }> = [];

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const abortAll = (reason?: unknown) => {
    for (const c of controllers) {
      if (!c.signal.aborted) c.abort(reason);
    }
  };

  if (options.timeoutMs && options.timeoutMs > 0) {
    timeoutHandle = setTimeout(() => {
      abortAll(new Error(`Speculative race timed out after ${options.timeoutMs}ms`));
    }, options.timeoutMs);
  }

  try {
    const winner = await new Promise<{ value: T; winnerId: string }>((resolve, reject) => {
      let settled = false;
      let remaining = selected.length;

      selected.forEach((candidate, idx) => {
        const controller = controllers[idx];
        Promise.resolve()
          .then(() => candidate.run(controller.signal))
          .then((value) => {
            if (settled) return;
            settled = true;
            controllers.forEach((c, otherIdx) => {
              if (otherIdx !== idx && !c.signal.aborted) {
                c.abort(new Error(`Lost speculative race to ${candidate.id}`));
              }
            });
            resolve({ value, winnerId: candidate.id });
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push({ id: candidate.id, message: msg });
            remaining -= 1;
            if (!settled && remaining === 0) {
              settled = true;
              reject(err instanceof Error ? err : new Error(msg));
            }
          });
      });
    });

    return {
      value: winner.value,
      winnerId: winner.winnerId,
      elapsedMs: Date.now() - startedAt,
      launched: selected.length,
      errors,
    };
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    abortAll();
  }
}
