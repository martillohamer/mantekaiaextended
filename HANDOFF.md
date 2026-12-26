# HANDOFF — manteka-freellmapi-extended

Estado consolidado al 24/12/2026 (ultimo tag: v1.36.0-grafana-alerting-loki; pendiente sello `v1.37.0-grafana-alert-rules`).

## Produccion local
- Gateway: manteka-freellmapi-extended (127.0.0.1:3005->3005/tcp).
- Stack de monitoreo (docker-compose.monitoring.yml, network_mode: host):
  - Prometheus (:9090) + Alert rules (manteka_race_*).
  - Grafana (:3006) + Dashboard Manteka Race Telemetry.
  - Alerting provisionado: Manteka-Alerts (Telegram + Discord via monitoring/grafana/.env).
  - Reglas Grafana Unified Alerting (`monitoring/grafana/provisioning/alerting/rules.yml`): `MantekaGatewayDown` (critical, 1m) y `MantekaCanaryProbeStuck` (warning, 5m).
  - Loki (:3100) + Promtail (:9080) ingiriendo logs de Docker.
- Auth: adminAuth valida Bearer / X-Admin-Key contra SQLite o same-origin en SPA.

## Hitos (v1.23.0 -> v1.37.0)
- v1.23.0: Guarda en POST /api/health/race/reset (RACE_RESET_TOKEN + rate limit 429).
- v1.24.0/v1.24.1: adaptiveDelayMs en raceStats + log [Race] JSON.
- v1.25.0-v1.27.0: Tests, exposicion en GET /api/health/race y byWinnerRoute.
- v1.28.0: Endpoint GET /api/health/race/prometheus.
- v1.29.0-v1.30.0: RaceTelemetryCard.tsx y test de contrato HTTP sobre body.race.
- v1.31.0: Code-splitting en client/vite.config.ts.
- v1.32.0: prometheus.yml y 4 reglas validadas en alert_rules.yml.
- v1.33.0: Manuales y documentacion de despliegue.
- v1.34.0: docker-compose.monitoring.yml (Prometheus + Grafana).
- v1.35.0: Dashboard Grafana provisionado (manteka-race.json).
- v1.36.0: Alerting provisionado (Telegram/Discord) + stack de logs Loki y Promtail.
- v1.37.0 (pendiente sello): Reglas Grafana Unified Alerting en `monitoring/grafana/provisioning/alerting/rules.yml` (folder `Manteka Alerts`, group `manteka-race-alerts`, datasource Prometheus `PBFA97CFB590B2093`): `MantekaGatewayDown` (critical, `up{job="manteka_race"} < 1` for 1m, noData=Alerting) y `MantekaCanaryProbeStuck` (warning, `manteka_race_canary_active_probes > 0` for 5m, noData=OK). Verificación: `curl -s http://admin:manteka@127.0.0.1:3006/api/v1/provisioning/alert-rules`.

## Documentacion
- DEPLOYMENT.md y MANTEKA-NOTES.md.
