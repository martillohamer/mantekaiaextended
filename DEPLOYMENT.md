# Manual de Despliegue — manteka-freellmapi-extended

Guia operativa para desplegar, verificar y mantener el gateway en 127.0.0.1:3005 y el stack de observabilidad.

## 1. Requisitos previos
- Docker Engine y Docker Compose v2.
- Node.js 20+ (builds y tests en host).
- Variables en .env: PORT=3005, ENCRYPTION_KEY, RACE_RESET_TOKEN (opcional), RACE_ADAPTIVE_THRESHOLD_MS=400.
- Secretos de monitoreo (fuera de Git):
  - monitoring/prometheus/secrets/manteka_api_key
  - monitoring/grafana/.env (GRAFANA_TELEGRAM_BOT_TOKEN, GRAFANA_TELEGRAM_CHAT_ID, GRAFANA_DISCORD_WEBHOOK_URL)

## 2. Despliegue del gateway
    cd ~/manteka-freellmapi-extended
    docker compose up -d --build
    docker ps

## 3. Verificacion post-despliegue
    API_KEY=TU_API_KEY
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race
    curl -sS -H 'Authorization: Bearer '"$API_KEY" http://127.0.0.1:3005/api/health/race/prometheus
- UI: http://127.0.0.1:3005/playground -> Command Center -> RaceTelemetryCard.
- Auth (/api/*): adminAuth valida Bearer, X-Admin-Key o peticiones same-origin de la SPA.

## 4. Observabilidad, alertas y logs (docker-compose.monitoring.yml)
    docker compose -f docker-compose.monitoring.yml up -d
    docker compose -f docker-compose.monitoring.yml ps
- Prometheus: http://127.0.0.1:9090 (scrape cada 15s con credentials_file y 4 reglas en alert_rules.yml).
- Grafana: http://127.0.0.1:3006 (admin / manteka). Dashboard provisionado: Manteka Race Telemetry.
- Alerting: contact point provisionado `Manteka-Alerts` (Telegram + Discord) en `monitoring/grafana/provisioning/alerting/` (contact-points + notification-policies).
- Reglas de alerta (Grafana Unified Alerting, provisionadas en `monitoring/grafana/provisioning/alerting/rules.yml`, folder `Manteka Alerts`, group `manteka-race-alerts`, datasource Prometheus `PBFA97CFB590B2093`):
  - `MantekaGatewayDown` (critical, for `1m`, `up{job="manteka_race"} < 1`, noData=Alerting): Prometheus no puede scrapear `127.0.0.1:3005/api/health/race/prometheus`.
  - `MantekaCanaryProbeStuck` (warning, for `5m`, `manteka_race_canary_active_probes > 0`, noData=OK): probe half-open canary activo >5m.
- Logs (Loki + Promtail): datasource Loki en Grafana Explore -> {container="manteka-freellmapi-extended"}.
- Recarga de credenciales/reglas de alertas:
    docker compose -f docker-compose.monitoring.yml up -d --force-recreate grafana
- Verificar estado de reglas:
    curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules | python3 -m json.tool
    curl -s http://admin:manteka@127.0.0.1:3006/api/prometheus/grafana/api/v1/rules | python3 -m json.tool

## 5. Build, tests y rollback
    npm --prefix server run build && npm --prefix client run build
    npx vitest run server/src/__tests__/lib/race-stats.test.ts
    git checkout <tag-anterior> && docker compose up -d --build
