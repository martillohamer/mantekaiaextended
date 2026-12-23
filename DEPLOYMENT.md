# Manual de Despliegue — manteka-freellmapi-extended

Guia operativa para desplegar, verificar y mantener el gateway en 127.0.0.1:3005.

## 1. Requisitos previos
- Docker Engine y Docker Compose v2.
- Node.js 20+ (builds y tests en host).
- Variables en .env: PORT=3005, ENCRYPTION_KEY, RACE_RESET_TOKEN (opcional), RACE_ADAPTIVE_THRESHOLD_MS=400.
- Mantener un unico contenedor activo (manteka-freellmapi-extended en :3005).

## 2. Despliegue
    cd ~/manteka-freellmapi-extended
    docker compose up -d --build
    docker ps

## 3. Verificacion post-despliegue
    API_KEY=TU_API_KEY
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race/prometheus
- UI: http://127.0.0.1:3005/playground -> Command Center -> RaceTelemetryCard.
- Auth (/api/*): adminAuth valida Bearer, X-Admin-Key o peticiones same-origin de la SPA.

## 4. Observabilidad y alertas (Prometheus)
- monitoring/prometheus/prometheus.yml: scrape cada 15s con credentials_file.
- monitoring/prometheus/alert_rules.yml: 4 reglas validadas con promtool.

## 5. Build, tests y rollback
    npm --prefix server run build && npm --prefix client run build
    npx vitest run server/src/__tests__/lib/race-stats.test.ts
    git checkout <tag-anterior> && docker compose up -d --build
