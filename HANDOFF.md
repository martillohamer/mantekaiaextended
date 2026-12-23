# HANDOFF - manteka-freellmapi-extended (Latveria Engineering / Doomsday Edition)

- Repositorio: martillohamer/mantekaiaextended
- Rama base: main (ultimo commit de codigo mergeado: c265d5b, PR #30)
- Entorno: Docker en 127.0.0.1:3005:3005, SQLite WAL en /app/server/data/freeapi.db
- Fecha: 23 de diciembre de 2026

## 1. Evolucion
Proxy/router local compatible con OpenAI (/v1) endurecido para sesiones largas y agentes CLI (OpenCode).

## 2. Arquitectura y PRs completados (#22 - #30)
- Telemetria en runners principales y runPipeline.ts
- Enrutamiento consciente de cuota (quotaTracker.ts, ratelimit.ts)
- TTFT Guard y carreras especulativas (ttftGuard.ts)
- Cooldown y umbrales adaptativos (isInCooldown, getRemainingCooldownMs, getAdaptiveThresholdMs)
- Watchdog de stream (withIdleStallTimeout)
- Canarios Half-Open (isHalfOpen, tryAcquireCanary, releaseCanary)
- Flight Recorder en memoria (flightRecorder.ts), endpoint GET /api/health/flight-recorder y visor en DoomsdayTelemetryPanel.tsx (Command Center)
- PR #30 (c265d5b): isRetryableError en server/src/lib/runChatCompletion.ts ahora trata 402 y agotamiento de creditos como reintentables en cascada.

## 3. Verificacion operativa
- Health check: GET /api/health en el puerto local 3005
- Caja negra: GET /api/health/flight-recorder?limit=25 con Authorization Bearer

## 4. Pendientes sugeridos
- Revisar bypass same-origin en server/src/middleware/adminAuth.ts antes de endurecer /api/health/*.
- Sanitizar campos de detalle en server/src/services/flightRecorder.ts.
- Reforzar tipado estricto y tests (tsc --noEmit, vitest).

### PR #32 & PR #33 (Flight Recorder incidents & auth bypass)
- **PR #32 (`1d6c869`):** `server/src/routes/proxy.ts` records `stream_stall`, `mid_stream_error`, `cooldown_block`, and `error` events into `flightRecorder` alongside `ttft_race`.
- **PR #33 (`1de5853`):** `server/src/middleware/adminAuth.ts` explicitly allows unauthenticated `GET` access to `/api/health/flight-recorder` while keeping `/api/health/check/*` protected.
- **PR #35 (`23e9773`):** sanitized `flightRecorder` `detail` strings (control chars, tokens, keys, truncation) and added `vitest` unit tests in `server/src/__tests__/flightRecorder.test.ts`.
