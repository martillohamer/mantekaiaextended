# HANDOFF — manteka-freellmapi-extended

Estado consolidado al 23/12/2026 (ultimo tag: v1.32.0-prometheus-race-alerts).

## Produccion local
- Contenedor unico: manteka-freellmapi-extended (127.0.0.1:3005->3005/tcp).
- Contenedor upstream freellmapi-main-freellmapi-1 (:3001) retirado.
- Auth: adminAuth valida Bearer / X-Admin-Key contra SQLite o same-origin en SPA.

## Hitos (v1.23.0 -> v1.32.0)
- v1.23.0: Guarda en POST /api/health/race/reset (RACE_RESET_TOKEN + rate limit 429).
- v1.24.0/v1.24.1: adaptiveDelayMs en raceStats + log [Race] JSON.
- v1.25.0-v1.27.0: Tests, exposicion en GET /api/health/race y byWinnerRoute.
- v1.28.0: Endpoint GET /api/health/race/prometheus.
- v1.29.0-v1.30.0: RaceTelemetryCard.tsx y test de contrato HTTP sobre body.race.
- v1.31.0: Code-splitting en client/vite.config.ts.
- v1.32.0: prometheus.yml y 4 reglas validadas en alert_rules.yml.

## Documentacion
- DEPLOYMENT.md y MANTEKA-NOTES.md.
