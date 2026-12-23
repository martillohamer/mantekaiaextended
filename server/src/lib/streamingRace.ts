export interface StreamingRaceCandidate<TChunk> {
  id: string;
  start: (signal: AbortSignal) => Promise<AsyncIterable<TChunk>> | AsyncIterable<TChunk>;
}

export interface StreamingRaceResult<TChunk> {
  winnerId: string;
  ttfbMs: number;
  firstChunk: TChunk;
  stream: AsyncIterable<TChunk>;
  errors: Array<{ id: string; error: unknown }>;
}

export interface StreamingRaceOptions {
  maxParallel?: number;
}

/**
 * Compite varios streams en paralelo y devuelve el primero que emita un chunk útil (TTFB).
 * Aborta inmediatamente a los perdedores y expone el resto del stream ganador sin perder el primer chunk.
 */
export async function runStreamingFirstTokenRace<TChunk>(
  candidates: StreamingRaceCandidate<TChunk>[],
  options: StreamingRaceOptions = {},
): Promise<StreamingRaceResult<TChunk>> {
  const maxParallel = Math.max(1, options.maxParallel ?? 2);
  const selected = candidates.slice(0, maxParallel);

  if (selected.length === 0) {
    throw new Error('runStreamingFirstTokenRace requires at least one candidate');
  }

  const startedAt = Date.now();
  const controllers = selected.map(() => new AbortController());
  const errors: Array<{ id: string; error: unknown }> = [];
  let settled = false;

  const abortAllExcept = (winnerIndex: number) => {
    controllers.forEach((ctrl, idx) => {
      if (idx !== winnerIndex && !ctrl.signal.aborted) {
        ctrl.abort();
      }
    });
  };

  return new Promise<StreamingRaceResult<TChunk>>((resolve, reject) => {
    let remaining = selected.length;

    selected.forEach((candidate, idx) => {
      const controller = controllers[idx];

      (async () => {
        try {
          const iterable = await candidate.start(controller.signal);
          const iterator = iterable[Symbol.asyncIterator]();
          const first = await iterator.next();

          if (first.done) {
            throw new Error(`Stream ${candidate.id} closed before emitting first chunk`);
          }

          if (settled) {
            await iterator.return?.();
            return;
          }

          settled = true;
          abortAllExcept(idx);

          const restStream: AsyncIterable<TChunk> = {
            [Symbol.asyncIterator]() {
              return {
                next: () => iterator.next(),
                return: iterator.return ? () => iterator.return!() : undefined,
                throw: iterator.throw ? (err) => iterator.throw!(err) : undefined,
              };
            },
          };

          resolve({
            winnerId: candidate.id,
            ttfbMs: Date.now() - startedAt,
            firstChunk: first.value,
            stream: restStream,
            errors,
          });
        } catch (error) {
          if (settled) return;
          errors.push({ id: candidate.id, error });
          remaining -= 1;
          if (remaining === 0) {
            reject(new Error(`All streaming race candidates failed (${errors.length})`));
          }
        }
      })();
    });
  });
}
