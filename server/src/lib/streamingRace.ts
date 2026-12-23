export interface StreamingRaceCandidate<TChunk> {
  id: string;
  delayMs?: number;
  start: (signal: AbortSignal) => Promise<AsyncIterable<TChunk>> | AsyncIterable<TChunk>;
}

export interface StreamingRaceResult<TChunk> {
  winnerId: string;
  ttfbMs: number;
  firstChunk: TChunk;
  stream: AsyncIterable<TChunk>;
  errors: Array<{ id: string; error: unknown }>;
  abortedIds: string[];
}

export interface StreamingRaceOptions {
  maxParallel?: number;
}

function waitWithAbort(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0 || signal.aborted) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Compite varios streams en paralelo (con retardo opcional por candidato) y
 * devuelve el primero que emita un chunk util (TTFB). Aborta a los perdedores,
 * limpia timers pendientes y preserva el primer chunk y el resto del stream.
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
  const abortedIds: string[] = [];
  let settled = false;

  const abortAllExcept = (winnerIndex: number) => {
    controllers.forEach((ctrl, idx) => {
      if (idx !== winnerIndex && !ctrl.signal.aborted) {
        abortedIds.push(selected[idx].id);
        ctrl.abort();
      }
    });
  };

  return new Promise<StreamingRaceResult<TChunk>>((resolve, reject) => {
    let remaining = selected.length;

    selected.forEach((candidate, idx) => {
      const controller = controllers[idx];

      (async () => {
        let iterator: AsyncIterator<TChunk> | null = null;
        try {
          if ((candidate.delayMs ?? 0) > 0) {
            await waitWithAbort(candidate.delayMs ?? 0, controller.signal);
          }

          if (controller.signal.aborted || settled) {
            return;
          }

          const iterable = await candidate.start(controller.signal);
          iterator = iterable[Symbol.asyncIterator]();

          if (controller.signal.aborted || settled) {
            await iterator.return?.().catch(() => undefined);
            return;
          }

          const first = await iterator.next();

          if (first.done) {
            throw new Error(`Stream ${candidate.id} closed before emitting first chunk`);
          }

          if (settled || controller.signal.aborted) {
            await iterator.return?.().catch(() => undefined);
            return;
          }

          settled = true;
          abortAllExcept(idx);

          const activeIterator = iterator;
          const restStream: AsyncIterable<TChunk> = {
            [Symbol.asyncIterator]() {
              return {
                next: () => activeIterator.next(),
                return: activeIterator.return ? () => activeIterator.return!() : undefined,
                throw: activeIterator.throw ? (err) => activeIterator.throw!(err) : undefined,
              };
            },
          };

          resolve({
            winnerId: candidate.id,
            ttfbMs: Date.now() - startedAt,
            firstChunk: first.value,
            stream: restStream,
            errors,
            abortedIds,
          });
        } catch (error) {
          if (iterator) {
            await iterator.return?.().catch(() => undefined);
          }
          if (settled || controller.signal.aborted) {
            return;
          }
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
